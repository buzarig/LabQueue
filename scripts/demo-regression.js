// Демонстрація регресійної перевірки вузького місця (spec лаби 5, критерій 11):
// tests/db/summaries-rows.test.js падає на коді базової лінії й проходить на
// HEAD. У тимчасовому клоні: checkout коміту базової лінії (sha з
// reports/<лаба>/baseline/load.json) + тест із HEAD → очікувана відмова;
// checkout HEAD → тест проходить. Робоче репо не змінюється.
// Звіт — reports/<лаба>/regression.txt.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  LAB,
  must,
  normalize,
  reports,
  root,
  run,
  withSandbox,
} from "./demo-lib.js";

const TEST = "tests/db/summaries-rows.test.js";
const envFile = join(root, ".env");
if (!process.env.DATABASE_URL && existsSync(envFile)) {
  process.loadEnvFile(envFile);
}
const { sha: baseline } = JSON.parse(
  readFileSync(join(reports, "baseline", "load.json"), "utf8"),
);
const head = must("git", ["rev-parse", "HEAD"], root).trim();

withSandbox(({ tmp, repo }) => {
  const test = readFileSync(join(repo, TEST), "utf8");
  must("git", ["checkout", "--quiet", baseline], repo);
  writeFileSync(join(repo, TEST), test);
  const before = run("node", ["--test", TEST], repo);
  must("git", ["checkout", "--quiet", "--", "."], repo);
  must("git", ["clean", "--quiet", "-fd", "tests"], repo);
  must("git", ["checkout", "--quiet", head], repo);
  // З лаби 5 застосунок імпортує зібраний @labqueue/queue (ADR-0048), а
  // npm ci його не збирає.
  must("npm", ["run", "--silent", "build", "-w", "@labqueue/queue"], repo);
  const after = run("node", ["--test", TEST], repo);

  if (before.code === 0) {
    throw new Error(`regression.txt: на ${baseline} тест мав упасти`);
  }
  if (after.code !== 0) {
    throw new Error(`regression.txt: на ${head} тест упав\n${after.output}`);
  }
  const text = [
    "# К11 лаби 5: регресійна перевірка вузького місця S9 (summaries)",
    `# Відтворення: make report-regression, вихідний коміт ${head}`,
    "",
    `## До виправлення: код базової лінії ${baseline} + тест із HEAD`,
    `# Команда: node --test ${TEST}`,
    `# Код виходу: ${before.code} (очікувано ≠ 0 — тест ловить вузьке місце)`,
    "",
    normalize(before.output, tmp).replace(/^\s+at .*\n?/gm, ""),
    "",
    `## Після виправлення: HEAD ${head}`,
    `# Команда: node --test ${TEST}`,
    `# Код виходу: ${after.code} (очікувано 0)`,
    "",
    normalize(after.output, tmp),
    "",
  ].join("\n");
  writeFileSync(join(reports, "regression.txt"), text);
  console.log(
    `regression.txt: падає на ${baseline.slice(0, 7)}, проходить на ${head.slice(0, 7)} (${LAB})`,
  );
});
