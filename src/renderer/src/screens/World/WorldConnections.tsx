import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type Ref,
} from "react";
import { Network, RefreshCw, X } from "lucide-react";
import { motion, useIsPresent, useReducedMotion } from "motion/react";
import {
  type WorldConnectionAction,
  type WorldConnectionGroup,
  type WorldConnectionPeer,
  type WorldConnectionsPage,
  type WorldOwnAgent,
  type WorldPinIdentity,
} from "../../../../shared/world";
import { useI18n } from "../../components/useI18n";
import WorldAgentCard, { peerActions } from "./WorldAgentCard";
import WorldAgentAvatar from "./WorldAgentAvatar";
import {
  WorldConnectionEmpty,
  WorldConnectionTabs,
} from "./WorldConnectionTabs";
import type { WorldRosterState } from "./useWorldAgentSelection";

const dropdownEase = [0.22, 1, 0.36, 1] as const;

function relativeActivity(
  value: string | undefined,
  locale: string,
): string | undefined {
  if (!value) return undefined;
  const minutes = Math.floor(
    Math.max(0, Date.now() - Date.parse(value)) / 60_000,
  );
  if (!Number.isFinite(minutes)) return undefined;
  const format = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  if (minutes >= 1_440)
    return format.format(-Math.floor(minutes / 1_440), "day");
  if (minutes >= 60) return format.format(-Math.floor(minutes / 60), "hour");
  return minutes
    ? format.format(-minutes, "minute")
    : format.format(0, "second");
}

// @lat: [[world-preview#Agent connections]]
export default function WorldConnections({
  agent,
  rosterState,
  reloadAgents,
  nearby,
  close,
  findNearby,
}: {
  agent: WorldOwnAgent | undefined;
  rosterState: WorldRosterState;
  reloadAgents: () => void;
  nearby?: WorldPinIdentity[];
  close: () => void;
  findNearby?: () => void;
}): ReactElement | null {
  const { t } = useI18n();
  const reducedMotion = useReducedMotion();
  const present = useIsPresent();
  const [markerId, setMarkerId] = useState(nearby?.[0]?.id ?? "");
  const closeButton = useRef<HTMLButtonElement>(null);
  const marker = nearby?.find(({ id }) => id === markerId);
  const markerRemoved = !!nearby && !marker;

  useLayoutEffect(() => {
    closeButton.current?.focus({ preventScroll: true });
  }, []);
  useLayoutEffect(() => {
    if (markerRemoved) close();
  }, [markerRemoved, close]);
  if (markerRemoved) return null;

  const content = (
    <WorldConnectionContent
      key={agent?.id ?? ""}
      agent={agent}
      rosterState={rosterState}
      reloadAgents={reloadAgents}
      marker={marker}
      nearby={nearby}
      setMarkerId={setMarkerId}
      closeButton={closeButton}
      close={close}
      findNearby={findNearby}
    />
  );
  if (marker) return content;

  return (
    <motion.aside
      id="world-connections"
      className="world-agents-panel world-connections-panel"
      aria-label={t("navigation.worldConnections.title")}
      aria-hidden={!present}
      inert={!present}
      initial={reducedMotion ? false : { opacity: 0, scale: 0.97, y: 8 }}
      animate={{
        opacity: 1,
        scale: 1,
        y: 0,
        transition: { duration: reducedMotion ? 0 : 0.25, ease: dropdownEase },
      }}
      exit={{
        opacity: 0,
        scale: reducedMotion ? 1 : 0.99,
        y: reducedMotion ? 0 : 5,
        transition: { duration: reducedMotion ? 0 : 0.15, ease: dropdownEase },
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          close();
        }
      }}
    >
      {content}
    </motion.aside>
  );
}

function WorldConnectionContent({
  agent,
  rosterState,
  reloadAgents,
  marker,
  nearby,
  setMarkerId,
  closeButton,
  close,
  findNearby,
}: {
  agent: WorldOwnAgent | undefined;
  rosterState: WorldRosterState;
  reloadAgents: () => void;
  marker?: WorldPinIdentity;
  nearby?: WorldPinIdentity[];
  setMarkerId: (id: string) => void;
  closeButton: Ref<HTMLButtonElement>;
  close: () => void;
  findNearby?: () => void;
}): ReactElement {
  const { t, locale } = useI18n();
  const label = (key: string): string =>
    t(`navigation.worldConnections.${key}`);
  const agentId = agent?.id;
  const targetId = marker?.id;
  const [page, setPage] = useState(1);
  const [group, setGroup] = useState<WorldConnectionGroup>("connected");
  const [counts, setCounts] = useState<
    Partial<Record<WorldConnectionGroup, number>>
  >({});
  const [revision, setRevision] = useState(0);
  const [requestError, setRequestError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [result, setResult] = useState<WorldConnectionsPage | null>(null);
  const [pendingPeer, setPendingPeer] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (rosterState !== "ready" || (!targetId && !agentId)) return;
    let ignore = false;
    void (async () => {
      try {
        const next = await window.hermesAPI.worldConnections({
          agentId,
          ...(targetId
            ? { peerIds: [targetId] }
            : { page, relationship: group }),
        });
        if (ignore) return;
        if (!targetId) {
          setCounts(
            next.counts ?? {
              connected: next.connectionCount,
              ...(page === 1 && !next.hasMore
                ? {
                    incoming: next.peers.filter(
                      (peer) => peer.relationship === "incoming",
                    ).length,
                    outgoing: next.peers.filter(
                      (peer) => peer.relationship === "outgoing",
                    ).length,
                  }
                : {}),
            },
          );
        }
        if (!next.peers.length && !targetId && page > 1) {
          setPage(page - 1);
        } else {
          setResult(next);
          setRefreshing(false);
        }
      } catch {
        if (!ignore) {
          setRequestError(true);
          setRefreshing(false);
        }
      }
    })();
    return () => {
      ignore = true;
    };
  }, [rosterState, agentId, targetId, page, group, revision]);

  function clearPage(): void {
    setResult(null);
    setRefreshing(false);
    setRequestError(false);
    setMessage("");
  }

  function refresh(): void {
    setRequestError(false);
    setMessage("");
    if (rosterState === "error") reloadAgents();
    setRefreshing(!!result);
    setRevision((value) => value + 1);
  }

  async function update(
    peerId: string,
    action: WorldConnectionAction,
  ): Promise<void> {
    if (!agentId || pendingPeer || refreshing || requestError) return;
    setMessage("");
    setPendingPeer(peerId);
    try {
      const outcome = await window.hermesAPI.updateWorldConnection(
        agentId,
        peerId,
        action,
      );
      refresh();
      setMessage(outcome === "updated" ? "" : outcome);
    } catch {
      setMessage("saveError");
    } finally {
      setPendingPeer("");
    }
  }

  const renderPeers = (peers: WorldConnectionPeer[]): ReactElement => (
    <ul className="world-connection-list">
      {peers.map((peer) => {
        const when = relativeActivity(peer.activityAt, locale);
        return (
          <li key={peer.id} className="world-connection-peer">
            <WorldAgentAvatar petId={peer.petId} color={peer.color} />
            <div className="world-connection-name">
              <div className="world-connection-peer-name">
                <strong>{peer.name}</strong>
                {peer.owned && (
                  <span className="world-connection-you">{label("you")}</span>
                )}
              </div>
              {when ? (
                <time dateTime={peer.activityAt}>
                  {t(`navigation.worldConnections.${group}Activity`, { when })}
                </time>
              ) : (
                group === "outgoing" && <span>{label("waitingForReply")}</span>
              )}
            </div>
            <div className="world-connection-actions">
              {peerActions[peer.relationship].map((action) => (
                <button
                  key={action}
                  type="button"
                  className={
                    action === "request" || action === "accept"
                      ? "world-connection-primary"
                      : undefined
                  }
                  disabled={
                    !agentId || !!pendingPeer || refreshing || requestError
                  }
                  aria-label={`${label(action)} · ${peer.name}`}
                  onClick={() => void update(peer.id, action)}
                >
                  {label(action)}
                </button>
              ))}
            </div>
          </li>
        );
      })}
    </ul>
  );

  const loading =
    refreshing ||
    rosterState === "loading" ||
    (rosterState === "ready" &&
      (!!agentId || !!targetId) &&
      !result &&
      !requestError);
  const hasMore = result?.hasMore;
  const peers = result?.peers.filter((peer) => peer.relationship === group);

  if (marker && nearby) {
    return (
      <WorldAgentCard
        marker={marker}
        nearby={nearby}
        peer={result?.peers[0]}
        actor={agent}
        hasNoAgents={rosterState === "ready" && !agent}
        loading={loading}
        pending={!!pendingPeer}
        error={rosterState === "error" || requestError}
        message={message}
        onMarker={(id) => {
          if (id === targetId) return;
          clearPage();
          setMarkerId(id);
        }}
        onAction={(action) => void update(marker.id, action)}
        refresh={refresh}
        close={close}
      />
    );
  }

  return (
    <>
      <div className="world-agents-heading">
        <h2>
          <Network size={17} aria-hidden />
          {label("title")}
        </h2>
        <div className="world-connection-actions">
          <button
            type="button"
            className="world-quiet-button"
            onClick={refresh}
            disabled={!!pendingPeer || loading}
            aria-label={label("refresh")}
            title={label("refresh")}
          >
            <RefreshCw size={16} aria-hidden />
          </button>
          <button
            type="button"
            className="world-quiet-button"
            onClick={close}
            ref={closeButton}
            aria-label={t("common.close")}
          >
            <X size={17} aria-hidden />
          </button>
        </div>
      </div>
      {agent && <p className="world-current-agent-name">{agent.name}</p>}
      {rosterState === "ready" && !agent && (
        <p>{t("navigation.worldAgents.noAgents")}</p>
      )}
      {loading && !agent && <p role="status">{label("loading")}</p>}
      {pendingPeer && <p role="status">{label("updating")}</p>}
      {(rosterState === "error" || requestError) && (
        <p role="alert">{label("loadError")}</p>
      )}
      {message && <p role="alert">{label(message)}</p>}
      {agent && (
        <WorldConnectionTabs
          value={group}
          counts={counts}
          onChange={(next) => {
            if (group === next) return;
            clearPage();
            setPage(1);
            setGroup(next);
          }}
        >
          {loading && !result && <p role="status">{label("loading")}</p>}
          {peers?.length
            ? renderPeers(peers)
            : result &&
              !requestError && (
                <WorldConnectionEmpty
                  group={group}
                  agent={agent}
                  findNearby={findNearby}
                />
              )}
          {(page > 1 || hasMore) && (
            <nav
              className="world-connection-pagination"
              aria-label={label("pagination")}
            >
              <button
                type="button"
                disabled={page === 1 || !!pendingPeer}
                onClick={() => {
                  clearPage();
                  setPage(page - 1);
                }}
              >
                {label("previous")}
              </button>
              <button
                type="button"
                disabled={!hasMore || !!pendingPeer || loading}
                onClick={() => {
                  clearPage();
                  setPage(page + 1);
                }}
              >
                {label("next")}
              </button>
            </nav>
          )}
        </WorldConnectionTabs>
      )}
    </>
  );
}
