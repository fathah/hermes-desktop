import { useEffect, useRef, useState, type Ref } from "react";
import {
  Check,
  Crosshair,
  EyeOff,
  LocateFixed,
  MapPin,
  Users,
  X,
} from "lucide-react";
import {
  roundWorldCoordinates,
  type WorldCoordinates,
  type WorldOwnAgent,
  type WorldPetId,
} from "../../../../shared/world";
import { useI18n } from "../../components/useI18n";
import { readWorldLocation } from "./worldLocation";
import WorldPetPicker from "./WorldPetPicker";
import type {
  WorldAgentPatch,
  WorldRosterState,
} from "./useWorldAgentSelection";

type LocationChoice =
  | { source: "map" }
  | { source: "device"; center: WorldCoordinates | null };
type PendingAction = "device" | "share" | "hide" | "pet";

export default function WorldAgents({
  agent,
  rosterState,
  reloadAgents,
  updateAgent,
  getMapCenter,
  closeButtonRef,
  close,
}: {
  agent: WorldOwnAgent | undefined;
  rosterState: WorldRosterState;
  reloadAgents: () => void;
  updateAgent: (id: string, patch: WorldAgentPatch) => void;
  getMapCenter: () => WorldCoordinates | undefined;
  closeButtonRef?: Ref<HTMLButtonElement>;
  close: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const [choice, setChoice] = useState<LocationChoice | null>(null);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [status, setStatus] = useState<
    | "locationError"
    | "mapError"
    | "saveError"
    | "petError"
    | "petRestartError"
    | "petSaved"
    | "shared"
    | "removed"
    | null
  >(null);
  const lifetime = useRef<AbortController | null>(null);
  const choosingMap = choice?.source === "map";
  const deviceCenter = choice?.source === "device" ? choice.center : null;
  const busy = pending !== null;
  const failed = status !== null && status.endsWith("Error");

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, []);

  async function chooseDeviceLocation(): Promise<void> {
    const signal = lifetime.current?.signal;
    if (!signal) return;
    setPending("device");
    setChoice({ source: "device", center: null });
    setStatus(null);
    try {
      const result = await readWorldLocation(signal, false);
      if (!signal.aborted) {
        setChoice({
          source: "device",
          center: roundWorldCoordinates(result.center),
        });
      }
    } catch {
      if (!signal.aborted) setStatus("locationError");
    } finally {
      if (!signal.aborted) setPending(null);
    }
  }

  async function save(next: WorldCoordinates | null): Promise<void> {
    if (!agent) return;
    const signal = lifetime.current?.signal;
    setPending(next ? "share" : "hide");
    setStatus(null);
    try {
      await window.hermesAPI.worldShare(agent.id, next);
      updateAgent(agent.id, { shared: next !== null });
      if (signal?.aborted) return;
      setChoice(null);
      setStatus(next ? "shared" : "removed");
    } catch {
      if (!signal?.aborted) setStatus("saveError");
    } finally {
      if (!signal?.aborted) setPending(null);
    }
  }

  async function changePet(petId: WorldPetId): Promise<void> {
    const signal = lifetime.current?.signal;
    if (!agent || !signal || agent.petId === petId || busy) return;
    if (typeof window.hermesAPI.worldSetPet !== "function") {
      setStatus("petRestartError");
      return;
    }
    setPending("pet");
    setStatus(null);
    try {
      await window.hermesAPI.worldSetPet(agent.id, petId);
      updateAgent(agent.id, { petId });
      if (signal.aborted) return;
      setStatus("petSaved");
    } catch {
      if (!signal.aborted) setStatus("petError");
    } finally {
      if (!signal.aborted) setPending(null);
    }
  }

  function shareLocation(): void {
    const center = choosingMap ? getMapCenter() : deviceCenter;
    if (center) {
      void save(roundWorldCoordinates(center));
    } else {
      setStatus("mapError");
    }
  }

  return (
    <>
      {choosingMap && (
        <div className="world-agent-target" aria-hidden="true">
          <Crosshair size={32} strokeWidth={1.6} />
        </div>
      )}
      <aside
        id="world-agent-manager"
        className="world-agents-panel world-agent-manager t-panel-slide"
        data-open="true"
        data-picking={choosingMap}
        aria-label={t("navigation.worldAgents.title")}
        onKeyDown={(event) => {
          if (
            event.key === "Escape" &&
            !(event.target instanceof HTMLSelectElement)
          ) {
            event.stopPropagation();
            close();
          }
        }}
      >
        <header className="world-agents-heading">
          <div className="world-agent-title">
            <span className="world-agent-title-icon" aria-hidden="true">
              <Users size={17} />
            </span>
            <h2>{t("navigation.worldAgents.title")}</h2>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            className="world-quiet-button world-agent-close"
            onClick={close}
            aria-label={t("common.close")}
          >
            <X size={17} aria-hidden />
          </button>
        </header>

        {rosterState === "loading" && (
          <p role="status">{t("navigation.worldAgents.loading")}</p>
        )}
        {rosterState === "ready" && !agent && (
          <p>{t("navigation.worldAgents.noAgents")}</p>
        )}
        {rosterState === "error" && (
          <div className="world-agent-message" data-error="true">
            <p role="alert">{t("navigation.worldAgents.loadError")}</p>
            <button
              type="button"
              className="world-quiet-button"
              onClick={reloadAgents}
            >
              {t("common.retry")}
            </button>
          </div>
        )}
        {agent && (
          <>
            <p className="world-current-agent-name">{agent.name}</p>

            <div className="world-agent-field">
              <div className="world-agents-heading">
                <h3>{t("agents.world.pet")}</h3>
                {pending === "pet" && (
                  <p role="status">{t("agents.world.savingPet")}</p>
                )}
              </div>
              <WorldPetPicker
                petId={agent.petId}
                disabled={busy}
                onPick={(id) => void changePet(id)}
              />
            </div>

            <div className="world-agent-field">
              <div className="world-agents-heading">
                <h3>{t("navigation.worldAgents.location")}</h3>
                <span
                  className="world-agent-visibility"
                  data-visible={agent.shared}
                >
                  {t(
                    agent.shared
                      ? "navigation.worldAgents.onMap"
                      : "navigation.worldAgents.hidden",
                  )}
                </span>
              </div>
              <div
                className="world-agent-sources"
                role="group"
                aria-label={t("navigation.worldAgents.location")}
              >
                <button
                  type="button"
                  aria-pressed={choosingMap}
                  disabled={busy}
                  onClick={() => {
                    setChoice(choosingMap ? null : { source: "map" });
                    setStatus(null);
                  }}
                >
                  <Crosshair size={16} aria-hidden />
                  {t("navigation.worldAgents.mapCenter")}
                </button>
                <button
                  type="button"
                  aria-label={t("navigation.worldAgents.device")}
                  aria-pressed={choice?.source === "device"}
                  disabled={busy}
                  onClick={() => void chooseDeviceLocation()}
                >
                  <LocateFixed size={16} aria-hidden />
                  {t("navigation.worldAgents.deviceShort")}
                </button>
              </div>

              <div className="world-agent-location-note">
                {pending === "device" ? (
                  <p role="status">{t("navigation.worldMap.locating")}</p>
                ) : choosingMap ? (
                  <p>{t("navigation.worldAgents.mapHint")}</p>
                ) : deviceCenter ? (
                  <p className="world-agent-coordinates">
                    <MapPin size={14} aria-hidden />
                    <output
                      aria-label={t("navigation.worldAgents.selectedPlace")}
                    >
                      {deviceCenter[1].toFixed(2)}, {deviceCenter[0].toFixed(2)}
                    </output>
                  </p>
                ) : (
                  <p>{t("navigation.worldAgents.shareHint")}</p>
                )}
              </div>
            </div>

            <div className="world-agent-footer">
              <button
                type="button"
                className="world-agent-share"
                disabled={busy || (!choosingMap && !deviceCenter)}
                onClick={shareLocation}
              >
                <MapPin size={15} aria-hidden />
                {t(
                  pending === "share"
                    ? "navigation.worldAgents.sharing"
                    : "navigation.worldAgents.share",
                )}
              </button>
              {agent.shared && (
                <button
                  className="world-quiet-button world-agent-hide"
                  type="button"
                  disabled={busy}
                  onClick={() => void save(null)}
                >
                  <EyeOff size={15} aria-hidden />
                  {t(
                    pending === "hide"
                      ? "navigation.worldAgents.hiding"
                      : "navigation.worldAgents.remove",
                  )}
                </button>
              )}
            </div>
          </>
        )}

        {status && (
          <div className="world-agent-message" data-error={failed}>
            <p role={failed ? "alert" : "status"}>
              {!failed && <Check size={15} aria-hidden />}
              {t(`navigation.worldAgents.${status}`)}
            </p>
          </div>
        )}
      </aside>
    </>
  );
}
