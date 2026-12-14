// make profile (spec лаби 5, критерій 7): та сама суміш, що в make load, один
// повтор на процесі з `node --cpu-prof` і семплером probe.js; час SQL — з
// pg_stat_statements за вікно заміру (ADR-0046). Звіт —
// reports/<лаба>/profile.json і reports/<лаба>/app.cpuprofile (відкривається в
// Chrome DevTools → Performance). Профіль CPU охоплює розігрів і замір: обидва
// — та сама суміш.
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { LAB } from "../demo-lib.js";
import {
  CONNECTIONS,
  PAUSE_S,
  LOAD_DB,
  MEASURE_S,
  WARMUP_S,
  cooldown,
  environment,
  prepareDatabase,
  probeSummary,
  root,
  runMix,
  startServer,
  summarize,
  superuser,
  STAGE,
  out,
} from "./stand.js";

const TOP = 15;
mkdirSync(out, { recursive: true });
const work = mkdtempSync(join(tmpdir(), "labqueue-profile-"));

/**
 * @typedef {{ id: number, callFrame: { functionName: string, url: string,
 *   lineNumber: number }, children?: number[] }} ProfileNode
 * @typedef {{ nodes: ProfileNode[], samples: number[], timeDeltas: number[] }} CpuProfile
 */

/**
 * Куди йде CPU: власний час (self) за функціями й за групами — код
 * застосунку (dist/), пакет із node_modules, внутрішнє Node, GC, простій.
 * @param {CpuProfile} profile
 */
function cpuBreakdown(profile) {
  /** @type {Map<number, number>} */
  const selfUs = new Map();
  profile.samples.forEach((id, i) => {
    selfUs.set(id, (selfUs.get(id) ?? 0) + (profile.timeDeltas[i] ?? 0));
  });
  /** @type {Map<string, number>} */
  const byFunction = new Map();
  /** @type {Map<string, number>} */
  const byGroup = new Map();
  let totalUs = 0;
  for (const node of profile.nodes) {
    const us = selfUs.get(node.id) ?? 0;
    if (us === 0) continue;
    totalUs += us;
    const { functionName, url, lineNumber } = node.callFrame;
    const file = url;
    const pkg = /node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(file)?.[1];
    const group = pkg
      ? pkg
      : file.startsWith("dist/")
        ? "застосунок (dist/)"
        : file.startsWith("node:") || file === ""
          ? functionName.startsWith("(")
            ? functionName
            : "Node.js (вбудоване)"
          : file;
    byGroup.set(group, (byGroup.get(group) ?? 0) + us);
    const key = `${functionName || "(анонімна)"} ${file}:${lineNumber + 1}`;
    byFunction.set(key, (byFunction.get(key) ?? 0) + us);
  }
  const share = (/** @type {number} */ us) => ({
    ms: Math.round(us / 1000),
    share: Math.round((us / totalUs) * 1000) / 10,
  });
  const top = (
    /** @type {Map<string, number>} */ map,
    /** @type {number} */ n,
  ) =>
    [...map.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, n)
      .map(([name, us]) => ({ name, ...share(us) }));
  return {
    totalMs: Math.round(totalUs / 1000),
    byGroup: top(byGroup, TOP),
    topSelf: top(byFunction, TOP),
  };
}

const admin = superuser("postgres");
try {
  const [{ shared_preload_libraries: preload }] =
    await admin`show shared_preload_libraries`;
  if (!String(preload).includes("pg_stat_statements")) {
    throw new Error(
      "pg_stat_statements не завантажено: make db-down && make db-up (ADR-0046)",
    );
  }
} finally {
  await admin.end();
}

const dataset = await prepareDatabase();
await cooldown();
const su = superuser(LOAD_DB);
const probeOut = join(work, "probe.json");
const server = await startServer({
  nodeArgs: [
    "--cpu-prof",
    "--cpu-prof-dir",
    work,
    "--cpu-prof-name",
    "app.cpuprofile",
  ],
  probeOut,
  logFile: join(work, "server.log"),
});
let ok = false;
try {
  await su`create extension if not exists pg_stat_statements`;
  await runMix(WARMUP_S);
  await su`select pg_stat_statements_reset()`;
  const from = Date.now();
  const mix = await runMix(MEASURE_S);
  const to = Date.now();
  const sql = await su`
    select query, calls::int, rows::int,
      round(total_exec_time::numeric, 1)::float8 as total_ms,
      round(mean_exec_time::numeric, 3)::float8 as mean_ms
    from pg_stat_statements
    where dbid = (select oid from pg_database where datname = ${LOAD_DB})
    order by total_exec_time desc
    limit ${TOP}`;
  const [{ total: sqlTotalMs }] = await su`
    select coalesce(sum(total_exec_time), 0)::float8 as total
    from pg_stat_statements
    where dbid = (select oid from pg_database where datname = ${LOAD_DB})`;
  await server.stop();

  const load = summarize(mix);
  const latencies = Object.values(mix.byScenario).flatMap((s) => s.latencies);
  const meanLatencyMs = latencies.reduce((a, b) => a + b, 0) / latencies.length;
  const proc = probeSummary(probeOut, from, to);
  const cpuprofile = join(out, "app.cpuprofile");
  // Шляхи файлів — відносно кореня репозиторію: без локального шляху автора.
  writeFileSync(
    cpuprofile,
    readFileSync(join(work, "app.cpuprofile"), "utf8").replaceAll(
      `${pathToFileURL(root).href}/`,
      "",
    ),
  );
  /** @type {CpuProfile} */
  const profile = JSON.parse(readFileSync(cpuprofile, "utf8"));
  const round = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;

  const report = {
    lab: LAB,
    stage: STAGE,
    sha: server.sha,
    date: new Date().toISOString(),
    environment: await environment(),
    config: {
      connections: CONNECTIONS,
      warmupS: WARMUP_S,
      measureS: MEASURE_S,
      pauseS: PAUSE_S,
      nodeArgs: "--cpu-prof",
      note: "затримки під профайлером вищі, ніж у make load; порівнювати частки, не абсолютні мс",
    },
    dataset,
    load,
    // CPU проти очікування на один запит у вікні заміру: процесорний час
    // процесу, час виконання SQL у PostgreSQL і середня затримка API.
    perRequest: {
      requests: load.requests,
      meanLatencyMs: round(meanLatencyMs),
      appCpuMs: round(proc.cpuMs / load.requests),
      sqlMs: round(sqlTotalMs / load.requests),
      sqlTotalMs: Math.round(sqlTotalMs),
      concurrency: CONNECTIONS,
    },
    process: proc,
    sql,
    cpu: cpuBreakdown(profile),
  };
  writeFileSync(
    join(out, "profile.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  console.log(
    `profile: ${load.rps} RPS під профайлером; CPU застосунку ${report.perRequest.appCpuMs} мс/запит, SQL ${report.perRequest.sqlMs} мс/запит, затримка ${report.perRequest.meanLatencyMs} мс`,
  );
  console.log(
    `profile: звіт — reports/${LAB}/${STAGE}/profile.json, app.cpuprofile; sha ${server.sha}`,
  );
  ok = true;
} finally {
  if (!ok) {
    await server.stop();
    console.error(`profile: збій, лог і семпли — ${work}`);
  }
  await su.end();
  if (ok) rmSync(work, { recursive: true, force: true });
}
