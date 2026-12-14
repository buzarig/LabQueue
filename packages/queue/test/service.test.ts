// Сервіс бібліотеки на підставлених залежностях (spec лаби 5, критерій 10;
// ADR-0049): без PostgreSQL, Fastify і застосунку. Перевіряє сценарії
// суміші навантаження (S9–S12) і те, що час, id, транзакція й лог
// приходять лише з портів.
import { describe, expect, test } from "vitest";
import { createQueueService } from "../src/service.ts";
import { NOW, STUDENT, deps, entry, fakeSessions, session } from "./fakes.ts";

const code = (promise: Promise<unknown>) =>
  promise.then(
    () => "ok",
    (error: { code?: string }) => error.code,
  );

describe("S10: стати в чергу", () => {
  test("id — з ids, seq — наступний, час — з clock, одна транзакція, запис у лог", async () => {
    const t = deps({ entries: [entry({ id: "old", studentId: "x", seq: 4 })] });
    const created = await createQueueService(t.deps).enqueue(
      "s-open",
      "nodejs-1",
    );
    expect(created).toMatchObject({
      id: "id-1",
      seq: 5,
      status: "waiting",
      studentId: STUDENT.id,
      teacherId: "t-1",
      enqueuedAt: NOW.toISOString(),
    });
    expect(t.repo.entries).toHaveLength(2);
    expect(t.repo.locks).toEqual(["t-1"]);
    expect(t.transactions()).toBe(1);
    expect(t.logged).toEqual([
      {
        fields: {
          sessionId: "s-open",
          entryId: "id-1",
          labId: "nodejs-1",
          seq: 5,
        },
        msg: "студент записався в чергу",
      },
    ]);
  });

  test.each([
    ["інша група", { groupId: "g-2" }, "NOT_IN_GROUP"],
    ["запис закритий", { state: "closed" as const }, "ENROLLMENT_CLOSED"],
    ["лаба не приймається", { labIds: ["db-1"] }, "LAB_NOT_ACCEPTED"],
    ["ліміт черги", { queueLimit: 1 }, "QUEUE_LIMIT_REACHED"],
  ])("%s → %s", async (_name, over, expected) => {
    const t = deps({
      sessions: fakeSessions([session(over)]),
      entries: [entry({ id: "other", studentId: "x" })],
    });
    expect(
      await code(createQueueService(t.deps).enqueue("s-open", "nodejs-1")),
    ).toBe(expected);
  });

  test("уже в черзі → ALREADY_IN_QUEUE; немає заняття → SESSION_NOT_FOUND", async () => {
    const t = deps({ entries: [entry()] });
    const service = createQueueService(t.deps);
    expect(await code(service.enqueue("s-open", "nodejs-1"))).toBe(
      "ALREADY_IN_QUEUE",
    );
    expect(await code(service.enqueue("nope", "nodejs-1"))).toBe(
      "SESSION_NOT_FOUND",
    );
  });
});

describe("S11: позиція й орієнтовний час", () => {
  test("ранг серед waiting і час за замовчуванням 10 хв на позицію", async () => {
    const t = deps({
      entries: [
        entry({ id: "a", studentId: "x", seq: 1 }),
        entry({ id: "b", studentId: "y", seq: 2, status: "left" }),
        entry({ id: "me", seq: 3 }),
      ],
    });
    expect(await createQueueService(t.deps).myPosition("s-open")).toEqual({
      status: "waiting",
      position: 2,
      etaMinutes: 20,
    });
  });

  test("з історією — позиція × середня тривалість здачі", async () => {
    const t = deps({
      entries: [
        entry({
          id: "done",
          studentId: "x",
          status: "passed",
          score: 90,
          calledAt: "2026-12-14T10:00:00.000Z",
          finishedAt: "2026-12-14T10:06:00.000Z",
        }),
        entry({ id: "me", seq: 2 }),
      ],
    });
    expect(await createQueueService(t.deps).myPosition("s-open")).toEqual({
      status: "waiting",
      position: 1,
      etaMinutes: 6,
    });
  });

  test("немає активного запису → NO_ACTIVE_ENTRY", async () => {
    const t = deps();
    expect(await code(createQueueService(t.deps).myPosition("s-open"))).toBe(
      "NO_ACTIVE_ENTRY",
    );
  });
});

describe("S12: вийти з черги", () => {
  test("waiting → left, finishedAt — з clock, під блокуванням викладача", async () => {
    const t = deps({ entries: [entry()] });
    const left = await createQueueService(t.deps).leave("e-1");
    expect(left).toMatchObject({
      status: "left",
      finishedAt: NOW.toISOString(),
    });
    expect(t.repo.entries[0]?.status).toBe("left");
    expect(t.repo.locks).toEqual(["t-1"]);
  });

  test("чужий запис → NOT_ENTRY_OWNER; викладач → FORBIDDEN_ROLE", async () => {
    const t = deps({ entries: [entry({ studentId: "x" })] });
    const service = createQueueService(t.deps);
    expect(await code(service.leave("e-1"))).toBe("NOT_ENTRY_OWNER");
    t.identity.as({ id: "t-1", role: "teacher", groupId: null });
    expect(await code(service.leave("e-1"))).toBe("FORBIDDEN_ROLE");
  });
});

describe("S9: заняття групи зі станом черг", () => {
  test("зведення лише за активними; заняття без черги — 0 і null", async () => {
    const t = deps({
      sessions: fakeSessions([
        session(),
        session({ id: "s-done", state: "finished" }),
        session({ id: "s-other", groupId: "g-2" }),
      ]),
      entries: [
        entry({ id: "w1", studentId: "a", seq: 1 }),
        entry({ id: "w2", studentId: "b", seq: 2 }),
        entry({ id: "c", studentId: "c", seq: 3, status: "called" }),
        entry({ id: "h", sessionId: "s-done", status: "passed", score: 70 }),
      ],
    });
    const list = await createQueueService(t.deps).listForStudent();
    expect(
      list.map(({ id, waitingCount, calledStudentId }) => ({
        id,
        waitingCount,
        calledStudentId,
      })),
    ).toEqual([
      { id: "s-open", waitingCount: 2, calledStudentId: "c" },
      { id: "s-done", waitingCount: 0, calledStudentId: null },
    ]);
    expect(t.transactions()).toBe(0);
  });
});
