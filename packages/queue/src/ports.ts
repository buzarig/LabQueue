// Контракти залежностей бібліотеки (ADR-0049): усе, що сервіс черги бере
// ззовні, — лише ці інтерфейси. Хто їх реалізує (PostgreSQL, пам'ять,
// модулі застосунку, AsyncLocalStorage), бібліотека не знає. Типи
// структурні: підходить будь-який об'єкт із потрібними методами — так
// само адаптери застосунку й фейки в тестах.
import type { Entry, EntryStatus, QueueSummary } from "./model.ts";

/** Дані черги. Кожна операція — один запит до сховища (data.md, «Запити сценаріїв»). */
export interface QueueRepo {
  /** Серіалізує команди одного викладача до кінця транзакції (ADR-0022). */
  lockTeacher(teacherId: string): Promise<void>;
  findEntry(id: string): Promise<Entry | undefined>;
  activeOfStudent(
    sessionId: string,
    studentId: string,
  ): Promise<Entry | undefined>;
  countActive(sessionId: string): Promise<number>;
  maxSeq(sessionId: string): Promise<number>;
  firstWaiting(sessionId: string): Promise<Entry | undefined>;
  teacherBusy(teacherId: string): Promise<boolean>;
  insertEntry(entry: Entry): Promise<void>;
  updateEntry(entry: Entry): Promise<void>;
  noShowCount(sessionId: string, studentId: string): Promise<number>;
  addNoShow(sessionId: string, studentId: string): Promise<number>;
  hasSubmitting(sessionId: string): Promise<boolean>;
  missActive(
    sessionId: string,
    statuses: readonly EntryStatus[],
    at: string,
  ): Promise<number>;
  /** S9: лише активні записи занять (CHK-29, лаба 5). */
  summaries(sessionIds: string[]): Promise<QueueSummary[]>;
  rankOf(sessionId: string, seq: number): Promise<number>;
  averageDurationMs(sessionId: string, limit: number): Promise<number | null>;
  historyOf(studentId: string): Promise<Entry[]>;
}

export type Role = "student" | "teacher";

/** Користувач поточного запиту. */
export interface CurrentUser {
  id: string;
  role: Role;
  groupId: string | null;
}

/** Хто робить запит: поточний користувач потрібної ролі, інакше — відмова. */
export interface IdentityPort {
  requireRole(role: Role): CurrentUser;
}

export type SessionState = "planned" | "open" | "closed" | "finished";

/** Заняття так, як його бачить черга. */
export interface QueueSession {
  id: string;
  subjectId: string;
  groupId: string;
  teacherId: string;
  startsAt: string;
  room: string;
  queueLimit: number;
  state: SessionState;
  labIds: string[];
}

/** Заняття: читання й завершення (S4). */
export interface SessionsPort {
  getById(id: string): Promise<QueueSession | undefined>;
  getByIds(ids: string[]): Promise<QueueSession[]>;
  getByGroup(groupId: string): Promise<QueueSession[]>;
  markFinished(session: QueueSession): Promise<QueueSession>;
}

/** Довідники для історії S13 — пакетно (ADR-0004). */
export interface CatalogPort {
  subjectsByIds(ids: string[]): Promise<{ id: string; name: string }[]>;
  labsByIds(
    ids: string[],
  ): Promise<{ id: string; number: number; title: string }[]>;
}

/** Одна транзакція на команду (ADR-0022, ADR-0030). */
export type UnitOfWork = <T>(work: () => Promise<T>) => Promise<T>;

export interface Clock {
  now(): Date;
}

export interface IdGenerator {
  newId(): string;
}

export interface Logger {
  info(fields: object, msg: string): void;
}

/** Усі залежності сервісу черги (ADR-0049). */
export interface QueueDeps {
  repo: QueueRepo;
  identity: IdentityPort;
  sessions: SessionsPort;
  catalog: CatalogPort;
  unitOfWork: UnitOfWork;
  clock: Clock;
  ids: IdGenerator;
  log: Logger;
}
