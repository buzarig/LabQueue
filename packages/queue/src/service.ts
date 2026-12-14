// Сервіс queue (ADR-0031, ADR-0048): записи черги, виклик, прийом, результат, неявки,
// завершення заняття, стан черг, позиція, вихід, історія (architecture.md,
// S4–S13; інваріанти I1–I11). Кожна змінювальна команда
// — один unitOfWork під блокуванням за викладачем заняття (ADR-0022);
// доменні відмови — всередині, щоб ключ ідемпотентності зберіг і їх (ADR-0035).
// Переходи статусів запису — transitions.ts (ADR-0037). Усі залежності —
// порти з ports.ts через параметр фабрики (ADR-0049).
import {
  alreadyInQueue,
  droppedFromSession,
  enrollmentClosed,
  entryNotFound,
  labNotAccepted,
  noActiveEntry,
  notEntryOwner,
  notInGroup,
  notSessionOwner,
  queueEmpty,
  queueLimitReached,
  sessionNotFound,
  teacherBusy,
} from "./errors.ts";
import type { Entry, HistoryItem, Result } from "./model.ts";
import type { QueueDeps, QueueSession } from "./ports.ts";
import * as transitions from "./transitions.ts";

/** Орієнтовний час: останні 5 здач заняття, без них — 10 хв (sf-19 лаби 1). */
const ETA_SAMPLE = 5;
const ETA_DEFAULT_MINUTES = 10;

/** Сервіс черги S4–S13 на переданих залежностях (ADR-0049). */
export function createQueueService({
  repo,
  identity,
  sessions,
  catalog,
  unitOfWork,
  clock,
  ids,
  log,
}: QueueDeps) {
  const now = () => clock.now().toISOString();

  /** Заняття, яким керує поточний викладач: 404 → 403 (data.md). */
  async function ownedSession(sessionId: string): Promise<QueueSession> {
    const session = await sessions.getById(sessionId);
    if (!session) throw sessionNotFound();
    const teacher = identity.requireRole("teacher");
    if (session.teacherId !== teacher.id) throw notSessionOwner();
    return session;
  }

  /**
   * Запис, яким керує поточний викладач, під блокуванням за ним; після
   * блокування читається ще раз. Ключ блокування — з самого запису (ADR-0029).
   * Стан перевіряє перехід із transitions.
   */
  async function ownedEntryLocked(entryId: string): Promise<Entry> {
    const entry = await repo.findEntry(entryId);
    if (!entry) throw entryNotFound();
    const teacher = identity.requireRole("teacher");
    if (entry.teacherId !== teacher.id) throw notSessionOwner();
    await repo.lockTeacher(entry.teacherId);
    return (await repo.findEntry(entryId)) as Entry;
  }

  /** Заняття групи поточного студента: 404 → 403 (I6, I11). */
  async function sessionOfMyGroup(sessionId: string) {
    const session = await sessions.getById(sessionId);
    if (!session) throw sessionNotFound();
    const student = identity.requireRole("student");
    if (student.groupId !== session.groupId) throw notInGroup();
    return { session, student };
  }

  async function save(entry: Entry, change: Partial<Entry>): Promise<Entry> {
    const updated = { ...entry, ...change };
    await repo.updateEntry(updated);
    return updated;
  }

  return {
    /**
     * S4. Завершити заняття (ADR-0005): лише з closed і без submitting (I10,
     * sf-18); waiting і called → missed; заняття → finished. Одна транзакція.
     */
    finish(sessionId: string) {
      return unitOfWork(async () => {
        const known = await ownedSession(sessionId);
        await repo.lockTeacher(known.teacherId);
        const session = (await sessions.getById(sessionId)) as QueueSession;
        transitions.assertFinishable(session.state);
        transitions.assertNoSubmitting(await repo.hasSubmitting(sessionId));
        const missedCount = await repo.missActive(
          sessionId,
          transitions.MISSED_ON_FINISH,
          now(),
        );
        const finished = await sessions.markFinished(session);
        return { ...finished, missedCount };
      });
    },

    /**
     * S9. Заняття групи студента зі станом черг. Зведення — одним викликом
     * для всіх занять, без запиту на кожне (К16).
     */
    async listForStudent() {
      const student = identity.requireRole("student");
      const list = await sessions.getByGroup(student.groupId as string);
      const summaries = new Map(
        (await repo.summaries(list.map((s) => s.id))).map((s) => [
          s.sessionId,
          s,
        ]),
      );
      return list.map((session) => {
        const summary = summaries.get(session.id);
        return {
          ...session,
          waitingCount: summary?.waitingCount ?? 0,
          calledStudentId: summary?.calledStudentId ?? null,
        };
      });
    },

    /**
     * S11. Своя позиція й орієнтовний час: позиція — ранг серед waiting за
     * seq (ADR-0001); час = позиція × середня тривалість останніх 5 здач
     * (від виклику до результату), без них — позиція × 10 хв.
     */
    async myPosition(sessionId: string) {
      const { student } = await sessionOfMyGroup(sessionId);
      const entry = await repo.activeOfStudent(sessionId, student.id);
      if (!entry) throw noActiveEntry();
      if (entry.status !== "waiting") {
        return { status: entry.status, position: null, etaMinutes: null };
      }
      const position = await repo.rankOf(sessionId, entry.seq);
      const average = await repo.averageDurationMs(sessionId, ETA_SAMPLE);
      const etaMinutes =
        average === null
          ? position * ETA_DEFAULT_MINUTES
          : Math.ceil((position * average) / 60_000);
      return { status: entry.status, position, etaMinutes };
    },

    /**
     * S12. Студент виходить зі свого запису, лише з waiting (sf-13).
     * Лічильник неявок не змінюється.
     */
    leave(entryId: string): Promise<Entry> {
      return unitOfWork(async () => {
        const entry = await repo.findEntry(entryId);
        if (!entry) throw entryNotFound();
        const student = identity.requireRole("student");
        if (entry.studentId !== student.id) throw notEntryOwner();
        await repo.lockTeacher(entry.teacherId);
        const fresh = (await repo.findEntry(entryId)) as Entry;
        return save(fresh, transitions.leave(fresh, now()));
      });
    },

    /**
     * S13. Історія здач студента (passed, rework). Заняття, предмети й лаби —
     * пакетно, по одному виклику на довідник (ADR-0004, К16).
     */
    async history(): Promise<HistoryItem[]> {
      const student = identity.requireRole("student");
      const done = await repo.historyOf(student.id);
      const sessionList = await sessions.getByIds(done.map((e) => e.sessionId));
      const [subjects, labs] = await Promise.all([
        catalog.subjectsByIds(sessionList.map((s) => s.subjectId)),
        catalog.labsByIds(done.map((e) => e.labId)),
      ]);
      const sessionById = new Map(sessionList.map((s) => [s.id, s]));
      const subjectById = new Map(subjects.map((s) => [s.id, s]));
      const labById = new Map(labs.map((l) => [l.id, l]));
      return done.map((entry) => {
        const session = sessionById.get(entry.sessionId) as QueueSession;
        const subject = subjectById.get(session.subjectId);
        const lab = labById.get(entry.labId);
        return {
          entryId: entry.id,
          sessionId: entry.sessionId,
          startsAt: session.startsAt,
          subjectId: session.subjectId,
          subjectName: subject?.name ?? session.subjectId,
          labId: entry.labId,
          labNumber: lab?.number ?? 0,
          labTitle: lab?.title ?? entry.labId,
          status: entry.status as "passed" | "rework",
          score: entry.score,
          finishedAt: entry.finishedAt as string,
        };
      });
    },

    /**
     * S10. Студент стає в чергу в кінець (I6 разом з I1, I2; I3 через seq).
     */
    enqueue(sessionId: string, labId: string): Promise<Entry> {
      return unitOfWork(async () => {
        const known = await sessions.getById(sessionId);
        if (!known) throw sessionNotFound();
        const student = identity.requireRole("student");
        if (student.groupId !== known.groupId) throw notInGroup();
        await repo.lockTeacher(known.teacherId);
        const session = (await sessions.getById(sessionId)) as QueueSession;
        if (session.state !== "open") throw enrollmentClosed();
        if (!session.labIds.includes(labId)) throw labNotAccepted();
        if (
          transitions.isDropped(await repo.noShowCount(sessionId, student.id))
        ) {
          throw droppedFromSession();
        }
        if (await repo.activeOfStudent(sessionId, student.id)) {
          throw alreadyInQueue();
        }
        if ((await repo.countActive(sessionId)) >= session.queueLimit) {
          throw queueLimitReached();
        }
        const entry: Entry = {
          id: ids.newId(),
          sessionId,
          teacherId: session.teacherId,
          studentId: student.id,
          labId,
          status: "waiting",
          seq: (await repo.maxSeq(sessionId)) + 1,
          enqueuedAt: now(),
          calledAt: null,
          startedAt: null,
          finishedAt: null,
          score: null,
        };
        await repo.insertEntry(entry);
        // processId і userId дописує логер із контексту запиту (ADR-0030).
        log.info(
          { sessionId, entryId: entry.id, labId, seq: entry.seq },
          "студент записався в чергу",
        );
        return entry;
      });
    },

    /**
     * S5. Викликати першого за seq. I4: у викладача немає called/submitting
     * на жодному його занятті.
     */
    callNext(sessionId: string): Promise<Entry> {
      return unitOfWork(async () => {
        const session = await ownedSession(sessionId);
        await repo.lockTeacher(session.teacherId);
        if (await repo.teacherBusy(session.teacherId)) throw teacherBusy();
        const next = await repo.firstWaiting(sessionId);
        if (!next) throw queueEmpty();
        return save(next, transitions.call(next, now()));
      });
    },

    /**
     * S6. Почати прийом: called → submitting (sf-17).
     */
    start(entryId: string): Promise<Entry> {
      return unitOfWork(async () => {
        const entry = await ownedEntryLocked(entryId);
        return save(entry, transitions.start(entry, now()));
      });
    },

    /**
     * S7. Результат: submitting → passed (бал 0–100) | rework (без балу), I9.
     */
    result(entryId: string, input: Result): Promise<Entry> {
      return unitOfWork(async () => {
        const entry = await ownedEntryLocked(entryId);
        return save(entry, transitions.result(entry, input, now()));
      });
    },

    /**
     * S8. Неявка лише з called (sf-8): перша — у кінець черги, друга — «вибув».
     * Лічильник — на пару (студент, заняття), не на запис (ADR-0003).
     */
    noShow(entryId: string): Promise<{ entry: Entry; noShowCount: number }> {
      return unitOfWork(async () => {
        const entry = await ownedEntryLocked(entryId);
        transitions.assertNoShow(entry);
        const count = await repo.addNoShow(entry.sessionId, entry.studentId);
        const updated = transitions.isDropped(count)
          ? await save(entry, transitions.drop(entry, now()))
          : await save(
              entry,
              transitions.requeue(
                entry,
                (await repo.maxSeq(entry.sessionId)) + 1,
              ),
            );
        return { entry: updated, noShowCount: count };
      });
    },
  };
}

export type QueueService = ReturnType<typeof createQueueService>;
