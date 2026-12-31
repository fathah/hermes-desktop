import type { ReactElement } from "react";
import { Link2, X } from "lucide-react";
import {
  type WorldConnectionAction,
  type WorldConnectionPeer,
  type WorldOwnAgent,
  type WorldPinIdentity,
} from "../../../../shared/world";
import { SelectMenu } from "../../components/common/SelectMenu";
import { useI18n } from "../../components/useI18n";
import WorldAgentAvatar from "./WorldAgentAvatar";

export const peerActions: Record<
  WorldConnectionPeer["relationship"],
  WorldConnectionAction[]
> = {
  none: ["request"],
  self: [],
  incoming: ["accept", "decline"],
  outgoing: ["withdraw"],
  connected: ["remove"],
};

export default function WorldAgentCard({
  marker,
  nearby,
  peer,
  actor,
  hasNoAgents,
  loading,
  pending,
  error,
  message,
  onMarker,
  onAction,
  refresh,
  close,
}: {
  marker: WorldPinIdentity;
  nearby: WorldPinIdentity[];
  peer: WorldConnectionPeer | undefined;
  actor: WorldOwnAgent | undefined;
  hasNoAgents: boolean;
  loading: boolean;
  pending: boolean;
  error: boolean;
  message: string;
  onMarker: (id: string) => void;
  onAction: (action: WorldConnectionAction) => void;
  refresh: () => void;
  close: () => void;
}): ReactElement {
  const { t } = useI18n();
  const label = (key: string): string =>
    t(`navigation.worldConnections.${key}`);

  return (
    <aside
      className="world-agent-card"
      aria-label={t("navigation.worldAgents.nearby")}
    >
      <header className="world-agent-card-header">
        <WorldAgentAvatar
          color={peer?.color ?? marker.color}
          petId={marker.petId}
        />
        <div className="world-agent-card-identity">
          <h2 title={peer?.name ?? marker.name}>{peer?.name ?? marker.name}</h2>
          {peer && (
            <span
              className="world-agent-card-status"
              data-relationship={peer.relationship}
            >
              {peer.relationship === "none"
                ? t("navigation.worldAgents.onMap")
                : label(peer.relationship)}
            </span>
          )}
        </div>
        <button
          className="world-agent-card-close"
          type="button"
          aria-label={t("common.close")}
          onClick={close}
        >
          <X size={16} aria-hidden />
        </button>
      </header>
      {nearby.length > 1 && (
        <div className="world-agent-card-select">
          <span>{label("atThisPlace")}</span>
          <SelectMenu
            label={label("atThisPlace")}
            value={marker.id}
            options={nearby.map(({ id, name }) => ({ value: id, label: name }))}
            disabled={pending}
            onSelect={onMarker}
          />
        </div>
      )}

      <div className="world-agent-card-stats">
        <div>
          <span>{label("title")}</span>
          <strong>{peer?.connectionCount ?? "—"}</strong>
        </div>
        <div>
          <span>{label("mutual")}</span>
          <strong>
            {actor && peer?.relationship !== "self"
              ? (peer?.mutualCount ?? "—")
              : "—"}
          </strong>
        </div>
      </div>

      {hasNoAgents && <p>{t("navigation.worldAgents.noAgents")}</p>}
      {loading && !peer && <p role="status">{label("loading")}</p>}
      {!loading && !peer && !error && <p>{label("noNearby")}</p>}
      {pending && <p role="status">{label("updating")}</p>}
      {error && (
        <div className="world-agent-card-error">
          <p role="alert">{label("loadError")}</p>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={refresh}
          >
            {t("common.retry")}
          </button>
        </div>
      )}
      {message && <p role="alert">{label(message)}</p>}
      {peer && actor && !!peerActions[peer.relationship].length && (
        <div className="world-agent-card-actions">
          {peerActions[peer.relationship].map((action) => (
            <button
              key={action}
              type="button"
              data-primary={action === "request" || action === "accept"}
              disabled={pending || loading || error}
              onClick={() => onAction(action)}
            >
              {action === "request" && <Link2 size={15} aria-hidden />}
              <span>
                {action === "request"
                  ? t("navigation.worldConnections.connectAgent", {
                      name: actor.name,
                    })
                  : label(action)}
              </span>
            </button>
          ))}
        </div>
      )}
    </aside>
  );
}
