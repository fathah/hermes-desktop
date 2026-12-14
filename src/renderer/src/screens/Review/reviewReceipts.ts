import type { SessionLocation } from "../../../../shared/session-location";

export interface DecisionReceipt extends SessionLocation {
  kind: "approval" | "clarify";
  requestId: string;
  at: number;
}

const KEY = "hermes.review.receipts.v1";
const LIMIT = 80;
const MAX_AGE = 30 * 86400000;

export function receiptId({
  connectionId,
  profile,
  sessionId,
  kind,
  requestId,
}: DecisionReceipt): string {
  return JSON.stringify([connectionId, profile, sessionId, kind, requestId]);
}

export function readReceipts(): DecisionReceipt[] {
  try {
    const values: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    if (!Array.isArray(values)) return [];
    return values
      .slice(0, LIMIT)
      .filter(
        (r) =>
          r &&
          (r.kind === "approval" || r.kind === "clarify") &&
          [r.connectionId, r.profile, r.sessionId, r.requestId].every(
            (v) => typeof v === "string" && v.length > 0 && v.length <= 512,
          ) &&
          Number.isFinite(r.at) &&
          Date.now() - r.at < MAX_AGE,
      );
  } catch {
    return [];
  }
}

// Called only for an explicit shared-gateway receipt. Neither the accepted
// choice nor a question, answer, command or working directory is recorded.
export function recordReceipt({
  connectionId,
  profile,
  sessionId,
  kind,
  requestId,
}: Omit<DecisionReceipt, "at">): void {
  const receipt = {
    connectionId,
    profile,
    sessionId,
    kind,
    requestId,
    at: Date.now(),
  };
  try {
    const remaining = readReceipts().filter(
      (r) => receiptId(r) !== receiptId(receipt),
    );
    localStorage.setItem(
      KEY,
      JSON.stringify([receipt, ...remaining].slice(0, LIMIT)),
    );
    window.dispatchEvent(new Event("hermes:review-receipt"));
  } catch {
    /* A local storage failure must never cause a prompt to be sent twice. */
  }
}
