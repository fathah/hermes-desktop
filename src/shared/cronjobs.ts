/** Execution and message delivery settle separately in the Agent ledger. */
export interface CronExecutionOutcome {
  status: "completed" | "failed" | "cancelled" | "missed";
  delivery_outcome?:
    | "queued"
    | "delivered"
    | "failed"
    | "not_configured"
    | "suppressed"
    | "suppressed_acked";
}

export interface CronJob {
  id: string;
  name: string;
  schedule: string;
  prompt: string;
  state: "active" | "paused" | "completed";
  enabled: boolean;
  next_run_at: string | null;
  last_run_at: string | null;
  last_status: string | null;
  last_error: string | null;
  last_delivery_error?: string;
  latest_execution?: CronExecutionOutcome & { id: string };
  repeat: { times: number | null; completed: number } | null;
  deliver: string[];
  skills: string[];
  script: string | null;
}

export interface CronRun {
  /** Opaque run id: a `cron_<job>_<ts>` session id, `cron_output:<job>:<stem>`, or `file:<name>` locally. */
  id: string;
  source: string;
  started_at: number | string | null;
  ended_at: number | string | null;
  title: string;
  preview: string;
  message_count: number;
  input_tokens: number | null;
  output_tokens: number | null;
  is_active: boolean;
  scheduler_owned?: boolean;
  cron_execution_id?: string;
  execution_outcome?: CronExecutionOutcome;
}

export interface CronRunsResult {
  success: boolean;
  runs: CronRun[];
  /** Local output documents have no execution ID and keep their own page. */
  outputFiles?: CronRun[];
  error?: string;
  /** The connection mode or server does not expose run history. */
  unsupported?: boolean;
}

export interface CronRunOutputResult {
  success: boolean;
  output: string;
  /** True when the text is only a preview of the real output. */
  partial?: boolean;
  /** True when the output was cut to fit MAX_RUN_OUTPUT_CHARS. */
  truncated?: boolean;
  error?: string;
  unsupported?: boolean;
}
