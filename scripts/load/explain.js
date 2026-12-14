// make explain (spec лаби 5, критерій 8): EXPLAIN (ANALYZE, BUFFERS) для
// запиту з найбільшим сумарним часом у reports/<лаба>/profile.json
// (pg_stat_statements). Два стани labqueue_load: після make profile (набір +
// записи, додані навантаженням) і свіжий набір. Звіт —
// reports/<лаба>/explain.txt.
//
//   make profile && make explain
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";
import { LAB } from "../demo-lib.js";
import { LOAD_DB, STAGE, dbUrl, out, prepareDatabase } from "./stand.js";

const noop = () => {};

/**
 * Параметри для нормалізованих запитів pg_stat_statements ($1, $2…):
 * типові значення з набору — заняття першої групи.
 * @type {{ match: RegExp, params: (sql: import("postgres").Sql) => Promise<unknown[]> }[]}
 */
const PARAMS = [
  {
    match: /waiting_count[\s\S]*any\(\$1::uuid\[\]\)/,
    params: async (sql) => [
      (
        await sql`select id from sessions.sessions where group_id = 'lg-01' order by starts_at`
      ).map((r) => r.id),
    ],
  },
  {
    // S9: заняття групи (findByGroup)
    match: /from sessions\.sessions s[\s\S]*where s\.group_id = \$1/,
    params: async () => ["lg-01"],
  },
  {
    // S10, S11: заняття за id (findById)
    match: /from sessions\.sessions s[\s\S]*where s\.id = \$1/,
    params: async (sql) => [
      (
        await sql`select id from sessions.sessions where group_id = 'lg-01' and state = 'open'`
      )[0].id,
    ],
  },
];

/** @type {{ sha: string, sql: { query: string, calls: number, total_ms: number, mean_ms: number, rows: number }[] }} */
const profile = JSON.parse(readFileSync(join(out, "profile.json"), "utf8"));
const top = profile.sql[0];
if (!top) {
  throw new Error("explain: у profile.json немає запитів — make profile");
}
const found = PARAMS.find((p) => p.match.test(top.query));
if (!found) {
  throw new Error(
    `explain: немає параметрів для запиту — додайте в PARAMS:\n${top.query}`,
  );
}
const known = found;

/** Підрахунок рядків і план у поточному стані labqueue_load. */
async function explain() {
  const sql = postgres(dbUrl(LOAD_DB), { max: 1, onnotice: noop });
  try {
    const params = await known.params(sql);
    const [counts] = await sql`
      select
        (select count(*)::int from queue.entries) as entries,
        (select count(*)::int from queue.entries e
          join sessions.sessions s on s.id = e.session_id
          where s.group_id = 'lg-01') as entries_of_group,
        (select count(*)::int from queue.entries where status = 'left') as left_entries,
        (select count(*)::int from platform.idempotency_keys) as idempotency_keys`;
    await sql.unsafe(top.query, /** @type {never} */ (params)); // прогрів кешу
    const plan = await sql.unsafe(
      `explain (analyze, buffers) ${top.query}`,
      /** @type {never} */ (params),
    );
    return {
      counts,
      plan: plan.map((r) => r["QUERY PLAN"]).join("\n"),
    };
  } finally {
    await sql.end();
  }
}

const afterLoad = await explain();
await prepareDatabase();
const fresh = await explain();

const counts = (/** @type {Record<string, number>} */ c) =>
  Object.entries(c)
    .map(([k, v]) => `  ${k}: ${v}`)
    .join("\n");
const text = `# К8 лаби 5: EXPLAIN (ANALYZE, BUFFERS) запиту з найбільшим сумарним часом
# Відтворення: make profile && make explain
sha (profile.json): ${profile.sha}

## Запит (pg_stat_statements за замір make profile)
викликів: ${top.calls}, сумарно: ${top.total_ms} мс, у середньому: ${top.mean_ms} мс, рядків: ${top.rows}
${top.query}

Параметри — типові значення з набору для групи lg-01 (PARAMS у scripts/load/explain.js).

## 1. Стан після make profile (набір + записи від навантаження)
${counts(afterLoad.counts)}

${afterLoad.plan}

## 2. Свіжий набір (критерій 2)
${counts(fresh.counts)}

${fresh.plan}
`;
writeFileSync(join(out, "explain.txt"), text);
console.log(`explain: звіт — reports/${LAB}/${STAGE}/explain.txt`);
