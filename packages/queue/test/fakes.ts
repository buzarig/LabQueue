// Фейки портів (ADR-0049) для тестів бібліотеки: жодної БД, HTTP чи
// AsyncLocalStorage — лише об'єкти, що задовольняють інтерфейси ports.ts.
// Якщо порт зміниться, tsc покаже тут розбіжність.
import { ACTIVE, type Entry, type QueueSummary } from "../src/model.ts";
import type {
  CatalogPort,
  CurrentUser,
  IdentityPort,
  QueueDeps,
  QueueRepo,
  QueueSession,
  Role,
  SessionsPort,
} from "../src/ports.ts";

const isActive = (e: Entry) => (ACTIVE as readonly string[]).includes(e.status);

/** QueueRepo у масиві: та сама семантика, що й адаптери застосунку. */
export function fakeRepo(entries: Entry[] = []): QueueRepo & {
  entries: Entry[];
  locks: string[];
} {
  const noShows = new Map<string, number>();
  const locks: string[] = [];
  return {
    entries,
    locks,
    async lockTeacher(teacherId) {
      locks.push(teacherId);
    },
    async findEntry(id) {
      const found = entries.find((e) => e.id === id);
      return found && { ...found };
    },
    async activeOfStudent(sessionId, studentId) {
      return entries.find(
        (e) =>
          e.sessionId === sessionId && e.studentId === studentId && isActive(e),
      );
    },
    async countActive(sessionId) {
      return entries.filter((e) => e.sessionId === sessionId && isActive(e))
        .length;
    },
    async maxSeq(sessionId) {
      return Math.max(
        0,
        ...entries.filter((e) => e.sessionId === sessionId).map((e) => e.seq),
      );
    },
    async firstWaiting(sessionId) {
      return entries
        .filter((e) => e.sessionId === sessionId && e.status === "waiting")
        .sort((a, b) => a.seq - b.seq)[0];
    },
    async teacherBusy(teacherId) {
      return entries.some(
        (e) =>
          e.teacherId === teacherId &&
          (e.status === "called" || e.status === "submitting"),
      );
    },
    async insertEntry(entry) {
      entries.push({ ...entry });
    },
    async updateEntry(entry) {
      const i = entries.findIndex((e) => e.id === entry.id);
      entries[i] = { ...entry };
    },
    async noShowCount(sessionId, studentId) {
      return noShows.get(`${sessionId}/${studentId}`) ?? 0;
    },
    async addNoShow(sessionId, studentId) {
      const key = `${sessionId}/${studentId}`;
      const count = (noShows.get(key) ?? 0) + 1;
      noShows.set(key, count);
      return count;
    },
    async hasSubmitting(sessionId) {
      return entries.some(
        (e) => e.sessionId === sessionId && e.status === "submitting",
      );
    },
    async missActive(sessionId, statuses, at) {
      let n = 0;
      for (const e of entries) {
        if (e.sessionId === sessionId && statuses.includes(e.status)) {
          e.status = "missed";
          e.finishedAt = at;
          n++;
        }
      }
      return n;
    },
    async summaries(sessionIds) {
      const result: QueueSummary[] = [];
      for (const sessionId of new Set(sessionIds)) {
        const active = entries.filter(
          (e) => e.sessionId === sessionId && isActive(e),
        );
        if (active.length === 0) continue;
        result.push({
          sessionId,
          waitingCount: active.filter((e) => e.status === "waiting").length,
          calledStudentId:
            active.find((e) => e.status !== "waiting")?.studentId ?? null,
        });
      }
      return result;
    },
    async rankOf(sessionId, seq) {
      return (
        entries.filter(
          (e) =>
            e.sessionId === sessionId && e.status === "waiting" && e.seq < seq,
        ).length + 1
      );
    },
    async averageDurationMs(sessionId, limit) {
      const done = entries
        .filter(
          (e) =>
            e.sessionId === sessionId &&
            (e.status === "passed" || e.status === "rework") &&
            e.calledAt &&
            e.finishedAt,
        )
        .sort((a, b) => (b.finishedAt ?? "").localeCompare(a.finishedAt ?? ""))
        .slice(0, limit);
      if (done.length === 0) return null;
      const total = done.reduce(
        (n, e) =>
          n + Date.parse(e.finishedAt ?? "") - Date.parse(e.calledAt ?? ""),
        0,
      );
      return total / done.length;
    },
    async historyOf(studentId) {
      return entries.filter(
        (e) =>
          e.studentId === studentId &&
          (e.status === "passed" || e.status === "rework"),
      );
    },
  };
}

/** Поточний користувач — змінюється тестом; інша роль → FORBIDDEN_ROLE. */
export function fakeIdentity(user: CurrentUser): IdentityPort & {
  as(next: CurrentUser): void;
} {
  let current = user;
  return {
    as(next) {
      current = next;
    },
    requireRole(role: Role) {
      if (current.role !== role) {
        throw Object.assign(new Error("роль"), {
          code: "FORBIDDEN_ROLE",
          statusCode: 403,
        });
      }
      return current;
    },
  };
}

export function fakeSessions(list: QueueSession[]): SessionsPort {
  return {
    async getById(id) {
      return list.find((s) => s.id === id);
    },
    async getByIds(ids) {
      return list.filter((s) => ids.includes(s.id));
    },
    async getByGroup(groupId) {
      return list.filter((s) => s.groupId === groupId);
    },
    async markFinished(session) {
      return { ...session, state: "finished" };
    },
  };
}

export const fakeCatalog: CatalogPort = {
  async subjectsByIds(ids) {
    return ids.map((id) => ({ id, name: `Предмет ${id}` }));
  },
  async labsByIds(ids) {
    return ids.map((id, i) => ({ id, number: i + 1, title: `Лаба ${id}` }));
  },
};

export const session = (over: Partial<QueueSession> = {}): QueueSession => ({
  id: "s-open",
  subjectId: "nodejs",
  groupId: "g-1",
  teacherId: "t-1",
  startsAt: "2026-12-14T10:00:00.000Z",
  room: "301",
  queueLimit: 3,
  state: "open",
  labIds: ["nodejs-1"],
  ...over,
});

export const entry = (over: Partial<Entry> = {}): Entry => ({
  id: "e-1",
  sessionId: "s-open",
  teacherId: "t-1",
  studentId: "st-1",
  labId: "nodejs-1",
  status: "waiting",
  seq: 1,
  enqueuedAt: "2026-12-14T10:00:00.000Z",
  calledAt: null,
  startedAt: null,
  finishedAt: null,
  score: null,
  ...over,
});

export const STUDENT: CurrentUser = {
  id: "st-1",
  role: "student",
  groupId: "g-1",
};
export const NOW = new Date("2026-12-14T12:00:00.000Z");

/**
 * Усі вісім портів підставлені (ADR-0049): годинник фіксований, id —
 * лічильник, unitOfWork рахує транзакції й просто виконує роботу, лог —
 * масив.
 */
export function deps(
  over: Partial<QueueDeps> & {
    entries?: Entry[];
    sessions?: SessionsPort;
  } = {},
) {
  const repo = fakeRepo(over.entries ?? []);
  const identity = fakeIdentity(STUDENT);
  const logged: { fields: object; msg: string }[] = [];
  let next = 0;
  let transactions = 0;
  const all: QueueDeps = {
    repo,
    identity,
    sessions: fakeSessions([session()]),
    catalog: fakeCatalog,
    unitOfWork: async (work) => {
      transactions++;
      return work();
    },
    clock: { now: () => NOW },
    ids: { newId: () => `id-${++next}` },
    log: { info: (fields, msg) => logged.push({ fields, msg }) },
    ...over,
  };
  return {
    deps: all,
    repo,
    identity,
    logged,
    transactions: () => transactions,
  };
}
