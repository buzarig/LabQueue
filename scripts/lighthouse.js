// make lighthouse (spec лаби 5, критерій 9; ADR-0050): зібраний dist/ зі
// STORAGE=memory, дані через API, Lighthouse mobile тричі на /?user=s-1 у
// headless Google Chrome. Пише reports/lab5/lighthouse/summary.json і
// median.html (звіт прогону з медіанним LCP). Код 1, якщо медіана
// перевищує поріг spec: LCP > 2,5 с, CLS > 0,1, TBT > 200 мс.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { launch } from "chrome-launcher";
import lighthouse from "lighthouse";
import { reports, root } from "./demo-lib.js";

const PORT = 3107;
const BASE = `http://localhost:${PORT}`;
const URL = `${BASE}/?user=s-1`;
const RUNS = 3;
const THRESHOLDS = { lcpMs: 2500, cls: 0.1, tbtMs: 200 };
const out = join(reports, "lighthouse");

/**
 * @param {string} path
 * @param {{ method?: string, user?: string, body?: unknown }} [options]
 */
async function api(path, { method = "GET", user, body } = {}) {
  /** @type {Record<string, string>} */
  const headers = {};
  if (user) headers["x-user-id"] = user;
  if (method === "POST") headers["idempotency-key"] = randomUUID();
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  if (!response.ok)
    throw new Error(`${method} ${path} → ${response.status} ${text}`);
  return JSON.parse(text);
}

/** dist/main.js у пам'яті; чекає /health. */
async function startServer() {
  const child = spawn(process.execPath, ["dist/main.js"], {
    cwd: root,
    env: { ...process.env, PORT: String(PORT), STORAGE: "memory" },
    stdio: "ignore",
  });
  const deadline = Date.now() + 10_000;
  for (;;) {
    try {
      if ((await fetch(`${BASE}/health`)).ok) return child;
    } catch {
      // ще стартує
    }
    if (Date.now() > deadline) {
      child.kill();
      throw new Error(`dist/main.js не відповів на ${BASE}/health`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/**
 * Ті самі дані на кожному запуску: t-1 відкриває заняття групи kn-21 на
 * завтра, s-2 і s-3 стають у чергу; ще одне заняття — заплановане.
 */
async function seedThroughApi() {
  const day = 24 * 60 * 60 * 1000;
  const at = (/** @type {number} */ days) =>
    new Date(
      Math.ceil(Date.now() / day) * day + days * day + 10 * 3600_000,
    ).toISOString();
  const session = (/** @type {number} */ days, /** @type {string} */ room) =>
    api("/sessions", {
      method: "POST",
      user: "t-1",
      body: {
        subjectId: "nodejs",
        groupId: "kn-21",
        startsAt: at(days),
        room,
        queueLimit: 10,
        labIds: ["nodejs-1", "nodejs-2"],
      },
    });
  const open = await session(1, "301");
  await session(8, "302");
  await api(`/sessions/${open.id}/open`, { method: "POST", user: "t-1" });
  for (const student of ["s-2", "s-3"]) {
    await api(`/sessions/${open.id}/queue`, {
      method: "POST",
      user: student,
      body: { labId: "nodejs-1" },
    });
  }
}

/** @param {number[]} values */
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return /** @type {number} */ (sorted[Math.floor(sorted.length / 2)]);
};

/** Один прогін у свіжому headless Chrome; типова конфігурація — mobile. */
async function runOnce() {
  const chrome = await launch({
    chromeFlags: [
      "--headless=new",
      "--no-first-run",
      "--no-default-browser-check",
    ],
  });
  try {
    const result = await lighthouse(URL, {
      port: chrome.port,
      output: "html",
      onlyCategories: ["performance"],
      logLevel: "error",
    });
    if (!result) throw new Error("Lighthouse не повернув результат");
    const { lhr } = result;
    const audit = (/** @type {string} */ id) => {
      const value = lhr.audits[id]?.numericValue;
      if (value === undefined) throw new Error(`немає аудиту ${id}`);
      return value;
    };
    if (lhr.runtimeError) throw new Error(lhr.runtimeError.message);
    return {
      lhr,
      html: /** @type {string} */ (result.report),
      metrics: {
        lcpMs: Math.round(audit("largest-contentful-paint")),
        cls: Math.round(audit("cumulative-layout-shift") * 1000) / 1000,
        tbtMs: Math.round(audit("total-blocking-time")),
        fcpMs: Math.round(audit("first-contentful-paint")),
        speedIndexMs: Math.round(audit("speed-index")),
        score: Math.round((lhr.categories.performance?.score ?? 0) * 100),
      },
    };
  } finally {
    chrome.kill();
  }
}

const server = await startServer();
try {
  await seedThroughApi();
  const { sha } = await api("/version");
  const page = await api("/sessions", { user: "s-1" });
  /** @type {Awaited<ReturnType<typeof runOnce>>[]} */
  const runs = [];
  for (let i = 1; i <= RUNS; i++) {
    const run = await runOnce();
    console.log(
      `lighthouse: прогін ${i}/${RUNS} — LCP ${run.metrics.lcpMs} мс, CLS ${run.metrics.cls}, TBT ${run.metrics.tbtMs} мс, оцінка ${run.metrics.score}`,
    );
    runs.push(run);
  }
  const keys = /** @type {const} */ ([
    "lcpMs",
    "cls",
    "tbtMs",
    "fcpMs",
    "speedIndexMs",
    "score",
  ]);
  const medians = Object.fromEntries(
    keys.map((key) => [key, median(runs.map((run) => run.metrics[key]))]),
  );
  /** @type {string[]} */
  const problems = [];
  if (medians.lcpMs > THRESHOLDS.lcpMs)
    problems.push(`LCP ${medians.lcpMs} мс > ${THRESHOLDS.lcpMs}`);
  if (medians.cls > THRESHOLDS.cls)
    problems.push(`CLS ${medians.cls} > ${THRESHOLDS.cls}`);
  if (medians.tbtMs > THRESHOLDS.tbtMs)
    problems.push(`TBT ${medians.tbtMs} мс > ${THRESHOLDS.tbtMs}`);

  const byLcp = [...runs].sort((a, b) => a.metrics.lcpMs - b.metrics.lcpMs);
  const middle = /** @type {(typeof runs)[number]} */ (
    byLcp[Math.floor(byLcp.length / 2)]
  );
  const { lhr } = middle;
  const summary = {
    sha,
    url: URL,
    sessionsOnPage: page.length,
    lighthouse: lhr.lighthouseVersion,
    userAgent: lhr.environment.hostUserAgent,
    benchmarkIndex: lhr.environment.benchmarkIndex,
    settings: {
      formFactor: lhr.configSettings.formFactor,
      throttlingMethod: lhr.configSettings.throttlingMethod,
      throttling: lhr.configSettings.throttling,
      screenEmulation: lhr.configSettings.screenEmulation,
    },
    thresholds: THRESHOLDS,
    runs: runs.map((run) => run.metrics),
    median: medians,
    problems,
    verdict: problems.length === 0 ? "у межах порогів spec" : "є проблема",
  };
  mkdirSync(out, { recursive: true });
  writeFileSync(
    join(out, "summary.json"),
    `${JSON.stringify(summary, null, 2)}\n`,
  );
  writeFileSync(join(out, "median.html"), middle.html);
  console.log(
    `lighthouse: медіана — LCP ${medians.lcpMs} мс, CLS ${medians.cls}, TBT ${medians.tbtMs} мс; ${summary.verdict}; reports/lab5/lighthouse/`,
  );
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    process.exitCode = 1;
  }
} finally {
  server.kill();
}
