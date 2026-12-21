import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  Globe,
  Link2,
  LocateFixed,
  LogIn,
  MapPin,
  RefreshCw,
} from "lucide-react";
import type { AgentSyncResult } from "../../../../shared/agent-sync";
import type { ProfileEditorTarget } from "../../../../shared/profile-editor-target";
import {
  type WorldCoordinates,
  type WorldProfileSettings,
  type WorldSettingsUpdate,
} from "../../../../shared/world";
import { readWorldLocation } from "../../screens/World/worldLocation";
import WorldPetPicker from "../../screens/World/WorldPetPicker";
import { Toggle } from "../common/Toggle";
import HermesAccountModal from "../HermesAccountModal";
import { useI18n } from "../useI18n";

const WorldMapPicker = lazy(() => import("./ProfileWorldMapPicker"));

type Notice = {
  key:
    | "failed"
    | "locationFailed"
    | "syncFailed"
    | "syncUnlinked"
    | "syncExpired"
    | "linked";
  detail?: string;
};

// @lat: [[world-preview#Agent integration#Agent settings]]
export default function ProfileWorldPane({
  target,
  onManageAccount,
}: {
  target: ProfileEditorTarget;
  onManageAccount: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const [result, setResult] = useState<WorldProfileSettings | null>(null);
  const [pending, setPending] = useState<
    WorldSettingsUpdate["action"] | "load" | "sync" | "device" | null
  >("load");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [signIn, setSignIn] = useState(false);
  const [showPicker, setShowPicker] = useState(false);
  const lifetime = useRef<AbortController | null>(null);
  const activeRequest = useRef<AbortSignal | null>(null);
  const busy = pending !== null;
  const settings = result?.state === "ready" ? result.settings : null;
  const run = useCallback(
    async (
      action: WorldSettingsUpdate | "device" | "sync" | undefined,
    ): Promise<void> => {
      const signal = lifetime.current?.signal;
      if (!signal || signal.aborted || activeRequest.current === signal) return;
      activeRequest.current = signal;
      setPending(
        typeof action === "string" ? action : (action?.action ?? "load"),
      );
      setNotice(null);
      let errorKind: "failed" | "locationFailed" | "syncFailed" =
        action === "sync" ? "syncFailed" : "failed";
      try {
        let update: WorldSettingsUpdate | undefined;
        let sync: AgentSyncResult | undefined;
        if (action === "device") {
          errorKind = "locationFailed";
          const { center } = await readWorldLocation(signal, false);
          if (signal.aborted) return;
          errorKind = "failed";
          update = { action: "location", location: center };
        } else if (action === "sync") {
          sync = await window.hermesAPI.syncAgents(target);
          if (signal.aborted) return;
          if (sync.status === "unauthorized" || sync.status === "signed-out") {
            setResult({ state: "signed-out" });
            if (sync.status === "unauthorized")
              setNotice({ key: "syncExpired" });
            return;
          }
          if (sync.status === "error") {
            setNotice({ key: "syncFailed", detail: sync.error });
            return;
          }
        } else {
          update = action;
        }
        const next = await window.hermesAPI.worldProfileSettings(
          target,
          update,
        );
        if (update && next.state === "ready") {
          window.dispatchEvent(new Event("world:presence-updated"));
        }
        if (signal.aborted) return;
        setResult(next);
        if (sync && next.state === "ready") {
          setNotice({ key: "linked" });
        } else if (sync && next.state === "unlinked") {
          const outcome = sync.outcomes.find(
            (entry) => entry.profile === target.profile,
          );
          setNotice({
            key: outcome?.action === "error" ? "syncFailed" : "syncUnlinked",
            detail: outcome?.warnings[0],
          });
        }
        if (update?.action === "location" || next.state !== "ready") {
          setShowPicker(false);
        }
      } catch {
        if (!signal.aborted) setNotice({ key: errorKind });
      } finally {
        if (activeRequest.current === signal) {
          activeRequest.current = null;
          if (!signal.aborted) setPending(null);
        }
      }
    },
    [target],
  );

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    void run(undefined);
    return () => controller.abort();
  }, [run]);

  useEffect(() => {
    if (result?.state !== "unlinked") return;
    return window.hermesAPI.onAgentSyncUpdated?.(() => void run(undefined));
  }, [result?.state, run]);

  const saveLocation = (location: WorldCoordinates): void => {
    void run({ action: "location", location });
  };

  return (
    <div className="profile-modal-pane profile-world-pane">
      <header className="profile-world-header">
        <span className="profile-world-icon" aria-hidden="true">
          <Globe size={21} />
        </span>
        <div>
          <h2>{t("agents.sectionWorld")}</h2>
          <p>{t("agents.world.description")}</p>
        </div>
      </header>
      {busy && !result && (
        <p className="profile-world-notice" role="status">
          {t("navigation.worldAccess.loading")}
        </p>
      )}
      {(result?.state === "signed-out" || result?.state === "unlinked") && (
        <div className="profile-world-card profile-world-connect">
          <span className="profile-world-icon" aria-hidden="true">
            {result.state === "signed-out" ? (
              <LogIn size={18} />
            ) : (
              <Link2 size={18} />
            )}
          </span>
          <div className="profile-world-connect-details">
            <h3>
              {t(
                result.state === "signed-out"
                  ? "agents.world.signInTitle"
                  : "agents.world.syncTitle",
              )}
            </h3>
            <p>
              {t(
                result.state === "signed-out"
                  ? "agents.world.signInHint"
                  : "agents.world.syncHint",
              )}
            </p>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busy}
              onClick={() => {
                if (result.state === "signed-out") setSignIn(true);
                else void run("sync");
              }}
            >
              {pending === "sync" && (
                <RefreshCw
                  className="profile-world-syncing"
                  size={14}
                  aria-hidden
                />
              )}
              {t(
                result.state === "signed-out"
                  ? "navigation.worldAccess.signIn"
                  : pending === "sync"
                    ? "agents.syncing"
                    : "agents.syncNow",
              )}
            </button>
            {pending === "sync" && (
              <p role="status">{t("agents.world.syncProgress")}</p>
            )}
          </div>
        </div>
      )}
      {result?.state === "account-mismatch" && (
        <div className="profile-world-card profile-world-connect">
          <span className="profile-world-icon" aria-hidden="true">
            <Link2 size={18} />
          </span>
          <div className="profile-world-connect-details">
            <h3>{t("agents.world.accountMismatchTitle")}</h3>
            <p>{t("agents.world.accountMismatchHint")}</p>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={onManageAccount}
            >
              {t("agents.world.manageAccount")}
            </button>
          </div>
        </div>
      )}
      {settings && (
        <div className="profile-world-card">
          <div className="profile-sync-row profile-world-visibility">
            <div>
              <h3>{t("agents.world.visibility")}</h3>
              <div
                id="profile-world-visibility-hint"
                className="profile-sync-subtitle"
              >
                {t(
                  settings.location
                    ? "agents.world.visibilityHint"
                    : "agents.world.locationRequired",
                )}
              </div>
            </div>
            <Toggle
              checked={settings.visible}
              label={t("agents.world.visibility")}
              aria-describedby="profile-world-visibility-hint"
              disabled={busy || (!settings.location && !settings.visible)}
              onCheckedChange={(visible) =>
                run({ action: "visibility", visible })
              }
            />
          </div>
          <div className="profile-world-pets">
            <h3>{t("agents.world.pet")}</h3>
            <WorldPetPicker
              petId={settings.petId}
              disabled={busy}
              onPick={(petId) => void run({ action: "pet", petId })}
            />
            {pending === "pet" && (
              <p role="status">{t("agents.world.savingPet")}</p>
            )}
          </div>
          <div className="profile-world-location">
            <h3>{t("agents.world.location")}</h3>
            <p className="profile-world-coordinates">
              <MapPin size={15} aria-hidden />
              {settings.location
                ? `${settings.location[1].toFixed(2)}, ${settings.location[0].toFixed(2)}`
                : t("agents.world.noLocation")}
            </p>
            {showPicker ? (
              <Suspense
                fallback={<p role="status">{t("agents.world.loadingMap")}</p>}
              >
                <WorldMapPicker
                  location={settings.location}
                  busy={busy}
                  onSelect={saveLocation}
                  onCancel={() => setShowPicker(false)}
                />
              </Suspense>
            ) : (
              <div className="profile-world-actions">
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() => setShowPicker(true)}
                >
                  <MapPin size={15} aria-hidden />
                  {t("agents.world.chooseMap")}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() => void run("device")}
                >
                  <LocateFixed size={15} aria-hidden />
                  {t(
                    pending === "device"
                      ? "navigation.worldMap.locating"
                      : "navigation.worldAgents.device",
                  )}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
      {notice && (
        <div
          className="profile-world-notice"
          data-error={notice.key !== "linked"}
        >
          <div role={notice.key === "linked" ? "status" : "alert"}>
            <p>{t(`agents.world.${notice.key}`)}</p>
            {notice.detail && <p>{notice.detail}</p>}
          </div>
          {!result && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() => void run(undefined)}
            >
              {t("common.retry")}
            </button>
          )}
        </div>
      )}
      {signIn && (
        <HermesAccountModal
          profile={target.profile}
          onClose={() => setSignIn(false)}
          onSignedIn={() => {
            setSignIn(false);
            void run(undefined);
          }}
        />
      )}
    </div>
  );
}
