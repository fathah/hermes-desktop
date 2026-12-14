import { useEffect, useState } from "react";
import { Plus, RefreshCw, X } from "lucide-react";
import type {
  ReviewBoard,
  ReviewTarget,
} from "../../../../shared/review-target";
import { PROFILE_NAME_RE } from "../../../../shared/profile-name";
import { useI18n } from "../../components/useI18n";
import {
  MAX_WATCHES,
  ownerKey,
  type Machine,
  type Source,
  type Watch,
} from "./reviewModel";
import { formatRunTime } from "../Schedules/CronRunHistory";

function SourceControl({
  source,
  machine,
  change,
  remove,
  refresh,
  disconnect,
}: {
  source: Source;
  machine?: Machine;
  change: (watch: Watch) => void;
  remove?: () => void;
  refresh: () => void;
  disconnect: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const { watch, target } = source;
  const [boards, setBoards] = useState<ReviewBoard[]>();
  const [error, setError] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [confirming, setConfirming] = useState<ReviewTarget>();
  const [stopping, setStopping] = useState(false);
  const [failure, setFailure] = useState(false);
  async function stop(): Promise<void> {
    if (!confirming || stopping) return;
    setStopping(true);
    try {
      if (
        !(await window.hermesAPI.stopSshTunnel(
          confirming.connectionId,
          confirming.revision,
          confirming.profile,
        ))
      )
        throw Error("Not stopped");
      setFailure(false);
      disconnect();
    } catch {
      setFailure(true);
    } finally {
      setStopping(false);
      setConfirming(undefined);
    }
  }
  useEffect(() => {
    if (!choosing || !target) return;
    let live = true;
    setBoards(undefined);
    setError(false);
    void window.hermesAPI.listReviewBoards(target).then(
      (items) => {
        if (live) setBoards(items);
      },
      () => {
        if (live) setError(true);
      },
    );
    return () => {
      live = false;
    };
  }, [choosing, target]);
  return (
    <div className="review-source">
      <div>
        <strong>
          {machine?.name || watch.connectionId} · {watch.profile}
        </strong>
        <small>
          {source.busy
            ? t("schedules.review.loading")
            : t("schedules.review.checked", {
                time: formatRunTime(source.checkedAt),
              })}
        </small>
      </div>
      <div className="review-badges">
        {choosing ? (
          <>
            <select
              aria-label={t("schedules.review.board")}
              value={watch.board ?? ""}
              onChange={(e) => {
                change({ ...watch, board: e.currentTarget.value || undefined });
                setChoosing(false);
              }}
            >
              <option value="">{t("schedules.review.noBoard")}</option>
              {watch.board && !boards?.some((b) => b.slug === watch.board) && (
                <option value={watch.board}>{watch.board}</option>
              )}
              {boards?.map((board) => (
                <option value={board.slug} key={board.slug}>
                  {board.name || board.slug}
                </option>
              ))}
            </select>
            {error ? (
              <small role="alert">
                {t("schedules.review.boardUnavailable")}
              </small>
            ) : !boards ? (
              <small>{t("schedules.review.loading")}</small>
            ) : null}
            <button className="btn-ghost" onClick={() => setChoosing(false)}>
              {t("common.cancel")}
            </button>
          </>
        ) : (
          <button
            className="btn btn-secondary btn-sm"
            disabled={!target}
            onClick={() => setChoosing(true)}
          >
            {watch.board || t("schedules.review.board")}
          </button>
        )}
        <button
          className="btn-ghost"
          disabled={source.busy}
          title={t("schedules.refresh")}
          aria-label={t("schedules.refresh")}
          onClick={refresh}
        >
          <RefreshCw size={14} />
        </button>
        {machine?.mode === "ssh" && target && (
          <button
            className="btn-ghost"
            onClick={() => setConfirming(target)}
            disabled={source.busy || stopping}
          >
            {t("schedules.review.disconnect")}
          </button>
        )}
        {remove && (
          <button
            className="btn-ghost"
            aria-label={t("schedules.review.remove")}
            onClick={remove}
          >
            <X size={14} />
          </button>
        )}
      </div>
      {confirming && (
        <div
          className="review-badges"
          role="group"
          aria-label={t("schedules.review.disconnect")}
        >
          <span>
            {t("schedules.review.disconnectWarning", { name: machine?.name })}
          </span>
          <button
            className="btn btn-secondary btn-sm"
            disabled={stopping}
            onClick={() => setConfirming(undefined)}
          >
            {t("common.cancel")}
          </button>
          <button
            className="btn btn-primary btn-sm"
            disabled={stopping}
            onClick={() => void stop()}
          >
            {t("schedules.review.confirmDisconnect")}
          </button>
        </div>
      )}
      {failure && <p role="alert">{t("schedules.review.disconnectError")}</p>}
    </div>
  );
}

export function ReviewSources({
  sources,
  machines,
  multiple,
  update,
  refresh,
}: {
  sources: Source[];
  machines: Machine[];
  multiple: boolean;
  update: (watch: Watch, remove?: boolean) => void;
  refresh: (watch: Watch) => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const [connectionId, setConnectionId] = useState(
    sources[0].watch.connectionId,
  );
  const [profile, setProfile] = useState("default");
  const canAdd =
    PROFILE_NAME_RE.test(profile) &&
    profile !== "all" &&
    machines.some((m) => m.connectionId === connectionId) &&
    !sources.some(
      (s) => ownerKey(s.watch) === ownerKey({ connectionId, profile }),
    );
  return (
    <div className="review-sources">
      <p>
        {t(multiple ? "schedules.review.pilot" : "schedules.review.single")}
      </p>
      {sources.map((source, index) => (
        <SourceControl
          key={ownerKey(source.watch)}
          source={source}
          machine={machines.find(
            (m) => m.connectionId === source.watch.connectionId,
          )}
          change={(watch) => update(watch)}
          remove={index === 0 ? undefined : () => update(source.watch, true)}
          disconnect={() =>
            sources
              .filter((s) => s.watch.connectionId === source.watch.connectionId)
              .forEach((s) => refresh(s.watch))
          }
          refresh={() => refresh(source.watch)}
        />
      ))}
      {multiple && sources.length < MAX_WATCHES && (
        <form
          className="review-add"
          onSubmit={(e) => {
            e.preventDefault();
            if (canAdd) update({ connectionId, profile });
          }}
        >
          <label>
            {t("schedules.review.machine")}
            <select
              value={connectionId}
              onChange={(e) => setConnectionId(e.currentTarget.value)}
            >
              {machines.map((m) => (
                <option key={m.connectionId} value={m.connectionId}>
                  {m.name} · {m.mode}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("schedules.review.profile")}
            <input
              value={profile}
              maxLength={64}
              autoCapitalize="none"
              spellCheck={false}
              onChange={(e) => setProfile(e.currentTarget.value)}
            />
          </label>
          <button
            className="btn btn-secondary btn-sm"
            type="submit"
            disabled={!canAdd}
          >
            <Plus size={14} />
            {t("schedules.review.add")}
          </button>
        </form>
      )}
    </div>
  );
}
