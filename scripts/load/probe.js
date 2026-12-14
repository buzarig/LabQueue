// Семплер процесу застосунку для стенду навантаження (ADR-0046). Підключається
// через `node --import ./scripts/load/probe.js dist/main.js`; код src/ не
// змінюється. Щосекунди пише RSS, heapUsed, процесорний час за секунду й
// затримку event loop. На SIGTERM зберігає семпли в LOAD_PROBE_OUT і виходить
// через process.exit — тоді --cpu-prof теж записує профіль.
import { writeFileSync } from "node:fs";
import { monitorEventLoopDelay } from "node:perf_hooks";

const out = process.env.LOAD_PROBE_OUT;
if (!out) throw new Error("probe: немає LOAD_PROBE_OUT");

const loop = monitorEventLoopDelay({ resolution: 10 });
loop.enable();

/**
 * @type {{ t: number, rssMb: number, heapUsedMb: number, cpuMs: number,
 *   loopP50Ms: number, loopP99Ms: number, loopMaxMs: number }[]}
 */
const samples = [];
const mb = (/** @type {number} */ bytes) => Math.round(bytes / 1048576);
const ms = (/** @type {number} */ ns) => Math.round(ns / 1e4) / 100;
let cpu = process.cpuUsage();

const timer = setInterval(() => {
  const delta = process.cpuUsage(cpu);
  cpu = process.cpuUsage();
  const memory = process.memoryUsage();
  samples.push({
    t: Date.now(),
    rssMb: mb(memory.rss),
    heapUsedMb: mb(memory.heapUsed),
    cpuMs: Math.round((delta.user + delta.system) / 1000),
    loopP50Ms: ms(loop.percentile(50)),
    loopP99Ms: ms(loop.percentile(99)),
    loopMaxMs: ms(loop.max),
  });
  loop.reset();
}, 1000);
timer.unref();

process.once("SIGTERM", () => {
  clearInterval(timer);
  writeFileSync(out, JSON.stringify(samples));
  process.exit(0);
});
