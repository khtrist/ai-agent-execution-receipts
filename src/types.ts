export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type Outcome = "succeeded" | "denied" | "conflict" | "duplicate" | "unavailable" | "failed";
export type Boundary = "company" | "actor" | "active_task" | "grant" | "governed_action" | "lock" | "revision";
export const REFERENCE_KINDS = ["task","document_revision","interaction","approval","decision","artifact","work_product","wake","monitor","audit","operation"] as const;
export type Reference = { kind: typeof REFERENCE_KINDS[number]; id: string };
export interface Correlation { runId: string; normalizedSessionId: string; turnId: string; itemId: string; requestId?: string }
export interface ReceiptInput {
  operationId: string; callId: string; correlation: Correlation; idempotencyKey?: string | null;
  content: unknown; references?: readonly Reference[]; redacted?: boolean;
}
export interface ResultInput extends ReceiptInput {
  outcome: Outcome; code: string; retryable: boolean; authorizationBoundary: Boundary;
  auditReceiptId?: string; currentRevision?: number | string; duplicateOfReceiptId?: string;
}
export interface ReceiptBase {
  schema: "sogent.prp.semantic_tool.v1"; schemaVersion: 1;
  operationId: string; callId: string; correlation: Correlation; idempotencyKey: string | null;
  content: { digest: string; redactionDisposition: "redacted" | "digest_only"; references: Reference[] };
}
export type InputReceipt = ReceiptBase & { phase: "input" };
export type TerminalReceipt = ReceiptBase & { phase: "result" | "reconciled"; outcome: Outcome; code: string; retryable: boolean;
  authorizationBoundary: Boundary; operationReceiptId: string; auditReceiptId?: string; currentRevision?: number | string; duplicateOfReceiptId?: string };
export type Receipt = InputReceipt | TerminalReceipt;
