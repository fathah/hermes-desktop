import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  CircleCheck,
  CircleHelp,
  CirclePause,
  ClipboardList,
  FileText,
  Inbox,
  RefreshCw,
  ShieldQuestion,
  SlidersHorizontal,
  WifiOff,
} from "lucide-react";
import { useI18n } from "../../components/useI18n";
import { formatRunTime } from "../Schedules/CronRunHistory";
import { ReviewEvidence, reason } from "./ReviewEvidence";
import { ReviewSources } from "./ReviewSources";
import {
  loadWatches,
  MAX_WATCHES,
  ownerKey,
  rowsForReview,
  saveWatches,
  type Machine,
  type Owner,
  type RequestSummary,
  type ReviewRow,
  type Watch,
} from "./reviewModel";
import { readReceipts } from "./reviewReceipts";
import { useReviewSources } from "./useReviewSources";
import "./review.css";

interface Props extends Owner {
  multiple: boolean;
  requests: RequestSummary[];
  chatOwners: Owner[];
  initialRequest?: RequestSummary;
  openChat: (request: RequestSummary) => boolean;
  inboxAvailable: boolean;
  back: () => void;
}

function RowIcon({ row }: { row: ReviewRow }): React.JSX.Element {
  const Icon = row.stale
    ? WifiOff
    : row.kind === "request"
      ? row.request.kind === "approval"
        ? ShieldQuestion
        : CircleHelp
      : row.kind === "task"
        ? row.task.status === "blocked"
          ? CirclePause
          : ClipboardList
        : row.completed
          ? CircleCheck
          : FileText;
  return (
    <span
      className="review-icon"
      data-tone={
        row.stale
          ? "stale"
          : row.completed
            ? "done"
            : row.priority === 0
              ? "decision"
              : "issue"
      }
    >
      <Icon size={17} />
    </span>
  );
}

export default function ReviewWorkspace({
  connectionId,
  profile,
  multiple,
  requests,
  chatOwners,
  initialRequest,
  openChat,
  inboxAvailable,
  back,
}: Props): React.JSX.Element {
  const { t } = useI18n();
  const [saved, setSaved] = useState(loadWatches);
  const [saveError, setSaveError] = useState(false);
  const [machines, setMachines] = useState<Machine[]>([]);
  const [editing, setEditing] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [receipts, setReceipts] = useState(readReceipts);
  const focusReturn = useRef<HTMLButtonElement | null>(null);
  const details = useRef<HTMLDivElement | null>(null);
  const watches = useMemo(() => {
    const active = { connectionId, profile };
    const here = saved.find((w) => ownerKey(w) === ownerKey(active)) ?? active;
    const others = multiple
      ? saved.filter((w) => ownerKey(w) !== ownerKey(active))
      : [];
    return [here, ...others].slice(0, MAX_WATCHES);
  }, [connectionId, profile, multiple, saved]);
  const { sources, refresh } = useReviewSources(watches);
  const rows = rowsForReview(sources, requests, receipts);
  const [selection, setSelection] = useState<string | undefined>(
    () =>
      initialRequest &&
      rows.find(
        (row) => row.kind === "request" && row.request === initialRequest,
      )?.key,
  );
  const shown = rows.filter((row) => row.completed === completed);
  const selected = shown.find((row) => row.key === selection);
  const source = selected
    ? sources.find((s) => ownerKey(s.watch) === ownerKey(selected.owner))
    : undefined;
  const name = (owner: Owner): string =>
    machines.find((m) => m.connectionId === owner.connectionId)?.name ||
    owner.connectionId;
  const title = (row: ReviewRow): string =>
    row.kind === "run"
      ? row.run.jobName || row.run.jobId
      : row.kind === "task"
        ? row.task.title || row.task.id
        : row.kind === "request"
          ? t("schedules.review." + row.request.kind)
          : row.kind === "receipt"
            ? t(
                row.receipt.kind === "approval"
                  ? "schedules.review.approvalReceipt"
                  : "schedules.review.clarifyReceipt",
              )
            : t("schedules." + reason(row));
  const total = new Set(watches.map((w) => w.connectionId));
  const online = new Set(
    sources
      .filter((s) => (s.runs && !s.runs.stale) || (s.tasks && !s.tasks.stale))
      .map((s) => s.watch.connectionId),
  );
  const chats = chatOwners.filter((chat) =>
    watches.some((w) => ownerKey(w) === ownerKey(chat)),
  ).length;
  const busy = sources.some((s) => s.busy);
  const partial = sources.some(
    (s) => s.runs?.partial || s.tasks?.partial || (!s.runs && !s.busy),
  );
  useEffect(() => {
    let current = true;
    void window.hermesAPI
      .getConnectionRegistry()
      .then((registry) => {
        if (current)
          setMachines(
            registry.connections.map(({ connectionId, name, mode }) => ({
              connectionId,
              name,
              mode,
            })),
          );
      })
      .catch(() => {});
    const update = (): void => setReceipts(readReceipts());
    window.addEventListener("hermes:review-receipt", update);
    return () => {
      current = false;
      window.removeEventListener("hermes:review-receipt", update);
    };
  }, []);
  function update(watch: Watch, remove = false): void {
    const next = saved.filter((w) => ownerKey(w) !== ownerKey(watch));
    if (!remove) next.unshift(watch);
    const limited = next.slice(0, MAX_WATCHES);
    setSaveError(!saveWatches(limited));
    setSaved(limited);
    setSelection(undefined);
  }
  function close(): void {
    setSelection(undefined);
    requestAnimationFrame(() => focusReturn.current?.focus());
  }
  const waiting = rows.filter((r) => !r.completed).length;
  const mode = machines.find(
    (m) => m.connectionId === selected?.owner.connectionId,
  )?.mode;
  return (
    <section
      className="review-workspace"
      aria-label={t("schedules.review.title")}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          if (editing) setEditing(false);
          else if (selection) close();
          else back();
        }
      }}
    >
      <div className="review-heading">
        <button className="btn-ghost review-back" onClick={back}>
          <ArrowLeft size={15} />
          {t(inboxAvailable ? "navigation.inbox" : "schedules.title")}
        </button>
        <div className="review-badges">
          <button
            className="btn btn-secondary btn-sm"
            onClick={() => setEditing(!editing)}
            aria-expanded={editing}
          >
            <SlidersHorizontal size={14} />
            {t("schedules.review.sources")}
          </button>
          <button
            className="btn-ghost"
            disabled={busy}
            onClick={() => refresh()}
            aria-label={t("schedules.refresh")}
            title={t("schedules.refresh")}
          >
            <RefreshCw
              size={15}
              className={busy ? "animate-spin" : undefined}
            />
          </button>
        </div>
      </div>
      {editing && (
        <ReviewSources
          sources={sources}
          machines={machines}
          multiple={multiple}
          update={update}
          refresh={refresh}
        />
      )}
      {saveError && <p role="alert">{t("schedules.review.saveError")}</p>}
      <div className="review-tabs">
        {[false, true].map((done) => (
          <button
            key={String(done)}
            aria-pressed={done === completed}
            onClick={() => {
              setCompleted(done);
              setSelection(undefined);
            }}
          >
            {t(done ? "schedules.completed" : "schedules.review.title")}{" "}
            <span>{done ? rows.length - waiting : waiting}</span>
          </button>
        ))}
      </div>
      <div className="review-coverage" role="status">
        <span>
          {t("schedules.review.coverage", {
            online: online.size,
            total: total.size,
            chats,
          })}
        </span>
        {partial && (
          <span className="review-warning">
            {t("schedules.review.partial")}
          </span>
        )}
        {busy && <span>{t("schedules.review.loading")}</span>}
      </div>
      <div className="review-columns" data-selected={!!(selected || selection)}>
        <div className="review-list">
          {shown.length === 0 && !busy && (
            <div className="review-empty">
              <Inbox size={25} />
              <p>
                {t(
                  completed
                    ? "schedules.review.noResults"
                    : "schedules.review.empty",
                )}
              </p>
              <small>{t("schedules.review.limits")}</small>
            </div>
          )}
          {shown.map((row) => (
            <button
              key={row.key}
              className="review-row"
              aria-pressed={selection === row.key}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  const next =
                    e.key === "ArrowDown"
                      ? e.currentTarget.nextElementSibling
                      : e.currentTarget.previousElementSibling;
                  if (next instanceof HTMLButtonElement) next.focus();
                }
              }}
              onClick={(e) => {
                focusReturn.current = e.currentTarget;
                setSelection(row.key);
                requestAnimationFrame(() => {
                  if (details.current) details.current.scrollTop = 0;
                  details.current
                    ?.querySelector("article")
                    ?.focus({ preventScroll: true });
                });
              }}
            >
              <RowIcon row={row} />
              <span className="review-summary">
                <span className="review-owner">
                  {name(row.owner)} · {row.owner.profile}
                </span>
                <strong dir="auto">{title(row)}</strong>
                {row.kind !== "unavailable" && (
                  <span>
                    {row.kind === "task"
                      ? row.board + " · "
                      : row.kind === "run"
                        ? t("schedules.title") + " · "
                        : row.kind === "request"
                          ? t("schedules.review.chat") + " · "
                          : ""}
                    {row.kind === "request"
                      ? row.request.sessionId || t("schedules.review.current")
                      : t("schedules." + reason(row))}
                  </span>
                )}
                <small>
                  {row.stale ? (
                    <>
                      <b>{t("schedules.review.stale")}</b>
                      {" · "}
                      {t("schedules.review.checked", {
                        time: formatRunTime(row.lastCheck ?? row.time),
                      })}
                    </>
                  ) : (
                    formatRunTime(row.time)
                  )}
                </small>
              </span>
            </button>
          ))}
        </div>
        <div className="review-panel" ref={details}>
          {selected && source ? (
            <ReviewEvidence
              key={JSON.stringify([selected.key, selected.stale])}
              row={selected}
              machine={name(selected.owner)}
              title={title(selected)}
              openChat={openChat}
              refresh={(connect) => refresh(source.watch, connect)}
              checkedAt={source.checkedAt}
              busy={source.busy}
              connectable={
                !!source.target &&
                (mode === "ssh" ||
                  (mode === "local" &&
                    source.watch.connectionId === connectionId))
              }
              close={close}
            />
          ) : (
            <div className="review-empty" role="status">
              <FileText size={26} />
              <p>
                {t(
                  selection
                    ? "schedules.review.retired"
                    : "schedules.review.choose",
                )}
              </p>
              {selection ? (
                <button className="btn btn-secondary" onClick={close}>
                  {t("schedules.historyClose")}
                </button>
              ) : (
                <small>{t("schedules.review.limits")}</small>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
