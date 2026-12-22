import {
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { Info, LoaderCircle, LocateFixed, Network, Pencil } from "lucide-react";
import { AnimatePresence } from "motion/react";
import type { WorldCoordinates } from "../../../../shared/world";
import { Globe } from "../../assets/icons";
import { useThemeAppearance } from "../../components/ThemeProvider";
import { SelectMenu } from "../../components/common/SelectMenu";
import { useI18n } from "../../components/useI18n";
import {
  DeviceLocationError,
  readApproximateLocation,
  readWorldLocation,
} from "./worldLocation";
import { createWorldMap } from "./worldMap";
import { worldDensityColors, type DensityStatus } from "./worldDensity";
import WorldAgentBubble from "./WorldAgentBubble";
import WorldAgentAvatar from "./WorldAgentAvatar";
import WorldAgents from "./WorldAgents";
import { useWorldAgentSelection } from "./useWorldAgentSelection";
import type { WorldPinSelection } from "./worldPins";
import WorldConnections from "./WorldConnections";
import "maplibre-gl/dist/maplibre-gl.css";
import "./world.css";

type LocationState =
  | "idle"
  | "locating"
  | "deviceDenied"
  | "deviceUnavailable"
  | "approximate"
  | "approximateUnavailable";

type WorldPanel = { type: "agent"; id: string } | { type: "connections" };
type BubbleSelection = WorldPinSelection & { key: string };

// @lat: [[world-preview#Desktop preview]]
const World = memo(function World({
  visible,
  manageAgents = false,
}: {
  visible: boolean;
  manageAgents?: boolean;
}) {
  const { t } = useI18n();
  const appearance = useThemeAppearance();
  const getMapAppearance = useEffectEvent(() => appearance);
  const container = useRef<HTMLDivElement>(null);
  const agentSwitcherTrigger = useRef<HTMLButtonElement>(null);
  const agentPanelClose = useRef<HTMLButtonElement>(null);
  const connectionsTrigger = useRef<HTMLButtonElement>(null);
  const map = useRef<ReturnType<typeof createWorldMap>>(null);
  const lookup = useRef<AbortController>(null);
  const checkedPermission = useRef(false);
  const selectedLocation = useRef(false);
  const [state, setState] = useState<"loading" | "ready" | "unavailable">(
    "loading",
  );
  const [panel, setPanel] = useState<WorldPanel | null>(null);
  const connectionsOpen = panel?.type === "connections";
  const [selection, setSelection] = useState<BubbleSelection | null>(null);
  const [pinLoadFailed, setPinLoadFailed] = useState(false);
  const [densityStatus, setDensityStatus] = useState<DensityStatus>(null);
  const [locationState, setLocationState] = useState<LocationState>("idle");
  const refreshPins = useCallback((): void => map.current?.refreshPins(), []);
  const { agents, agent, rosterState, selectAgent, reloadAgents, updateAgent } =
    useWorldAgentSelection(visible && manageAgents, refreshPins);
  const editedAgent =
    panel?.type === "agent"
      ? agents?.find(({ id }) => id === panel.id)
      : undefined;

  const closeSelection = useCallback((): void => setSelection(null), []);
  const mountBubble = useCallback(
    (anchor: WorldCoordinates, node: HTMLElement) =>
      map.current?.mountBubble(anchor, node) ?? (() => {}),
    [],
  );

  const locate = useCallback(
    async (
      lookupMode: "device" | "preferred" | "approximate",
    ): Promise<void> => {
      if (lookup.current) return;
      selectedLocation.current = true;
      const controller = new AbortController();
      lookup.current = controller;
      setLocationState("locating");
      try {
        const location =
          lookupMode === "approximate"
            ? await readApproximateLocation(controller.signal)
            : await readWorldLocation(
                controller.signal,
                lookupMode === "preferred",
              );
        if (controller.signal.aborted) return;
        if (lookupMode === "device" && map.current?.hasSavedView) {
          setLocationState("idle");
        } else {
          map.current?.flyToLocation(location);
          setLocationState(location.approximate ? "approximate" : "idle");
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        setLocationState(
          error instanceof DeviceLocationError
            ? error.status
            : "approximateUnavailable",
        );
      } finally {
        if (lookup.current === controller) lookup.current = null;
      }
    },
    [],
  );

  useEffect(() => {
    let disposed = false;
    const syncVisibility = (): void => {
      const active = visible && document.visibilityState === "visible";
      if (!active) {
        map.current?.setVisible(false);
        setPanel(null);
        setSelection(null);
        setPinLoadFailed(false);
        setDensityStatus(null);
        if (lookup.current) {
          lookup.current.abort();
          lookup.current = null;
          setLocationState("idle");
        }
        return;
      }
      if (!container.current) return;
      try {
        map.current ??= createWorldMap(
          container.current,
          manageAgents
            ? {
                load: (viewport) => window.hermesAPI.worldPins(viewport),
                loadDensity: (query) => window.hermesAPI.worldDensity(query),
                setDensityStatus,
                select: (pins) => {
                  setSelection(
                    pins && {
                      ...pins,
                      key: pins.agents.map(({ id }) => id).join(","),
                    },
                  );
                  if (pins) setPanel(null);
                },
                pruneSelection: (remainingIds) => {
                  setSelection(
                    (current) =>
                      current && {
                        ...current,
                        agents: current.agents.filter(({ id }) =>
                          remainingIds.includes(id),
                        ),
                      },
                  );
                },
                setLoadError: setPinLoadFailed,
              }
            : undefined,
          { appearance: getMapAppearance() },
        );
        map.current.setVisible(true);
        setState("ready");
      } catch {
        container.current.replaceChildren();
        setState("unavailable");
        return;
      }
      if (checkedPermission.current) return;
      checkedPermission.current = true;
      if (map.current.hasSavedView) return;
      void navigator.permissions
        ?.query({ name: "geolocation" })
        .then(({ state: permission }) => {
          if (
            !disposed &&
            document.visibilityState === "visible" &&
            !map.current?.hasSavedView &&
            !selectedLocation.current &&
            permission === "granted"
          ) {
            void locate("device");
          }
        })
        .catch(() => {});
    };

    syncVisibility();
    document.addEventListener("visibilitychange", syncVisibility);
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", syncVisibility);
    };
  }, [locate, manageAgents, visible]);

  useEffect(() => {
    map.current?.setAppearance(appearance);
  }, [appearance]);

  useEffect(
    () => () => {
      lookup.current?.abort();
      lookup.current = null;
      map.current?.setVisible(false);
      map.current = null;
    },
    [],
  );

  useEffect(() => {
    if (panel?.type === "agent")
      agentPanelClose.current?.focus({ preventScroll: true });
  }, [panel]);

  const allowApproximate =
    locationState === "deviceDenied" ||
    locationState === "deviceUnavailable" ||
    locationState === "approximateUnavailable";

  const locationLabel = t(
    locationState === "locating"
      ? "navigation.worldMap.locating"
      : "navigation.worldMap.myLocation",
  );
  const globeLabel = t("navigation.worldMap.resetView");
  const connectionsLabel = t("navigation.worldConnections.title");

  function closeConnections(): void {
    setPanel(null);
    connectionsTrigger.current?.focus({ preventScroll: true });
  }

  return (
    <section
      className="world-screen world-map-screen"
      aria-label={t("navigation.world")}
      inert={!visible}
      onPointerDownCapture={(event) => {
        if (!connectionsOpen || !(event.target instanceof Element)) return;
        if (
          !event.target.closest("#world-connections, .world-agent-switcher") &&
          !connectionsTrigger.current?.contains(event.target)
        ) {
          setPanel(null);
        }
      }}
    >
      <div className="world-canvas" ref={container} />
      {state === "unavailable" ? (
        <p className="world-error" role="status">
          {t("navigation.worldMap.unavailable")}
        </p>
      ) : (
        <>
          {pinLoadFailed && (
            <div className="world-pin-status">
              <span role="status">
                {t("navigation.worldMap.pinsUnavailable")}
              </span>
              <button type="button" onClick={refreshPins}>
                {t("common.retry")}
              </button>
            </div>
          )}
          {agents && agent && (
            <div className="world-agent-switcher">
              <SelectMenu
                label={t("navigation.worldAgents.switchAgent", {
                  name: agent.name,
                })}
                value={agent.id}
                triggerRef={agentSwitcherTrigger}
                triggerIcon={
                  <WorldAgentAvatar petId={agent.petId} color={agent.color} />
                }
                triggerLabel={agent.name}
                options={agents.map(
                  ({ id, name, workspace, petId, color }) => ({
                    value: id,
                    label: workspace ? `${name} · ${workspace}` : name,
                    icon: <WorldAgentAvatar petId={petId} color={color} />,
                  }),
                )}
                onSelect={(id) => {
                  selectAgent(id);
                  if (panel?.type === "agent") setPanel(null);
                }}
                optionAction={{
                  icon: <Pencil size={14} aria-hidden />,
                  label: ({ label }) =>
                    t("navigation.worldAgents.edit", { name: label }),
                  onActivate: (id) => {
                    setSelection(null);
                    setPanel({ type: "agent", id });
                  },
                }}
              />
            </div>
          )}
          {visible && densityStatus && !pinLoadFailed && (
            <div className="world-density" role="status">
              {densityStatus === "visible" ? (
                <>
                  <span>{t("navigation.worldMap.density")}</span>
                  <span
                    className="world-density-scale"
                    role="img"
                    aria-label={t("navigation.worldMap.densityScale")}
                    style={{
                      backgroundImage: `linear-gradient(to right, ${worldDensityColors[appearance].join(", ")})`,
                    }}
                  />
                </>
              ) : (
                t("navigation.worldMap.densityEmpty")
              )}
            </div>
          )}
          <div className="world-map-navigation">
            {manageAgents && (
              <span className="t-tt-wrap">
                <button
                  type="button"
                  ref={connectionsTrigger}
                  className="t-tt-trigger"
                  aria-label={connectionsLabel}
                  aria-expanded={connectionsOpen}
                  aria-controls={
                    connectionsOpen ? "world-connections" : undefined
                  }
                  disabled={state !== "ready"}
                  onClick={() => {
                    setSelection(null);
                    setPanel(connectionsOpen ? null : { type: "connections" });
                  }}
                  onKeyDown={(event) => {
                    if (connectionsOpen && event.key === "Escape") {
                      event.stopPropagation();
                      closeConnections();
                    }
                  }}
                >
                  <Network size={20} aria-hidden />
                </button>
                <span className="t-tt" aria-hidden>
                  {connectionsLabel}
                </span>
              </span>
            )}
            <span className="t-tt-wrap">
              <button
                type="button"
                className="t-tt-trigger"
                aria-label={locationLabel}
                aria-description={t("navigation.worldMap.locationHint")}
                aria-busy={locationState === "locating"}
                disabled={state !== "ready" || locationState === "locating"}
                onClick={() => void locate("preferred")}
              >
                {locationState === "locating" ? (
                  <LoaderCircle
                    size={20}
                    className="motion-safe:animate-spin"
                    aria-hidden
                  />
                ) : (
                  <LocateFixed size={20} aria-hidden />
                )}
              </button>
              <span className="t-tt" aria-hidden>
                {locationLabel}
              </span>
            </span>
            <span className="t-tt-wrap">
              <button
                type="button"
                className="t-tt-trigger"
                aria-label={globeLabel}
                disabled={state !== "ready"}
                onClick={() => {
                  selectedLocation.current = true;
                  lookup.current?.abort();
                  lookup.current = null;
                  setLocationState("idle");
                  map.current?.flyHome();
                }}
              >
                <Globe size={20} aria-hidden />
              </button>
              <span className="t-tt" aria-hidden>
                {globeLabel}
              </span>
            </span>
            {locationState !== "idle" && locationState !== "locating" && (
              <div className="world-location-status">
                <span role="status">
                  {t(`navigation.worldMap.${locationState}`)}
                </span>
                {allowApproximate && (
                  <button
                    type="button"
                    title={t("navigation.worldMap.approximateHint")}
                    onClick={() => void locate("approximate")}
                  >
                    {t("navigation.worldMap.useApproximate")}
                  </button>
                )}
              </div>
            )}
          </div>
        </>
      )}
      {visible && panel?.type === "agent" && (
        <WorldAgents
          key={panel.id}
          agent={editedAgent}
          rosterState={rosterState}
          reloadAgents={reloadAgents}
          updateAgent={updateAgent}
          getMapCenter={() => map.current?.getCenter()}
          closeButtonRef={agentPanelClose}
          close={() => {
            setPanel(null);
            agentSwitcherTrigger.current?.focus({ preventScroll: true });
          }}
        />
      )}
      <AnimatePresence>
        {visible && connectionsOpen && (
          <WorldConnections
            key="connections"
            agent={agent}
            rosterState={rosterState}
            reloadAgents={reloadAgents}
            close={closeConnections}
            findNearby={() => {
              setPanel(null);
              map.current?.zoomToAgents();
              connectionsTrigger.current?.focus({ preventScroll: true });
            }}
          />
        )}
        {visible && selection && !panel && (
          <WorldAgentBubble
            key={`marker:${selection.key}`}
            anchor={selection.anchor}
            mount={mountBubble}
            close={closeSelection}
          >
            <WorldConnections
              agent={agent}
              rosterState={rosterState}
              reloadAgents={reloadAgents}
              nearby={selection.agents}
              close={closeSelection}
            />
          </WorldAgentBubble>
        )}
      </AnimatePresence>
      {visible && state === "ready" && (
        <details className="world-attribution">
          <summary aria-label={t("navigation.worldMap.attribution")}>
            <Info size={16} aria-hidden />
          </summary>
          <div className="world-attribution-credits">
            <a href="https://maplibre.org/" target="_blank" rel="noreferrer">
              MapLibre
            </a>
            {" · "}
            <a href="https://openfreemap.org/" target="_blank" rel="noreferrer">
              OpenFreeMap
            </a>
            {" · © "}
            <a
              href="https://openmaptiles.org/"
              target="_blank"
              rel="noreferrer"
            >
              OpenMapTiles
            </a>
            {" · "}
            <a
              href="https://www.openstreetmap.org/copyright"
              target="_blank"
              rel="noreferrer"
            >
              © OpenStreetMap contributors
            </a>
          </div>
        </details>
      )}
    </section>
  );
});

export default World;
