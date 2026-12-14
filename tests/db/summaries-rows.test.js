// Регресія вузького місця лаби 5 (spec, критерій 11; reports/lab5/baseline/):
// S9 рахує стан черг занять групи запитом summaries. До виправлення він читав
// усі записи занять — з історією «зараховано», «вийшов» тощо, — і час S9 ріс
// разом з історією черги (80 % часу SQL під навантаженням). Стан черги —
// лише активні записи, тож запит має читати не більше рядків, ніж їх є.
//
// Перевірка детермінована: EXPLAIN (ANALYZE, FORMAT JSON) того самого SQL з
// тими самими параметрами, що виконав застосунок, — фактична кількість
// рядків, прочитаних із queue.entries, а не час.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import postgres from "postgres";
import { createApp } from "../../src/main.js";
import { createTestDb } from "./harness.js";

const HISTORY = 2000;
const WAITING = 3;

/** @type {Awaited<ReturnType<typeof createTestDb>>} */
let db;
/** @type {Awaited<ReturnType<typeof createApp>>} */
let app;
/** @type {string[] | null} */
let log = null;
const sessionId = randomUUID();

before(async () => {
  db = await createTestDb();
  const sql = db.connect();
  try {
    await sql`
      insert into sessions.sessions
        (id, subject_id, group_id, teacher_id, starts_at, room, queue_limit, state)
      values (${sessionId}, 'nodejs', 'kn-21', 't-1', '2026-12-01T10:00:00Z',
        '301', 30, 'open')`;
    await sql`
      insert into sessions.session_labs (session_id, lab_id)
      values (${sessionId}, 'nodejs-1')`;
    // Історія: завершені записи; наприкінці — кілька в черзі.
    await sql`
      insert into queue.entries
        (id, session_id, teacher_id, student_id, lab_id, status, seq,
         enqueued_at, called_at, started_at, finished_at, score)
      select gen_random_uuid(), ${sessionId}, 't-1', 'h-' || n, 'nodejs-1',
        case when n % 2 = 0 then 'passed' else 'left' end, n,
        '2026-12-01T10:00:00Z', null, null, '2026-12-01T11:00:00Z',
        case when n % 2 = 0 then 80 end
      from generate_series(1, ${HISTORY}) n`;
    await sql`
      insert into queue.entries
        (id, session_id, teacher_id, student_id, lab_id, status, seq, enqueued_at)
      select gen_random_uuid(), ${sessionId}, 't-1', 'w-' || n, 'nodejs-1',
        'waiting', ${HISTORY} + n, '2026-12-01T12:00:00Z'
      from generate_series(1, ${WAITING}) n`;
    await sql`analyze queue.entries`;
  } finally {
    await sql.end();
  }
  app = await createApp({
    storage: "pg",
    databaseUrl: db.url,
    logger: false,
    onQuery: (query) => log?.push(query),
  });
});

after(async () => {
  await app?.close();
  await db?.drop();
});

/**
 * Прочитані рядки вузлів плану на queue.entries: повернуті плюс відкинуті
 * фільтром або перевіркою bitmap — інакше seq scan із фільтром за статусом
 * виглядав би дешевим.
 * @param {any} node
 * @returns {number[]}
 */
function entriesRows(node) {
  const own =
    node["Relation Name"] === "entries"
      ? [
          (node["Actual Rows"] +
            (node["Rows Removed by Filter"] ?? 0) +
            (node["Rows Removed by Index Recheck"] ?? 0)) *
            node["Actual Loops"],
        ]
      : [];
  return [...own, ...(node.Plans ?? []).flatMap(entriesRows)];
}

test(`S9: summaries читає лише активні записи — ${WAITING} в черзі, ${HISTORY} в історії`, async () => {
  log = [];
  const res = await app.inject({
    url: "/sessions",
    headers: { "x-user-id": "s-1" },
  });
  const queries = log;
  log = null;
  assert.equal(res.statusCode, 200);
  const mine = res
    .json()
    .find((/** @type {{ id: string }} */ s) => s.id === sessionId);
  assert.equal(mine.waitingCount, WAITING);

  const summaries = queries.find((q) => /waiting_count/.test(q));
  assert.ok(summaries, "S9 не виконав запит summaries");
  const sql = postgres(db.url, { max: 1, onnotice: () => {} });
  try {
    const [row] = await sql.unsafe(
      `explain (analyze, format json) ${summaries}`,
      /** @type {never} */ ([[sessionId]]),
    );
    const rows = entriesRows(row["QUERY PLAN"][0].Plan);
    assert.ok(rows.length > 0, "у плані немає читання queue.entries");
    const read = Math.max(...rows);
    assert.ok(
      read <= WAITING,
      `summaries прочитав ${read} рядків queue.entries, активних — ${WAITING}`,
    );
  } finally {
    await sql.end();
  }
});
