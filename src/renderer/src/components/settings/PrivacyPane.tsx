import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Info } from "lucide-react";
import type {
  ChatRoutingConsent,
  ChatRoutingQuota,
} from "../../../../shared/chat-routing";
import { useI18n } from "../useI18n";
import { setAnalyticsConsent } from "../../utils/analytics";
import { Toggle } from "../common/Toggle";
import { useSettings } from "./SettingsDataContext";

function DailyAllowance({
  accountId,
  quota: cached,
}: ChatRoutingConsent): React.JSX.Element | null {
  const { t, locale } = useI18n();
  const [quota, setQuota] = useState<ChatRoutingQuota | null | undefined>(
    cached,
  );
  const [day, setDay] = useState(0);

  // Refresh independently of consent so a slow lookup cannot block opting out.
  useEffect(() => {
    if (typeof window.hermesAPI.getChatRoutingQuota !== "function") return;
    let active = true;
    void window.hermesAPI
      .getChatRoutingQuota(accountId)
      .catch(() => null)
      .then((fresh) => {
        if (!active) return;
        const result = fresh ?? cached;
        setQuota(result && result.resetAt > Date.now() ? result : null);
      });
    return () => {
      active = false;
    };
  }, [accountId, cached, day]);

  useEffect(() => {
    if (!quota) return;
    const timer = window.setTimeout(() => {
      setQuota(undefined);
      setDay((value) => value + 1);
    }, quota.resetAt - Date.now());
    return () => window.clearTimeout(timer);
  }, [quota]);

  if (typeof window.hermesAPI.getChatRoutingQuota !== "function") {
    return <div>{t("settings.chatRouting.restart")}</div>;
  }
  if (quota === undefined) return null;
  if (quota === null) {
    return <div>{t("settings.chatRouting.unavailable")}</div>;
  }

  const time = new Date(quota.resetAt).toLocaleTimeString(locale, {
    hour: "numeric",
    minute: "2-digit",
  });
  return (
    <div role="status" className="settings-routing-allowance">
      <span>
        {t("settings.chatRouting.allowance", {
          remaining: quota.remaining.toLocaleString(locale),
          limit: quota.limit.toLocaleString(locale),
          time,
        })}
      </span>
      {quota.providerAvailable === false ? (
        <div>{t("settings.chatRouting.providerUnavailable")}</div>
      ) : (
        quota.remaining === 0 && (
          <div>
            {quota.limit === 0
              ? t("settings.chatRouting.zeroLimit")
              : t("settings.chatRouting.exhausted")}
          </div>
        )
      )}
    </div>
  );
}

function ChatRoutingPreference(): React.JSX.Element {
  const { t } = useI18n();
  const hintId = useId();
  const detailsId = useId();
  const [expanded, setExpanded] = useState(false);
  const [consent, setConsent] = useState<ChatRoutingConsent | null>(null);
  const [status, setStatus] = useState<
    "loading" | "ready" | "saving" | "readFailed" | "saveFailed" | "restart"
  >("loading");
  const revision = useRef(0);

  // The device account can change while this window is in the background.
  const reload = useCallback(async (failedAccount?: string) => {
    const request = ++revision.current;
    // A renderer hot reload can leave an older Electron preload in place.
    if (
      typeof window.hermesAPI?.getChatRoutingConsent !== "function" ||
      typeof window.hermesAPI?.setChatRoutingConsent !== "function"
    ) {
      setConsent(null);
      setStatus("restart");
      return;
    }
    setStatus("loading");
    try {
      const current = await window.hermesAPI.getChatRoutingConsent();
      if (request !== revision.current) return;
      setConsent(current);
      setStatus(
        failedAccount && failedAccount === current?.accountId
          ? "saveFailed"
          : "ready",
      );
    } catch {
      if (request === revision.current) setStatus("readFailed");
    }
  }, []);

  useEffect(() => {
    const refresh = (): void => {
      void reload();
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      revision.current += 1;
      window.removeEventListener("focus", refresh);
    };
  }, [reload]);

  const save = async (enabled: boolean): Promise<void> => {
    if (!consent) return;
    const request = ++revision.current;
    setStatus("saving");
    try {
      const confirmed = await window.hermesAPI.setChatRoutingConsent(
        enabled,
        consent.accountId,
      );
      if (request !== revision.current) return;
      if (confirmed !== enabled) {
        await reload(consent.accountId);
        return;
      }
      setConsent({ ...consent, enabled: confirmed });
      setStatus("ready");
    } catch {
      // A refused write can mean the previous account signed out.
      if (request === revision.current) await reload(consent.accountId);
    }
  };

  return (
    <div className="settings-row">
      <div className="settings-row-text">
        <div className="settings-row-label">
          {t("settings.chatRouting.label")}
          <button
            className="settings-routing-info"
            type="button"
            aria-expanded={expanded}
            aria-controls={detailsId}
            aria-label={t("settings.chatRouting.detailsLabel")}
            title={t("settings.chatRouting.detailsLabel")}
            onClick={() => setExpanded(!expanded)}
          >
            <Info size={14} aria-hidden />
          </button>
        </div>
        <div className="settings-row-hint" id={hintId}>
          {status === "restart" ? (
            t("settings.chatRouting.restart")
          ) : status === "readFailed" ? (
            <span role="alert">{t("settings.chatRouting.readFailed")}</span>
          ) : consent ? (
            t("settings.chatRouting.hint")
          ) : status === "loading" ? (
            t("common.loading")
          ) : (
            t("settings.chatRouting.signedOut", {
              providers: t("navigation.providers"),
            })
          )}
          <div
            id={detailsId}
            hidden={!expanded}
            className="settings-routing-details"
          >
            {t("settings.chatRouting.details")}
          </div>
          {consent && status !== "loading" && status !== "readFailed" && (
            <DailyAllowance key={consent.accountId} {...consent} />
          )}
        </div>
        {status === "saveFailed" && (
          <div className="settings-row-hint" role="alert">
            {t("settings.chatRouting.saveFailed")}
          </div>
        )}
      </div>
      <div className="settings-row-control">
        {status === "readFailed" ? (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void reload()}
          >
            {t("common.retry")}
          </button>
        ) : (
          <Toggle
            label={t("settings.chatRouting.label")}
            checked={consent?.enabled === true}
            aria-describedby={hintId}
            disabled={!consent || status === "loading" || status === "saving"}
            onCheckedChange={save}
          />
        )}
      </div>
    </div>
  );
}

export default function PrivacyPane(): React.JSX.Element {
  const { t } = useI18n();
  const { analyticsEnabled, setAnalyticsEnabled, profile } = useSettings();

  return (
    <div className="settings-modal-pane">
      <div className="settings-group settings-privacy-group">
        <ChatRoutingPreference key={profile} />
        <div className="settings-row">
          <div className="settings-row-text">
            <div className="settings-row-label">
              {t("settings.analytics.label")}
            </div>
            <div className="settings-row-hint">
              {t("settings.analytics.hint")}
            </div>
          </div>
          <div className="settings-row-control">
            <Toggle
              checked={analyticsEnabled}
              label={t("settings.analytics.label")}
              onCheckedChange={(enabled) => {
                setAnalyticsEnabled(enabled);
                setAnalyticsConsent(enabled);
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
