import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, X } from "lucide-react";
import { useI18n } from "../../components/useI18n";
import type { ReviewOutput } from "../../../../shared/review-target";
import { TaskEvidence } from "../Kanban/Kanban";
import { formatRunTime, RunBadge } from "../Schedules/CronRunHistory";
import type { RequestSummary, ReviewRow } from "./reviewModel";

type Evidence =
  | { kind: "run"; data: ReviewOutput }
  | {
      kind: "task";
      data: Awaited<ReturnType<typeof window.hermesAPI.getReviewTask>>;
    }
  | {
      kind: "request";
      data: NonNullable<Awaited<ReturnType<RequestSummary["inspect"]>>>;
    };

export function reason(row: ReviewRow): string {
  switch (row.kind) {
    case "request":
      return row.request.kind === "approval"
        ? "review.approval"
        : "review.clarify";
    case "receipt":
      return "review.confirmed";
    case "task":
      return row.task.status === "review"
        ? "review.taskReview"
        : "review.blocked";
    case "unavailable":
      if (row.source === "both") return "review.connectionUnavailable";
      return row.source === "runs"
        ? "review.historyUnavailable"
        : "review.boardUnavailable";
    case "run": {
      const { status, delivery } = row.run;
      if (status === "completed") {
        if (delivery === "failed") return "review.deliveryFailed";
        if (delivery === "queued") return "review.deliveryPending";
      }
      return {
        completed: "runCompleted",
        cancelled: "runCancelled",
        failed: "runFailed",
        missed: "runMissed",
      }[status];
    }
  }
}

async function inspect(row: ReviewRow): Promise<Evidence | null> {
  if (row.stale) return null;
  if (row.kind === "request") {
    const data = await row.request.inspect();
    return data ? { kind: "request", data } : null;
  }
  if (!row.target) return null;
  if (row.kind === "task") {
    const data = await window.hermesAPI.getReviewTask(
      row.target,
      row.board,
      row.task.id,
    );
    if (data.task.id !== row.task.id) return null;
    return { kind: "task", data };
  }
  if (row.kind === "run") {
    const { jobId, runId, executionId } = row.run;
    const data = await window.hermesAPI.getReviewOutput(
      row.target,
      jobId,
      runId,
      executionId,
    );
    if (
      data.run &&
      (data.run.jobId !== jobId ||
        data.run.runId !== runId ||
        data.run.executionId !== executionId)
    )
      return null;
    return { kind: "run", data };
  }
  return null;
}

function RunEvidence({
  row,
  data,
}: {
  row: Extract<ReviewRow, { kind: "run" }>;
  data: ReviewOutput;
}): React.JSX.Element {
  const { t } = useI18n();
  const run = data.run ?? row.run;
  const delivery = run.delivery;
  return (
    <>
      <div className="review-badges">
        <RunBadge
          label={
            (
              {
                completed: "runCompleted",
                failed: "runFailed",
                cancelled: "runCancelled",
                missed: "runMissed",
              } as const
            )[run.status]
          }
        />
        {delivery === "failed" ? (
          <span className="review-warning">
            {t("schedules.review.failedDelivery")}
          </span>
        ) : delivery === "delivered" ? (
          <RunBadge label="deliveryConfirmed" />
        ) : delivery === "queued" ? (
          <RunBadge label="deliveryQueued" />
        ) : delivery === "suppressed" || delivery === "suppressed_acked" ? (
          <RunBadge label="deliverySuppressed" />
        ) : (
          <span>
            {t(
              delivery === "not_configured"
                ? "schedules.review.notConfigured"
                : "schedules.review.unknownDelivery",
            )}
          </span>
        )}
      </div>
      <dl>
        <dt>{t("schedules.review.execution")}</dt>
        <dd>{run.executionId}</dd>
        {data.destinations.length > 0 && (
          <>
            <dt>{t("schedules.review.destinations")}</dt>
            <dd>{data.destinations.join(", ")}</dd>
          </>
        )}
        {data.latest && data.latest.id !== run.executionId && (
          <>
            <dt>{t("schedules.review.latest")}</dt>
            <dd>
              {data.latest.id} ·{" "}
              {t(
                "schedules." +
                  {
                    completed: "runCompleted",
                    failed: "runFailed",
                    cancelled: "runCancelled",
                    missed: "runMissed",
                  }[data.latest.status],
              )}
            </dd>
          </>
        )}
      </dl>
      {data.executionError && (
        <p className="review-warning">{data.executionError}</p>
      )}
      {data.deliveryError && (
        <p className="review-warning">{data.deliveryError}</p>
      )}
      {delivery === "failed" && <p>{t("schedules.review.noReplay")}</p>}
      <h3>{t("schedules.historyRunOutput")}</h3>
      {data.partial && <p>{t("schedules.historyOutputPartial")}</p>}
      {data.truncated && <p>{t("schedules.historyOutputTruncated")}</p>}
      <pre dir="auto">{data.output || t("schedules.review.emptyOutput")}</pre>
    </>
  );
}

export function ReviewEvidence({
  row,
  title,
  machine,
  openChat,
  refresh,
  close,
  checkedAt,
  busy,
  connectable,
}: {
  row: ReviewRow;
  title: string;
  machine: string;
  openChat: (request: RequestSummary) => boolean;
  refresh: (connect: boolean) => void;
  close: () => void;
  checkedAt: number;
  busy: boolean;
  connectable: boolean;
}): React.JSX.Element {
  const { t } = useI18n();
  const [evidence, setEvidence] = useState<Evidence | null>();
  const [opening, setOpening] = useState(false);
  const alive = useRef(false);
  const current = useRef(row);
  current.current = row;
  // Revalidate the selected identity after a refresh, including an item whose
  // delivery settled while the panel was open. Never substitute the latest run.
  const request = row.kind === "request" ? row.request : undefined;
  const skip = row.stale || row.kind === "receipt";
  const refreshVersion = checkedAt;
  useEffect(() => {
    alive.current = true;
    let cancelled = false;
    setOpening(false);
    if (request) setEvidence(undefined);
    if (!skip)
      void inspect(current.current).then(
        (value) => {
          if (!cancelled) setEvidence(value);
        },
        () => {
          if (!cancelled) setEvidence(null);
        },
      );
    return () => {
      alive.current = false;
      cancelled = true;
    };
  }, [skip, request, refreshVersion]);

  async function open(): Promise<void> {
    if (!request || opening) return;
    setOpening(true);
    const valid = await request.inspect().catch(() => null);
    if (
      !alive.current ||
      current.current.kind !== "request" ||
      current.current.request !== request
    )
      return;
    if (!valid || !openChat(request)) setEvidence(null);
    setOpening(false);
  }
  return (
    <article
      className="review-evidence"
      aria-label={t("schedules.review.details")}
      tabIndex={-1}
    >
      <div className="review-heading">
        <span>
          {machine} · {row.owner.profile}
        </span>
        <button
          className="btn-ghost"
          aria-label={t("schedules.historyClose")}
          onClick={close}
        >
          <X size={16} />
        </button>
      </div>
      <h2 dir="auto">{title}</h2>
      <p className="review-time">{formatRunTime(row.time)}</p>
      {row.stale && (
        <p className="review-warning">
          {t("schedules.review.checked", { time: formatRunTime(checkedAt) })}
        </p>
      )}
      {row.kind === "receipt" && (
        <>
          <p>{t("schedules.review.recorded")}</p>
          <dl>
            <dt>{t("schedules.review.session")}</dt>
            <dd>{row.receipt.sessionId}</dd>
            <dt>{t("schedules.review.request")}</dt>
            <dd>{row.receipt.requestId}</dd>
          </dl>
        </>
      )}
      {row.stale ? (
        <p role="status">{t("schedules.review.staleHint")}</p>
      ) : !skip && evidence === undefined ? (
        <p role="status">{t("schedules.review.loading")}</p>
      ) : !skip && evidence === null ? (
        <p role="status">{t("schedules.review.changed")}</p>
      ) : null}
      {!skip && evidence?.kind === "run" && row.kind === "run" && (
        <RunEvidence data={evidence.data} row={row} />
      )}
      {!skip && evidence?.kind === "task" && row.kind === "task" && (
        <>
          <h3>{row.board}</h3>
          <TaskEvidence detail={evidence.data} />
          {evidence.data.runs.length > 0 && (
            <>
              <h3>{t("schedules.history")}</h3>
              {evidence.data.runs
                .slice()
                .sort((a, b) => b.id - a.id)
                .slice(0, 5)
                .map((run) => (
                  <section className="review-attempt" key={run.id}>
                    <strong>
                      #{run.id} · {run.outcome || run.status || "—"}
                    </strong>{" "}
                    · {formatRunTime(run.ended_at ?? run.started_at)}
                    {(run.summary || run.error) && (
                      <pre>{run.error || run.summary}</pre>
                    )}
                  </section>
                ))}
            </>
          )}
        </>
      )}
      {!skip && evidence?.kind === "request" && request && (
        <>
          <p>{evidence.data.text}</p>
          {evidence.data.command && <pre>{evidence.data.command}</pre>}
          <dl>
            {request.sessionId && (
              <>
                <dt>{t("schedules.review.session")}</dt>
                <dd>{request.sessionId}</dd>
              </>
            )}
            {evidence.data.folder && (
              <>
                <dt>{t("schedules.review.folder")}</dt>
                <dd>{evidence.data.folder}</dd>
              </>
            )}
          </dl>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void open()}
            disabled={opening}
          >
            {t("schedules.review.openChat")} <ArrowUpRight size={14} />
          </button>
        </>
      )}
      {(row.stale || evidence === null) && (
        <div className="review-badges">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy}
            onClick={() => refresh(false)}
          >
            {t("schedules.refresh")}
          </button>
          {connectable && row.stale && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => refresh(true)}
            >
              {t("schedules.review.reconnect")}
            </button>
          )}
        </div>
      )}
    </article>
  );
}
