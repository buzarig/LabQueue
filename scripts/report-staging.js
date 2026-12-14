// Доказ staging (spec лаби 4, критерії 4, 5, 11): публічні /health, /ready,
// /version, GET /sessions від користувача з seed; sha з /version має
// збігатися з вершиною origin/main, а CI на цьому коміті — бути зеленим.
// З лаби 5 (spec, критерій 6) — ще контрольний прогін S9 на staging: одне
// з'єднання, 1 запит/с, 15 с; лише читання, БД staging не змінюється.
// Пише reports/<лаба>/staging.txt. Падає, якщо щось не так.
//
//   make report-staging   (потрібні мережа і gh)
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import autocannon from "autocannon";
import { must, reports, root } from "./demo-lib.js";
import { percentiles } from "./load/stand.js";

/** Публічний домен staging (README, «Staging»). Не секрет. */
export const STAGING_URL =
  "https://labqueue-production-405b3fa1.up.railway.app";

/**
 * @param {string} path
 * @param {Record<string, string>} [headers]
 */
async function get(path, headers = {}) {
  const response = await fetch(`${STAGING_URL}${path}`, {
    headers,
    signal: AbortSignal.timeout(15_000),
  });
  return { status: response.status, body: await response.text() };
}

/** Контрольний прогін S9 (spec лаби 5, критерій 6). */
const CONTROL = { connections: 1, rate: 1, seconds: 15, user: "s-1" };

/**
 * S9 на staging з тими ж параметрами, що й у spec: autocannon, одне
 * з'єднання, overallRate 1 запит/с. Затримки — з події response, як у стенді.
 * @returns {Promise<{ latencies: number[], statuses: Record<string, number>, errors: number, timeouts: number }>}
 */
function controlS9() {
  /** @type {number[]} */
  const latencies = [];
  /** @type {Record<string, number>} */
  const statuses = {};
  return new Promise((resolve, reject) => {
    const instance = autocannon(
      {
        url: `${STAGING_URL}/sessions`,
        connections: CONTROL.connections,
        overallRate: CONTROL.rate,
        duration: CONTROL.seconds,
        headers: { "x-user-id": CONTROL.user },
      },
      (error, result) =>
        error
          ? reject(error)
          : resolve({
              latencies,
              statuses,
              errors: result.errors,
              timeouts: result.timeouts,
            }),
    );
    instance.on("response", (_client, status, _bytes, time) => {
      latencies.push(time);
      statuses[status] = (statuses[status] ?? 0) + 1;
    });
  });
}

must("git", ["fetch", "-q", "origin", "main"], root);
const main = must("git", ["rev-parse", "origin/main"], root).trim();
const repo = must(
  "gh",
  ["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"],
  root,
).trim();
/** @type {{ check_suites: Array<{ app: { slug: string }, conclusion: string | null }> }} */
const suites = JSON.parse(
  must("gh", ["api", `repos/${repo}/commits/${main}/check-suites`], root),
);
const ci =
  suites.check_suites.find((s) => s.app.slug === "github-actions")
    ?.conclusion ?? "немає";

const health = await get("/health");
const ready = await get("/ready");
const version = await get("/version");
const sessions = await get("/sessions", { "x-user-id": "s-1" });
const sha = JSON.parse(version.body).sha;
const control = await controlS9();
const after = JSON.parse((await get("/version")).body).sha;
const p = percentiles(control.latencies);
const non200 = control.latencies.length - (control.statuses["200"] ?? 0);

/** @type {string[]} */
const problems = [];
if (health.status !== 200) problems.push(`/health ${health.status}`);
if (ready.status !== 200) problems.push(`/ready ${ready.status}`);
if (sha !== main) problems.push(`/version ${sha} ≠ origin/main ${main}`);
if (ci !== "success") problems.push(`CI на ${main}: ${ci}`);
if (sessions.status !== 200) problems.push(`GET /sessions ${sessions.status}`);
if (after !== sha) problems.push(`/version змінився під час прогону: ${after}`);
if (control.latencies.length === 0) problems.push("S9: жодної відповіді");
if (non200 + control.errors + control.timeouts > 0) {
  problems.push(
    `S9: не 200 — ${non200}, помилок — ${control.errors}, таймаутів — ${control.timeouts}`,
  );
}

const text = [
  "# К4, К5, К11 лаби 4 і К6 лаби 5: staging на Railway — публічний доступ, версія з main, seed, контрольний S9",
  "# Відтворення: make report-staging",
  `# Staging: ${STAGING_URL}`,
  "",
  `origin/main:          ${main}`,
  `CI (GitHub Actions):  ${ci}`,
  `GET /health:          ${health.status} ${health.body}`,
  `GET /ready:           ${ready.status} ${ready.body}`,
  `GET /version:         ${version.status} ${version.body}`,
  `GET /sessions (s-1):  ${sessions.status} (користувач із seed, критерій 11)`,
  `/version = main:      ${sha === main ? "так" : "НІ"}`,
  "",
  "## Контрольний прогін S9 (лаба 5, критерій 6)",
  `# autocannon: ${CONTROL.connections} з'єднання, ${CONTROL.rate} запит/с, ${CONTROL.seconds} с; GET /sessions від ${CONTROL.user}`,
  "# Лише читання. Затримка включає мережу до Railway, тож з локальними",
  "# вимірами (reports/lab5/<етап>/load.json) порівнювати не можна;",
  "# на ~15 запитах p99 збігається з максимумом.",
  `/version до і після:  ${sha} / ${after}`,
  `запитів:              ${control.latencies.length}`,
  `статуси:              ${JSON.stringify(control.statuses)}`,
  `помилок / таймаутів:  ${control.errors} / ${control.timeouts}`,
  `p50 / p95 / p99:      ${p.p50} / ${p.p95} / ${p.p99} мс`,
  `max:                  ${p.max} мс`,
  "",
].join("\n");
mkdirSync(reports, { recursive: true });
writeFileSync(join(reports, "staging.txt"), text);
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(
  `staging.txt: /version = origin/main ${main.slice(0, 7)}, CI ${ci}; S9 ${control.latencies.length} запитів, p95 ${p.p95} мс`,
);
