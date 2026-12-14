// Моделі queue (ADR-0031, ADR-0048): записи черги й неявки
// (architecture.md, «Дані (ER)», «Стани» → QueueEntry; ADR-0001, ADR-0003,
// ADR-0029).

export type EntryStatus =
  | "waiting"
  | "called"
  | "submitting"
  | "passed"
  | "rework"
  | "left"
  | "dropped"
  | "missed";

/** Активні статуси (I1, I2). */
export const ACTIVE = ["waiting", "called", "submitting"] as const;

/**
 * Запис черги. teacherId — незмінна копія з заняття (ADR-0029). Позиція не
 * зберігається: це ранг серед waiting за seq (ADR-0001). Час — рядки ISO.
 */
export interface Entry {
  id: string;
  sessionId: string;
  teacherId: string;
  studentId: string;
  labId: string;
  status: EntryStatus;
  seq: number;
  enqueuedAt: string;
  calledAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  score: number | null;
}

export interface NoShow {
  sessionId: string;
  studentId: string;
  count: number;
}

export interface Result {
  outcome: "passed" | "rework";
  score?: number;
}

/** Зведення черги заняття для S9. */
export interface QueueSummary {
  sessionId: string;
  waitingCount: number;
  calledStudentId: string | null;
}

/** Рядок історії S13 (data.md: дата, предмет, лаба, бал). */
export interface HistoryItem {
  entryId: string;
  sessionId: string;
  startsAt: string;
  subjectId: string;
  subjectName: string;
  labId: string;
  labNumber: number;
  labTitle: string;
  status: "passed" | "rework";
  score: number | null;
  finishedAt: string;
}
