import type { CronExecutionOutcome } from "./cronjobs";
import type { SessionLocation } from "./session-location";

/** Persist only the chosen connection/profile. Reacquire this opaque revision after a restart. */
export interface ReviewTarget extends Pick<
  SessionLocation,
  "connectionId" | "profile"
> {
  revision: string;
}

export interface ReviewPage<T> {
  items: T[];
  /** An incomplete page cannot establish that all work has been handled. */
  partial: boolean;
}

export interface ReviewRun {
  jobId: string;
  jobName: string;
  runId: string;
  executionId: string;
  /** Agent timestamps are epoch seconds or ISO strings. */
  startedAt: number | string | null;
  endedAt: number | string | null;
  status: CronExecutionOutcome["status"];
  delivery?: CronExecutionOutcome["delivery_outcome"];
}

export interface ReviewOutput {
  output: string;
  partial: boolean;
  truncated: boolean;
  /** Current job settings, not proof that these received the selected run. */
  destinations: string[];
  deliveryError?: string;
  executionError?: string;
  /** Freshly revalidated outcome for this exact execution. */
  run?: ReviewRun;
  /** Current terminal attempt if the Agent identifies a newer execution. */
  latest?: CronExecutionOutcome & { id: string };
}

export interface ReviewBoard {
  slug: string;
  name: string;
}

export interface ReviewTask {
  id: string;
  title: string;
  status: "blocked" | "review";
  /** Agent epoch seconds, or null when no update time was supplied. */
  updatedAt: number | null;
}
