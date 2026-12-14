import { receiptId, type DecisionReceipt } from "./reviewReceipts";
import type {
  ReviewPage,
  ReviewRun,
  ReviewTarget,
  ReviewTask,
} from "../../../../shared/review-target";
import type { SessionLocation } from "../../../../shared/session-location";

export type Owner = Pick<SessionLocation, "connectionId" | "profile">;
export interface Watch extends Owner {
  board?: string;
}
export type Machine = Pick<
  Awaited<ReturnType<typeof window.hermesAPI.getConnectionConfig>>,
  "connectionId" | "name" | "mode"
>;
export interface RequestSummary extends Owner {
  runId: string;
  sessionId: string | null;
  messageId: string;
  requestId: string;
  kind: "approval" | "clarify";
  observedAt: number;
  inspect: () => Promise<{
    text: string;
    command?: string;
    folder?: string | null;
  } | null>;
}
export type ReportRequests = (
  runId: string,
  requests: RequestSummary[],
) => void;
export const MAX_WATCHES = 6;
const STORAGE_KEY = "hermes.review.sources.v1";

export function ownerKey(owner: Owner): string {
  return JSON.stringify([owner.connectionId, owner.profile]);
}

export function loadWatches(): Watch[] {
  try {
    const records: unknown = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? "[]",
    );
    if (!Array.isArray(records)) return [];
    const unique = new Map<string, Watch>();
    for (const record of records.slice(0, MAX_WATCHES)) {
      const { connectionId, profile, board } = record ?? {};
      if (
        typeof connectionId !== "string" ||
        !connectionId ||
        typeof profile !== "string" ||
        !profile.trim() ||
        (board !== undefined && (typeof board !== "string" || !board.trim()))
      )
        continue;
      unique.set(ownerKey(record), { connectionId, profile, board });
    }
    return Array.from(unique.values());
  } catch {
    return [];
  }
}

export function saveWatches(watches: Watch[]): boolean {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(
        watches.map(({ connectionId, profile, board }) => ({
          connectionId,
          profile,
          board,
        })),
      ),
    );
    return true;
  } catch {
    return false;
  }
}

interface Reading<T> extends ReviewPage<T> {
  at: number;
  stale: boolean;
}
export interface Source {
  watch: Watch;
  target?: ReviewTarget;
  runs?: Reading<ReviewRun>;
  tasks?: Reading<ReviewTask>;
  checkedAt: number;
  busy: boolean;
}

export function sameTarget(a?: ReviewTarget, b?: ReviewTarget): boolean {
  return !!a && !!b && a.revision === b.revision && ownerKey(a) === ownerKey(b);
}

function reading<T>(
  result: PromiseSettledResult<ReviewPage<T>>,
  previous: Reading<T> | undefined,
  now: number,
): Reading<T> {
  if (result.status === "fulfilled")
    return { ...result.value, at: now, stale: false };
  return {
    items: previous?.items ?? [],
    at: previous?.at ?? now,
    stale: true,
    partial: true,
  };
}

// Endpoint edits revoke both results and cached summaries. Failed reads may
// preserve only summaries bound to the very same main-issued owner revision.
export async function refreshSource(
  watch: Watch,
  previous?: Source,
): Promise<Source> {
  const { connectionId, profile, board } = watch;
  const api = window.hermesAPI;
  const target = await api.getReviewTarget(connectionId, profile);
  if (!target?.revision || ownerKey(target) !== ownerKey(watch))
    throw new Error("Invalid review owner");
  const [runs, tasks] = await Promise.allSettled([
    api.listReviewRuns(target),
    board
      ? api.listReviewTasks(target, board)
      : Promise.resolve({ items: [], partial: false }),
  ]);
  const current = await api.getReviewTarget(connectionId, profile);
  if (!sameTarget(target, current)) throw new Error("Changed review owner");
  const retained = sameTarget(previous?.target, target) ? previous : undefined;
  const now = Date.now();
  return {
    watch,
    target,
    checkedAt: now,
    busy: false,
    runs: reading(runs, retained?.runs, now),
    tasks: board
      ? reading(
          tasks,
          retained?.watch.board === board ? retained.tasks : undefined,
          now,
        )
      : undefined,
  };
}

type Work =
  | { kind: "receipt"; receipt: DecisionReceipt }
  | { kind: "request"; request: RequestSummary }
  | { kind: "run"; run: ReviewRun }
  | { kind: "task"; board: string; task: ReviewTask }
  | { kind: "unavailable"; source: "runs" | "tasks" | "both" };
export type ReviewRow = Work & {
  key: string;
  owner: Watch;
  target?: ReviewTarget;
  stale: boolean;
  time: number;
  lastCheck?: number;
  priority: number;
  completed: boolean;
};
export function epoch(value: string | number | null): number {
  if (value === null) return 0;
  if (typeof value === "number") return value < 1e12 ? value * 1000 : value;
  return Date.parse(value) || 0;
}

export function rowsForReview(
  sources: Source[],
  requests: RequestSummary[],
  receipts: DecisionReceipt[] = [],
): ReviewRow[] {
  const rows: ReviewRow[] = [];
  for (const source of sources) {
    const { watch: owner, target, runs, tasks } = source;
    const id = ownerKey(owner);
    const key = (...parts: string[]): string => JSON.stringify([id, ...parts]);
    for (const receipt of receipts) {
      if (ownerKey(receipt) !== id) continue;
      rows.push({
        owner,
        kind: "receipt",
        receipt,
        key: key("receipt", receiptId(receipt)),
        stale: false,
        time: receipt.at,
        priority: 3,
        completed: true,
      });
    }
    for (const request of requests) {
      if (ownerKey(request) !== id) continue;
      rows.push({
        owner,
        kind: "request",
        request,
        key: key(
          "request",
          request.runId,
          request.sessionId ?? "",
          request.messageId,
          request.requestId,
        ),
        stale: false,
        time: request.observedAt,
        priority: 0,
        completed: false,
      });
    }
    const start = rows.length;
    for (const run of runs?.items ?? []) {
      const completed =
        run.status === "completed" &&
        run.delivery !== "failed" &&
        run.delivery !== "queued";
      rows.push({
        owner,
        target,
        kind: "run",
        run,
        key: key(
          "run",
          target!.revision,
          run.jobId,
          run.runId,
          run.executionId,
        ),
        stale: !!runs?.stale,
        lastCheck: source.checkedAt,
        time: epoch(run.endedAt) || epoch(run.startedAt) || runs!.at,
        priority: completed
          ? 3
          : run.delivery === "queued" && run.status === "completed"
            ? 2
            : 1,
        completed,
      });
    }
    for (const task of tasks?.items ?? []) {
      rows.push({
        owner,
        target,
        kind: "task",
        board: owner.board!,
        task,
        key: key("task", target!.revision, owner.board!, task.id),
        stale: !!tasks?.stale,
        lastCheck: source.checkedAt,
        time: epoch(task.updatedAt) || tasks!.at,
        priority: task.status === "review" ? 0 : 1,
        completed: false,
      });
    }
    // An offline owner needs a way to reconnect even without a cached
    // incident. A stale incident already offers that exact action.
    const historyDown = runs?.stale ?? !source.busy;
    const boardDown = !!owner.board && (tasks?.stale ?? !source.busy);
    if (
      (historyDown || boardDown) &&
      !rows.slice(start).some((r) => r.stale && !r.completed)
    ) {
      rows.push({
        owner,
        target,
        kind: "unavailable",
        source:
          historyDown && boardDown ? "both" : historyDown ? "runs" : "tasks",
        key: key("unavailable"),
        stale: true,
        time: source.checkedAt,
        lastCheck: source.checkedAt,
        priority: 2,
        completed: false,
      });
    }
  }
  return rows.sort(
    (a, b) =>
      a.priority - b.priority || b.time - a.time || a.key.localeCompare(b.key),
  );
}
