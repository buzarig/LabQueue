// Машина станів запису черги (ADR-0037, ADR-0048; architecture.md, «Стани» →
// QueueEntry): S4–S8, S12. Чисті функції без I/O — час, seq і лічильник
// неявок приходять параметрами. Перехід повертає зміну полів запису або
// кидає помилку з errors.ts; зберігає зміну сервіс.
import {
  entryStateConflict,
  scoreMismatch,
  sessionStateConflict,
  submittingInProgress,
} from "./errors.ts";
import type { Entry, EntryStatus, Result } from "./model.ts";

/** Друга неявка — «вибув» (I7, ADR-0003). */
export const MAX_NO_SHOWS = 2;

/**
 * Дозволені переходи: зі стану → у стани. passed, rework, left, dropped,
 * missed — кінцеві.
 */
const NEXT: Readonly<Record<EntryStatus, readonly EntryStatus[]>> = {
  waiting: ["called", "left", "missed"],
  called: ["submitting", "waiting", "dropped", "missed"],
  submitting: ["passed", "rework"],
  passed: [],
  rework: [],
  left: [],
  dropped: [],
  missed: [],
};

export function canTransition(from: EntryStatus, to: EntryStatus): boolean {
  return NEXT[from].includes(to);
}

/** Перехід недозволений → 409 ENTRY_STATE_CONFLICT. */
export function assertTransition(entry: Entry, to: EntryStatus): void {
  if (!canTransition(entry.status, to)) {
    throw entryStateConflict(entry.status, to);
  }
}

/** S5. Виклик: waiting → called. */
export function call(entry: Entry, at: string): Partial<Entry> {
  assertTransition(entry, "called");
  return { status: "called", calledAt: at };
}

/** S6. Почати прийом: called → submitting (sf-17). */
export function start(entry: Entry, at: string): Partial<Entry> {
  assertTransition(entry, "submitting");
  return { status: "submitting", startedAt: at };
}

/**
 * S7. Результат: submitting → passed (з балом) | rework (без балу), I9.
 * Спершу стан, потім бал — як і до ADR-0037.
 */
export function result(
  entry: Entry,
  { outcome, score }: Result,
  at: string,
): Partial<Entry> {
  assertTransition(entry, outcome);
  if (outcome === "passed" && score === undefined) {
    throw scoreMismatch("«Зараховано» вимагає бал 0–100");
  }
  if (outcome === "rework" && score !== undefined) {
    throw scoreMismatch("«На доопрацювання» без балу");
  }
  return {
    status: outcome,
    score: outcome === "passed" ? (score as number) : null,
    finishedAt: at,
  };
}

/**
 * S8. Неявку можна позначити лише з called (sf-8). Перевіряється до того,
 * як лічильник неявок збільшиться.
 */
export function assertNoShow(entry: Entry): void {
  assertTransition(entry, "waiting");
}

/**
 * S8. Лічильник неявок пари (студент, заняття) уже з цією неявкою: друга —
 * «вибув».
 */
export function isDropped(noShowCount: number): boolean {
  return noShowCount >= MAX_NO_SHOWS;
}

/** S8, друга неявка: called → dropped. */
export function drop(entry: Entry, at: string): Partial<Entry> {
  assertTransition(entry, "dropped");
  return { status: "dropped", finishedAt: at };
}

/** S8, перша неявка: called → waiting у кінець черги (новий seq, ADR-0001). */
export function requeue(entry: Entry, seq: number): Partial<Entry> {
  assertTransition(entry, "waiting");
  return { status: "waiting", seq };
}

/**
 * S12. Вихід студента: waiting → left (sf-13). Лічильник неявок не
 * змінюється.
 */
export function leave(entry: Entry, at: string): Partial<Entry> {
  assertTransition(entry, "left");
  return { status: "left", finishedAt: at };
}

/** S4. Завершити заняття можна лише з closed (ADR-0005). */
export function assertFinishable(sessionState: string): void {
  if (sessionState !== "closed") {
    throw sessionStateConflict(sessionState, "finished");
  }
}

/** S4. Поки хтось здає, заняття не завершується (I10, sf-18). */
export function assertNoSubmitting(hasSubmitting: boolean): void {
  if (hasSubmitting) throw submittingInProgress();
}

/**
 * S4. Статуси, з яких запис стає missed на завершенні заняття: waiting і
 * called. Виводяться з таблиці переходів, а не задаються вдруге.
 */
export const MISSED_ON_FINISH: readonly EntryStatus[] = (
  Object.keys(NEXT) as EntryStatus[]
).filter((from) => canTransition(from, "missed"));
