import { useId } from "react";
import { Zap } from "lucide-react";
import toast from "react-hot-toast";
import { useI18n } from "../../components/useI18n";

interface FastModeButtonProps {
  enabled: boolean;
  onToggle: () => Promise<void>;
}

export function FastModeButton({
  enabled,
  onToggle,
}: FastModeButtonProps): React.JSX.Element {
  const { t } = useI18n();
  const tooltipId = useId();
  return (
    <div className="chat-fast-wrapper">
      <button
        type="button"
        className="btn-ghost chat-fast-btn"
        aria-label={t("chat.fastMode")}
        aria-pressed={enabled}
        aria-describedby={tooltipId}
        onClick={() => {
          void onToggle().catch(() => toast.error(t("common.updateFailed")));
        }}
      >
        <Zap size={14} aria-hidden="true" />
      </button>
      <div className="chat-fast-popover" role="tooltip" id={tooltipId}>
        <div className="chat-fast-popover-head" aria-hidden="true">
          <strong>{t("chat.fastMode")}</strong>
          <span className="chat-fast-state">
            {enabled ? t("chat.fastModeEnabled") : t("chat.fastModeDisabled")}
          </span>
        </div>
        <div className="chat-fast-popover-icon" aria-hidden="true">
          <svg
            className="chat-fast-trails"
            viewBox="0 0 228 40"
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
          >
            <path
              opacity=".35"
              d="M0 27 C46 27 61 2 98 16 M130 24 C167 38 182 13 228 13"
            />
            <path
              opacity=".6"
              d="M0 13 C49 7 61 33 99 22 M129 18 C167 7 179 33 228 27"
            />
            <path
              strokeWidth="1.5"
              d="M0 23 C43 9 68 21 97 19 M131 21 C160 19 185 31 228 17"
            />
            <path opacity=".5" d="M31 31h5 M66 7h2 M160 33h2 M192 9h5" />
          </svg>
          <Zap size={23} className="chat-fast-bolt" />
        </div>
        <span>
          {enabled ? t("chat.fastModeActive") : t("chat.fastModeInactive")}
        </span>
      </div>
    </div>
  );
}
