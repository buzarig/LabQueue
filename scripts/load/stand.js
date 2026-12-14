// Стенд навантаження (spec лаби 5, критерії 1–5, 7; ADR-0046, ADR-0047):
// окрема БД labqueue_load з набором dataset.sql, процес dist/main.js на
// повтор, суміш S11/S9/S10/S12 через autocannon з перцентилями за
// сценаріями. Використовують scripts/load/run.js (make load) і
// scripts/load/profile.js (make profile).
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, openSync, readFileSync, closeSync } from "node:fs";
import { cpus, release, totalmem, type, version as osVersion } from "node:os";
import { join } from "node:path";
import autocannon from "autocannon";
import postgres from "postgres";
import { migrateBackground } from "../migrate-background.js";
import { migrate } from "../migrate.js";
import { reports } from "../demo-lib.js";

export const root = join(import.meta.dirname, "../..");
export const LOAD_DB = "labqueue_load";
export const PORT = 3105;
export const CONNECTIONS = 10;
export const WARMUP_S = 15;
export const MEASURE_S = 60;
/** Пауза перед повтором, с (ADR-0047): охолодження Mac без вентилятора. */
export const PAUSE_S = Number(process.env.LOAD_PAUSE_S ?? 60);
/**
 * Етап вимірів (spec, критерій 11): baseline, fix, library — звіти кожного в
 * reports/<лаба>/<етап>/, щоб порівнювати, а не перезаписувати.
 */
export const STAGE = process.env.LOAD_STAGE ?? "baseline";
if (!/^[a-z0-9-]+$/.test(STAGE)) throw new Error(`LOAD_STAGE: ${STAGE}`);
export const out = join(reports, STAGE);
export const SCENARIOS = /** @type {const} */ (["S11", "S9", "S10", "S12"]);

/** Цикл одного з'єднання: 50 : 30 : 10 : 10 (spec, критерій 3). */
const CYCLE = /** @type {const} */ ([
  "S11",
  "S9",
  "S11",
  "S10",
  "S11",
  "S9",
  "S11",
  "S12",
  "S11",
  "S9",
]);
const ACTIVE_PER_SESSION = 10;
const STUDENTS_PER_GROUP = 50;
const JOIN_LAB = "nodejs-1";
const noop = () => {};

/** @param {string} database */
export function dbUrl(database) {
  const envFile = join(root, ".env");
  if (!process.env.DATABASE_URL && existsSync(envFile)) {
    process.loadEnvFile(envFile);
  }
  const raw = process.env.DATABASE_URL;
  if (!raw) throw new Error("немає DATABASE_URL: cp .env.example .env");
  const url = new URL(raw);
  url.pathname = `/${database}`;
  return url.href;
}

/** Суперкористувач через unix-сокет кластера .pgdata (ADR-0033). */
export function superuser(database = LOAD_DB) {
  return postgres({
    host: join(root, ".pgdata"),
    port: Number(new URL(dbUrl(database)).port),
    user: "postgres",
    database,
    max: 1,
    onnotice: noop,
  });
}

/** uuid як у SQL: md5(text)::uuid. @param {string} text */
const md5uuid = (text) =>
  createHash("md5")
    .update(text)
    .digest("hex")
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
const pad = (/** @type {number} */ n) => String(n).padStart(2, "0");
const student = (/** @type {number} */ g, /** @type {number} */ n) =>
  `ls-${pad(g)}-${pad(n)}`;

/**
 * Відновлює labqueue_load: drop/create, міграції як на staging, набір,
 * analyze. Повертає підрахунок рядків (spec, критерій 2).
 */
export async function prepareDatabase() {
  const admin = postgres(dbUrl("postgres"), { max: 1, onnotice: noop });
  try {
    await admin.unsafe(`drop database if exists ${LOAD_DB} with (force)`);
    await admin.unsafe(`create database ${LOAD_DB}`);
  } finally {
    await admin.end();
  }
  const sql = postgres(dbUrl(LOAD_DB), { max: 1, onnotice: noop });
  try {
    await migrate(sql);
    await migrateBackground(sql, { log: noop });
    await sql.unsafe(
      readFileSync(join(import.meta.dirname, "dataset.sql"), "utf8"),
    );
    await sql`analyze`;
    const [counts] = await sql`
      select
        (select count(*)::int from catalog.groups) as groups,
        (select count(*)::int from identity.users where role = 'student') as students,
        (select count(*)::int from sessions.sessions) as sessions,
        (select count(*)::int from sessions.sessions where state = 'open') as open_sessions,
        (select min(queue_limit)::int from sessions.sessions where state = 'open') as open_queue_limit,
        (select count(*)::int from queue.entries) as entries,
        (select count(*)::int from queue.entries
          where status in ('waiting', 'called', 'submitting')) as active_entries`;
    return counts;
  } finally {
    await sql.end();
  }
}

/**
 * Перед повтором (ADR-0047): CHECKPOINT скидає на диск WAL від підготовки й
 * попереднього повтору, а пауза дає Mac охолонути. Без цього RPS падав від
 * повтору до повтору на 14 % (reports/lab5/baseline-no-pause/).
 */
export async function cooldown() {
  const su = superuser("postgres");
  try {
    await su`checkpoint`;
  } finally {
    await su.end();
  }
  await new Promise((resolve) => setTimeout(resolve, PAUSE_S * 1000));
}

/** Стенд: CPU, RAM, ОС, Node, PostgreSQL (spec, критерій 1). */
export async function environment() {
  const sql = postgres(dbUrl(LOAD_DB), { max: 1, onnotice: noop });
  try {
    const [{ server_version: pg }] = await sql`show server_version`;
    return {
      cpu: cpus()[0]?.model ?? "unknown",
      cores: cpus().length,
      ramGb: Math.round(totalmem() / 1073741824),
      os: `${type()} ${release()} (${osVersion()})`,
      node: process.version,
      postgres: pg,
    };
  } finally {
    await sql.end();
  }
}

/**
 * Запускає dist/main.js на labqueue_load із семплером probe.js і чекає /ready.
 * @param {{ nodeArgs?: string[], probeOut: string, logFile: string }} options
 */
export async function startServer({ nodeArgs = [], probeOut, logFile }) {
  const log = openSync(logFile, "w");
  const child = spawn(
    process.execPath,
    [
      ...nodeArgs,
      "--import",
      join(import.meta.dirname, "probe.js"),
      "dist/main.js",
    ],
    {
      cwd: root,
      stdio: ["ignore", log, log],
      env: {
        ...process.env,
        DATABASE_URL: dbUrl(LOAD_DB),
        STORAGE: "pg",
        NODE_ENV: "production",
        HOST: "127.0.0.1",
        PORT: String(PORT),
        LOAD_PROBE_OUT: probeOut,
      },
    },
  );
  closeSync(log);
  const exited = new Promise((resolve) => child.once("exit", resolve));
  const base = `http://127.0.0.1:${PORT}`;
  for (let i = 0; ; i++) {
    if (child.exitCode !== null) {
      throw new Error(
        `застосунок завершився з кодом ${child.exitCode}, лог — ${logFile}`,
      );
    }
    const ready = await fetch(`${base}/ready`).then(
      (r) => r.status === 200,
      () => false,
    );
    if (ready) break;
    if (i > 150)
      throw new Error(`/ready не відповів за 15 с, лог — ${logFile}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  const { sha } = /** @type {{ sha: string }} */ (
    await (await fetch(`${base}/version`)).json()
  );
  return {
    sha,
    async stop() {
      child.kill("SIGTERM");
      await exited;
    },
  };
}

/**
 * Запити одного з'єднання: група g, її відкрите заняття, студенти 1–10 з
 * активним записом (S11), будь-який студент (S9), студент 50 (S10 → S12).
 * @param {number} g
 */
function requestsFor(g) {
  const session = md5uuid(`load-session-${g}-10`);
  let s11 = 0;
  let s9 = 0;
  let entryId = "00000000-0000-0000-0000-000000000000";
  const joiner = student(g, STUDENTS_PER_GROUP);
  /** @type {Record<string, () => import("autocannon").Request>} */
  const build = {
    S11: () => ({
      method: "GET",
      path: `/sessions/${session}/queue/me`,
      setupRequest: (req) => ({
        ...req,
        headers: { "x-user-id": student(g, (s11++ % ACTIVE_PER_SESSION) + 1) },
      }),
    }),
    S9: () => ({
      method: "GET",
      path: "/sessions",
      setupRequest: (req) => ({
        ...req,
        headers: { "x-user-id": student(g, (s9++ % STUDENTS_PER_GROUP) + 1) },
      }),
    }),
    S10: () => ({
      method: "POST",
      path: `/sessions/${session}/queue`,
      setupRequest: (req) => ({
        ...req,
        headers: {
          "x-user-id": joiner,
          "idempotency-key": randomUUID(),
          "content-type": "application/json",
        },
        body: JSON.stringify({ labId: JOIN_LAB }),
      }),
      onResponse: (status, body) => {
        if (status === 201) entryId = JSON.parse(body).id;
      },
    }),
    S12: () => ({
      method: "POST",
      path: "/entries/:id/leave",
      setupRequest: (req) => ({
        ...req,
        path: `/entries/${entryId}/leave`,
        headers: { "x-user-id": joiner, "idempotency-key": randomUUID() },
      }),
    }),
  };
  return CYCLE.map((scenario) => ({ ...build[scenario](), scenario }));
}

/**
 * autocannon обриває прогін за часом посеред циклу: студент 50 міг стати в
 * чергу (S10), а вийти (S12) уже не встиг. Перед новим прогоном суміші такий
 * запис закриваємо, як S12, інакше S10 дасть 409, а S12 — 404 (ADR-0047).
 */
async function releaseJoiners() {
  const sql = postgres(dbUrl(LOAD_DB), { max: 1, onnotice: noop });
  try {
    await sql`
      update queue.entries set status = 'left', finished_at = now()
      where student_id like ${`ls-%-${STUDENTS_PER_GROUP}`}
        and status in ('waiting', 'called', 'submitting')`;
  } finally {
    await sql.end();
  }
}

/**
 * Внутрішній стан клієнта autocannon: запит, на який щойно прийшла відповідь
 * (без конвеєризації — поточний у циклі).
 * @typedef {{ requestIterator: { currentRequest: { scenario: string } } }} CurrentRequest
 */

/**
 * Суміш на CONNECTIONS з'єднань: окремий екземпляр autocannon на з'єднання
 * (своя група й свій студент для S10/S12). Без конвеєризації подія response
 * належить поточному запиту циклу — за ним мітка сценарію (ADR-0046).
 * @param {number} seconds
 */
export async function runMix(seconds) {
  await releaseJoiners();
  /** @type {Record<string, { latencies: number[], statuses: Record<string, number> }>} */
  const byScenario = Object.fromEntries(
    SCENARIOS.map((s) => [s, { latencies: [], statuses: {} }]),
  );
  const results = await Promise.all(
    Array.from(
      { length: CONNECTIONS },
      (_, i) =>
        /** @type {Promise<import("autocannon").Result>} */ (
          new Promise((resolve, reject) => {
            const instance = autocannon(
              {
                url: `http://127.0.0.1:${PORT}`,
                connections: 1,
                pipelining: 1,
                duration: seconds,
                requests: requestsFor(i + 1),
              },
              (error, result) => (error ? reject(error) : resolve(result)),
            );
            instance.on("response", (client, status, _bytes, time) => {
              const { scenario } = /** @type {CurrentRequest} */ (
                /** @type {unknown} */ (client)
              ).requestIterator.currentRequest;
              const bucket = byScenario[scenario];
              bucket.latencies.push(time);
              bucket.statuses[status] = (bucket.statuses[status] ?? 0) + 1;
            });
          })
        ),
    ),
  );
  const connectionErrors = results.reduce(
    (n, r) => n + r.errors + r.timeouts,
    0,
  );
  return { seconds, byScenario, connectionErrors };
}

/**
 * p50/p95/p99 методом найближчого рангу, мс з двома знаками.
 * @param {number[]} values
 */
export function percentiles(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (/** @type {number} */ p) =>
    sorted.length === 0
      ? null
      : Math.round(
          sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)] * 100,
        ) / 100;
  return { p50: at(50), p95: at(95), p99: at(99), max: at(100) };
}

/**
 * Підсумок заміру: RPS, помилки й перцентилі за сценаріями (критерій 5).
 * Помилка — будь-який статус ≥ 400, включно з 409.
 * @param {Awaited<ReturnType<typeof runMix>>} mix
 */
export function summarize(mix) {
  const scenarios = Object.fromEntries(
    Object.entries(mix.byScenario).map(([name, { latencies, statuses }]) => {
      const errors = Object.entries(statuses)
        .filter(([status]) => Number(status) >= 400)
        .reduce((n, [, count]) => n + count, 0);
      return [
        name,
        {
          requests: latencies.length,
          rps: Math.round((latencies.length / mix.seconds) * 10) / 10,
          errors,
          statuses,
          ...percentiles(latencies),
        },
      ];
    }),
  );
  const all = Object.values(mix.byScenario).flatMap((s) => s.latencies);
  const errors =
    Object.values(scenarios).reduce((n, s) => n + s.errors, 0) +
    mix.connectionErrors;
  return {
    requests: all.length,
    rps: Math.round((all.length / mix.seconds) * 10) / 10,
    errors,
    connectionErrors: mix.connectionErrors,
    ...percentiles(all),
    scenarios,
  };
}

/**
 * Семпли probe.js у вікні заміру: процесорний час і частка CPU, RAM,
 * затримка event loop.
 * @param {string} file
 * @param {number} from
 * @param {number} to
 */
export function probeSummary(file, from, to) {
  /** @type {{ t: number, rssMb: number, heapUsedMb: number, cpuMs: number, loopP99Ms: number, loopMaxMs: number }[]} */
  const all = JSON.parse(readFileSync(file, "utf8"));
  const window = all.filter((s) => s.t > from && s.t <= to + 500);
  const cpuMs = window.reduce((n, s) => n + s.cpuMs, 0);
  const max = (/** @type {(s: typeof all[number]) => number} */ f) =>
    window.reduce((m, s) => Math.max(m, f(s)), 0);
  return {
    samples: window.length,
    cpuMs,
    cpuShare: Math.round((cpuMs / (window.length * 1000)) * 100) / 100,
    rssMbMax: max((s) => s.rssMb),
    heapUsedMbMax: max((s) => s.heapUsedMb),
    loopP99MsMax: max((s) => s.loopP99Ms),
    loopMaxMs: max((s) => s.loopMaxMs),
    series: window.map(({ t, rssMb, heapUsedMb, cpuMs: c }) => ({
      s: Math.round((t - from) / 1000),
      rssMb,
      heapUsedMb,
      cpuMs: c,
    })),
  };
}
