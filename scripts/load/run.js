// make load (spec лаби 5, критерії 1–5): LOAD_REPEATS повторів (типово 5)
// суміші S11/S9/S10/S12 на свіжому labqueue_load і новому процесі dist/main.js:
// розігрів 15 с, замір 60 с. Звіт — reports/<лаба>/load.json: стенд,
// /version, підрахунок набору, кожен повтор і медіана/мін/макс між повторами.
//
//   make load                       (зібраний dist/, make db-up)
//   LOAD_REPEATS=1 make load        (швидка перевірка стенду)
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LAB } from "../demo-lib.js";
import {
  CONNECTIONS,
  PAUSE_S,
  MEASURE_S,
  SCENARIOS,
  WARMUP_S,
  cooldown,
  environment,
  prepareDatabase,
  probeSummary,
  runMix,
  startServer,
  summarize,
  STAGE,
  out,
} from "./stand.js";

const REPEATS = Number(process.env.LOAD_REPEATS ?? 5);
// Лог застосунку (сотні МБ за повтор) і семпли — у тимчасовій теці; після
// успішного прогону вона видаляється, після збою лишається для розбору.
mkdirSync(out, { recursive: true });
const work = mkdtempSync(join(tmpdir(), "labqueue-load-"));

/** Медіана, мінімум і максимум значення між повторами. @param {(number | null)[]} values */
function spread(values) {
  const sorted = values.filter((v) => v !== null).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return {
    median: Math.round(median * 100) / 100,
    min: sorted[0],
    max: sorted.at(-1),
  };
}

/** @type {(ReturnType<typeof summarize> & { repeat: number, process: ReturnType<typeof probeSummary> })[]} */
const repeats = [];
let sha = "";
/** @type {Awaited<ReturnType<typeof prepareDatabase>> | undefined} */
let dataset;
for (let i = 1; i <= REPEATS; i++) {
  dataset = await prepareDatabase();
  await cooldown();
  const probeOut = join(work, `probe-${i}.json`);
  const server = await startServer({
    probeOut,
    logFile: join(work, `server-${i}.log`),
  });
  sha = server.sha;
  try {
    await runMix(WARMUP_S);
    const from = Date.now();
    const mix = await runMix(MEASURE_S);
    const to = Date.now();
    await server.stop();
    const result = summarize(mix);
    repeats.push({
      repeat: i,
      ...result,
      process: probeSummary(probeOut, from, to),
    });
    console.log(
      `load: повтор ${i}/${REPEATS} — ${result.rps} RPS, p95 ${result.p95} мс, помилок ${result.errors}`,
    );
  } catch (error) {
    await server.stop();
    console.error(`load: збій, лог і семпли — ${work}`);
    throw error;
  }
}

const metric = (
  /** @type {(r: (typeof repeats)[number]) => number | null} */ f,
) => spread(repeats.map(f));
const report = {
  lab: LAB,
  stage: STAGE,
  sha,
  date: new Date().toISOString(),
  environment: await environment(),
  config: {
    connections: CONNECTIONS,
    warmupS: WARMUP_S,
    measureS: MEASURE_S,
    pauseS: PAUSE_S,
    repeats: REPEATS,
    mix: "S11 50 : S9 30 : S10 10 : S12 10",
  },
  dataset,
  summary: {
    rps: metric((r) => r.rps),
    errors: repeats.reduce((n, r) => n + r.errors, 0),
    p50: metric((r) => r.p50),
    p95: metric((r) => r.p95),
    p99: metric((r) => r.p99),
    cpuShare: metric((r) => r.process.cpuShare),
    rssMbMax: metric((r) => r.process.rssMbMax),
    scenarios: Object.fromEntries(
      SCENARIOS.map((s) => [
        s,
        {
          rps: metric((r) => r.scenarios[s].rps),
          errors: repeats.reduce((n, r) => n + r.scenarios[s].errors, 0),
          p50: metric((r) => r.scenarios[s].p50),
          p95: metric((r) => r.scenarios[s].p95),
          p99: metric((r) => r.scenarios[s].p99),
        },
      ]),
    ),
  },
  repeats: repeats.map(({ process: proc, ...rest }) => ({
    ...rest,
    process: { ...proc, series: undefined },
  })),
};
writeFileSync(join(out, "load.json"), `${JSON.stringify(report, null, 2)}\n`);
rmSync(work, { recursive: true, force: true });
console.log(`load: звіт — reports/${LAB}/${STAGE}/load.json, sha ${sha}`);
if (report.summary.errors > 0) {
  console.error(
    `load: помилок ${report.summary.errors}, очікувалося 0 (критерій 5)`,
  );
  process.exit(1);
}
