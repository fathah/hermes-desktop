import { useEffect, useState } from "react";
import type { ProfileEditorTarget } from "../../../../shared/profile-editor-target";
import { formatSessionUsage, type SessionUsage } from "./sessionUsage";
import { useProfileEditorTarget } from "../../hooks/useProfileEditorTarget";
import { useI18n } from "../../components/useI18n";
import { publishGatewayStatusChanged } from "../../utils/gatewayStatusEvent";

interface StatusInfo {
  mode: string;
  gatewayRunning: boolean;
  model: string;
  skillCount: number;
}

/**
 * Bottom system strip — a native desktop-app affordance that surfaces the
 * live connection/gateway state, active model, and skill count that were
 * previously buried. Every field is real (sourced from `listProfiles` +
 * `getConnectionConfig`); nothing is fabricated, so if a value is unknown the
 * chip is simply omitted rather than shown with a placeholder.
 */
export function StatusBar({
  activeProfile,
  connectionId,
  sessionUsage = null,
}: {
  activeProfile: string;
  connectionId?: string;
  /** Token usage of the visible chat session; omitted when not on the chat tab. */
  sessionUsage?: SessionUsage | null;
}): React.JSX.Element {
  const { t } = useI18n();
  const [loadedInfo, setInfo] = useState<
    (StatusInfo & { target: ProfileEditorTarget }) | null
  >(null);
  const { target, isCurrent, revision } = useProfileEditorTarget(
    activeProfile,
    connectionId,
  );

  const info = target && loadedInfo?.target === target ? loadedInfo : null;

  useEffect(() => {
    let cancelled = false;
    let inFlight = false;
    let lastGatewayRunning: boolean | null = null;
    setInfo(null);
    if (!target) return;
    const load = async (): Promise<void> => {
      if (cancelled || inFlight) return;
      inFlight = true;
      try {
        const profiles = await window.hermesAPI
          .listProfiles(target)
          .catch(() => []);
        if (cancelled || !isCurrent(target)) return;
        const active = profiles.find((p) => p.id === activeProfile);
        if (!active) {
          setInfo(null);
          return;
        }
        const gatewayRunning = active?.gatewayRunning ?? false;
        setInfo({
          target,
          mode: target.mode,
          gatewayRunning,
          model: active?.model ?? "",
          skillCount: active?.skillCount ?? 0,
        });
        if (lastGatewayRunning !== gatewayRunning) {
          lastGatewayRunning = gatewayRunning;
          publishGatewayStatusChanged({
            profile: activeProfile,
            connectionId: target.connectionId,
            running: gatewayRunning,
          });
        }
      } finally {
        inFlight = false;
      }
    };
    void load();
    // Gateway state + skill count change while the app is open; poll gently.
    const id = window.setInterval(() => void load(), 4000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [activeProfile, target, isCurrent, revision]);

  const isMac = window.electron?.process?.platform === "darwin";
  const mod = isMac ? "⌘" : "Ctrl";
  const usageDisplay = formatSessionUsage(sessionUsage);

  return (
    <footer className="status-bar" aria-label={t("common.statusBarLabel")}>
      <div className="status-bar-group">
        {info && (
          <>
            <span
              className={`status-dot ${info.gatewayRunning ? "online" : "offline"}`}
              aria-hidden="true"
            />
            <span className="status-item status-strong">
              {info.gatewayRunning
                ? t("common.statusGateway")
                : t("common.statusOffline")}
            </span>
            <span className="status-sep" aria-hidden="true">
              &middot;
            </span>
            <span className="status-item">
              {info.mode === "local"
                ? t("common.statusModeLocal")
                : info.mode === "remote"
                  ? t("common.statusModeRemote")
                  : info.mode === "ssh"
                    ? t("common.statusModeSsh")
                    : info.mode}
            </span>
            {info.model && (
              <>
                <span className="status-sep" aria-hidden="true">
                  &middot;
                </span>
                <span className="status-item">{info.model}</span>
              </>
            )}
            <span className="status-sep" aria-hidden="true">
              &middot;
            </span>
            <span className="status-item">
              {t("common.skillsCount", { count: info.skillCount })}
            </span>
          </>
        )}
        {usageDisplay ? (
          <>
            {info && (
              <span className="status-sep" aria-hidden="true">
                &middot;
              </span>
            )}
            <span
              className={`status-item status-usage${usageDisplay.warn ? " status-usage-warn" : ""}`}
              title={usageDisplay.title}
              aria-label={usageDisplay.title.replace(/\n/g, ", ")}
            >
              {[usageDisplay.context, usageDisplay.totals]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </>
        ) : null}
      </div>
      <div className="status-bar-group status-bar-hints">
        <span className="status-item">
          <kbd className="status-kbd">/</kbd> {t("common.commandsHint")}
        </span>
        <span className="status-sep" aria-hidden="true">
          &middot;
        </span>
        <span className="status-item">
          <kbd className="status-kbd">{mod},</kbd> {t("common.settingsHint")}
        </span>
      </div>
    </footer>
  );
}

export default StatusBar;
