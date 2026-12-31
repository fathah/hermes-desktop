import { memo, useId } from "react";
import { useI18n } from "../../components/useI18n";

export interface ContextUsage {
  /** Current context occupancy = latest turn's prompt tokens. */
  used: number;
  /** Model context window in tokens. */
  window: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  /** `used` is a transcript estimate, not a provider-reported count. */
  estimated?: boolean;
}

function fmtTokens(n: number): string {
  if (n >= 1_000_000) {
    const val = (n / 1_000_000).toFixed(1);
    return `${val.endsWith(".0") ? val.slice(0, -2) : val}M`;
  }
  if (n >= 1000) {
    const val = (n / 1000).toFixed(1);
    return `${val.endsWith(".0") ? val.slice(0, -2) : val}k`;
  }
  return String(Math.round(n));
}

/**
 * Small circular gauge showing how full the model's context window is, with a
 * hover/focus tooltip breaking down tokens used and prompt-cache hits. Mirrors
 * the webui's context indicator. Auto-compress threshold is intentionally
 * omitted — the gateway doesn't expose it over the chat API.
 */
export const ContextGauge = memo(function ContextGauge({
  used,
  window: ctxWindow,
  cacheReadTokens,
  cacheWriteTokens,
  estimated = false,
}: ContextUsage): React.JSX.Element {
  const { t } = useI18n();
  const tooltipId = useId();
  const pct =
    ctxWindow > 0
      ? Math.max(0, Math.min(100, Math.round((used / ctxWindow) * 100)))
      : 0;
  const left = 100 - pct;

  // Ring geometry.
  const size = 26;
  const stroke = 3;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const filled = (pct / 100) * circumference;

  const hasCache =
    cacheReadTokens !== undefined || cacheWriteTokens !== undefined;
  const cacheHitPct =
    used > 0 && cacheReadTokens
      ? Math.min(100, Math.round((cacheReadTokens / used) * 100))
      : 0;

  return (
    <div
      className="chat-ctx-gauge"
      data-near-limit={(ctxWindow > 0 && used / ctxWindow >= 0.8) || undefined}
    >
      <div
        className="chat-ctx-ring"
        tabIndex={0}
        role="img"
        aria-label={t("chat.contextUsed", { pct, left })}
        aria-describedby={tooltipId}
      >
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          aria-hidden="true"
        >
          <circle
            className="chat-ctx-gauge-track"
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            strokeWidth={stroke}
          />
          <circle
            className="chat-ctx-gauge-fill"
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${filled} ${circumference}`}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
        </svg>
        <span className="chat-ctx-gauge-num">
          {estimated ? "~" : ""}
          {pct}
        </span>
      </div>
      <div className="chat-ctx-tooltip" id={tooltipId} role="tooltip">
        <div className="chat-ctx-row chat-ctx-title">
          <span>{t("chat.contextWindow")}</span>
          <span className="chat-ctx-left">
            {t("chat.contextLeft", { left })}
          </span>
        </div>
        <div className="chat-ctx-bar" aria-hidden="true">
          <span style={{ width: `${pct}%` }} />
        </div>
        <div className="chat-ctx-row">
          <span>
            {t("chat.contextTokens", {
              used: `${estimated ? "~" : ""}${fmtTokens(used)}`,
              total: fmtTokens(ctxWindow),
            })}
          </span>
          <span>{t("chat.contextPercent", { pct })}</span>
        </div>
        {estimated && (
          <div className="chat-ctx-note">{t("chat.contextEstimated")}</div>
        )}
        {hasCache && (
          <div className="chat-ctx-note">
            {t("chat.contextCache", {
              pct: cacheHitPct,
              read: fmtTokens(cacheReadTokens || 0),
              write: fmtTokens(cacheWriteTokens || 0),
            })}
          </div>
        )}
      </div>
    </div>
  );
});
