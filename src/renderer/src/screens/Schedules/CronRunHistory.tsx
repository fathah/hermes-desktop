import { useEffect, useState } from "react";
import { useProfileEditorTarget } from "../../hooks/useProfileEditorTarget";
import type { ProfileEditorTarget } from "../../../../shared/profile-editor-target";
import type {
  CronJob,
  CronRun,
  CronRunsResult,
} from "../../../../shared/cronjobs";
import { useI18n } from "../../components/useI18n";

/** Server times are epoch seconds (or ISO strings); render either. */
export function formatRunTime(value: number | string | null): string {
  if (value === null || value === "") return "--";
  const date =
    typeof value === "number"
      ? new Date(value < 1e12 ? value * 1000 : value)
      : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function tokenSummary(run: CronRun): string {
  if (run.input_tokens === null && run.output_tokens === null) return "";
  return `↑${run.input_tokens ?? 0} ↓${run.output_tokens ?? 0}`;
}

type LatestExecution = CronJob["latest_execution"];

// @lat: [[scheduled-jobs#Run history#Execution and delivery]]
function runLabel(
  run: CronRun,
  latest?: LatestExecution,
): keyof typeof outcomeTone | null {
  if (run.source === "cron" && run.ended_at === null && run.scheduler_owned)
    return "runRunning";
  const same =
    latest && run.cron_execution_id === latest.id ? latest : undefined;
  const outcome = run.execution_outcome ?? same;
  if (!outcome)
    return run.scheduler_owned === undefined && run.is_active
      ? "runRunning"
      : null;
  switch (outcome.status) {
    case "failed":
      return "runFailed";
    case "cancelled":
      return "runCancelled";
    case "missed":
      return "runMissed";
    case "completed": {
      // The job summary and the history page refresh independently. A queued
      // snapshot must not override a settled result for this exact execution.
      let delivery = outcome.delivery_outcome;
      if ((!delivery || delivery === "queued") && same?.status === "completed")
        delivery = same.delivery_outcome ?? delivery;
      switch (delivery) {
        case "failed":
          return "deliveryFailed";
        case "queued":
          return "deliveryQueued";
        case "delivered":
          return "deliveryConfirmed";
        case "suppressed":
        case "suppressed_acked":
          return "deliverySuppressed";
        default:
          return "runCompleted";
      }
    }
  }
}

const outcomeTone = {
  runRunning: "pending",
  runMissed: "warning",
  runFailed: "error",
  runCancelled: "neutral",
  runCompleted: "success",
  deliveryQueued: "pending",
  deliveryFailed: "warning",
  deliveryConfirmed: "success",
  deliverySuppressed: "neutral",
};

export function RunBadge({
  label,
}: {
  label: keyof typeof outcomeTone | null;
}): React.JSX.Element | null {
  const { t } = useI18n();
  if (!label) return null;
  return (
    <span
      className={`schedules-badge schedules-outcome schedules-outcome-${outcomeTone[label]}`}
    >
      {t(`schedules.${label}`)}
    </span>
  );
}

/**
 * Run history of one cron job: the list of past runs and, on click, the output
 * of a run. Mounted only while a card is expanded, so nothing is requested for
 * collapsed jobs.
 */
export function CronRunHistory({
  jobId,
  latestExecution,
  profile,
  connectionId,
  refreshKey = 0,
}: {
  jobId: string;
  latestExecution?: LatestExecution;
  profile?: string;
  connectionId?: string;
  refreshKey?: number;
}): React.JSX.Element {
  const { t } = useI18n();
  const { target, error, isCurrent } = useProfileEditorTarget(
    profile || "default",
    connectionId,
  );
  if (error) return <div className="schedules-card-error">{error}</div>;
  if (!target)
    return (
      <div className="schedules-history">{t("schedules.historyLoading")}</div>
    );
  return (
    <CronRunHistoryContent
      key={JSON.stringify([jobId, target.scopeToken])}
      jobId={jobId}
      latestExecution={latestExecution}
      target={target}
      isCurrent={isCurrent}
      refreshKey={refreshKey}
    />
  );
}

function CronRunHistoryContent({
  jobId,
  latestExecution,
  target,
  isCurrent,
  refreshKey,
}: {
  jobId: string;
  latestExecution?: LatestExecution;
  target: ProfileEditorTarget;
  isCurrent: (target: ProfileEditorTarget) => boolean;
  refreshKey: number;
}): React.JSX.Element {
  const { t } = useI18n();
  const [history, setHistory] = useState<CronRunsResult | null>(null);
  const [listError, setListError] = useState("");
  const [unsupported, setUnsupported] = useState(false);
  const [openRun, setOpenRun] = useState<string | null>(null);
  const [output, setOutput] = useState<Awaited<
    ReturnType<typeof window.hermesAPI.getCronRunOutput>
  > | null>(null);
  const [outputLoading, setOutputLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setListError("");
    setUnsupported(false);
    void window.hermesAPI
      .listCronRuns(jobId, 20, target.profile, target)
      .then((res) => {
        if (cancelled || !isCurrent(target)) return;
        if (res.success) {
          setHistory(res);
          setOpenRun((previous) => {
            const matches = (run: CronRun): boolean => run.id === previous;
            return res.runs.some(matches) || res.outputFiles?.some(matches)
              ? previous
              : null;
          });
        } else {
          setUnsupported(Boolean(res.unsupported));
          setListError(res.error || "");
          setHistory(res);
          setOpenRun(null);
        }
      })
      .catch((err: unknown) => {
        if (cancelled || !isCurrent(target)) return;
        setListError(err instanceof Error ? err.message : String(err));
        setHistory({ success: false, runs: [] });
        setOpenRun(null);
      });
    return () => {
      cancelled = true;
    };
  }, [jobId, target, isCurrent, refreshKey]);

  useEffect(() => {
    let cancelled = false;
    setOutput(null);
    setOutputLoading(Boolean(openRun));
    if (!openRun || !isCurrent(target)) return;
    void window.hermesAPI
      .getCronRunOutput(jobId, openRun, target.profile, target)
      .then((result) => {
        if (!cancelled && isCurrent(target)) setOutput(result);
      })
      .catch((err: unknown) => {
        if (!cancelled && isCurrent(target))
          setOutput({
            success: false,
            output: "",
            error: err instanceof Error ? err.message : String(err),
          });
      })
      .finally(() => {
        if (!cancelled && isCurrent(target)) setOutputLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [jobId, target, isCurrent, openRun, refreshKey]);

  if (history === null) {
    return (
      <div className="schedules-history">{t("schedules.historyLoading")}</div>
    );
  }
  if (unsupported) {
    return (
      <div className="schedules-history">
        {t("schedules.historyUnsupported")}
        {listError ? ` (${listError})` : ""}
      </div>
    );
  }
  if (listError) {
    return <div className="schedules-card-error">{listError}</div>;
  }
  if (history.runs.length === 0) {
    return (
      <div className="schedules-history">{t("schedules.historyEmpty")}</div>
    );
  }

  const renderRun = (run: CronRun): React.JSX.Element => (
    <div key={run.id} className="schedules-history-run">
      <button
        type="button"
        className="schedules-history-row"
        aria-expanded={openRun === run.id}
        onClick={() => {
          if (isCurrent(target))
            setOpenRun((previous) => (previous === run.id ? null : run.id));
        }}
      >
        <span>{formatRunTime(run.started_at)}</span>
        <RunBadge label={runLabel(run, latestExecution)} />
        <span className="schedules-history-preview">
          {run.preview || run.title}
        </span>
        <span>{tokenSummary(run)}</span>
      </button>
      {openRun === run.id && (
        <div className="schedules-history-output">
          {outputLoading && t("schedules.historyLoading")}
          {output && !output.success && (
            <div className="schedules-card-error">{output.error}</div>
          )}
          {output?.success && (
            <>
              {output.partial && (
                <div className="schedules-field-hint">
                  {t("schedules.historyOutputPartial")}
                </div>
              )}
              <pre>{output.output}</pre>
              {output.truncated && (
                <div className="schedules-field-hint">
                  {t("schedules.historyOutputTruncated")}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
  return (
    <div className="schedules-history">
      {history.runs.map(renderRun)}
      {!!history.outputFiles?.length && (
        <details className="schedules-output-files">
          <summary>{t("schedules.historyOutputFiles")}</summary>
          {history.outputFiles.map(renderRun)}
        </details>
      )}
    </div>
  );
}
