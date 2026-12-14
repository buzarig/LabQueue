// Публічний контракт бібліотеки @labqueue/queue (ADR-0048): лише те, що
// експортовано тут, доступне застосунку через "exports" у package.json.
export * from "./errors.ts";
export * from "./model.ts";
export * as transitions from "./transitions.ts";
export type * from "./ports.ts";
export { createQueueService, type QueueService } from "./service.ts";
