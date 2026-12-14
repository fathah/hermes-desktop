import { useState } from "react";
import { Inbox, RefreshCw } from "lucide-react";
import { useI18n } from "../../components/useI18n";
import type { ScheduleInboxItem, useScheduleInbox } from "./useScheduleInbox";

interface ScheduleInboxProps {
  onReview?: () => void;
  inbox: ReturnType<typeof useScheduleInbox>;
  openSession: (sessionId: string) => Promise<boolean>;
}

export function ScheduleInbox({
  onReview,
  inbox,
  openSession,
}: ScheduleInboxProps): React.JSX.Element {
  const { t, locale } = useI18n();
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState(false);

  async function open(item: ScheduleInboxItem): Promise<void> {
    if (item.running || opening) return;
    setOpening(true);
    setOpenError(false);
    try {
      if (await openSession(item.session_id)) await inbox.actions?.read(item);
    } catch {
      setOpenError(true);
    } finally {
      setOpening(false);
    }
  }

  return (
    <section className="schedules-container">
      <div className="schedules-header">
        <div>
          <h1 className="schedules-title">{t("navigation.inbox")}</h1>
          <p className="schedules-subtitle">{t("schedules.inbox.subtitle")}</p>
        </div>
        <div className="schedules-header-actions">
          {onReview && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onReview}
            >
              {t("schedules.review.title")}
            </button>
          )}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => inbox.actions?.refresh()}
            aria-label={t("schedules.refresh")}
            title={t("schedules.refresh")}
          >
            <RefreshCw size={16} />
          </button>
        </div>
      </div>
      {(!inbox.available || inbox.error || openError) && (
        <p className="schedule-inbox-error" role="status">
          {t(
            openError
              ? "schedules.inbox.openFailed"
              : inbox.error
                ? "schedules.inbox.loadFailed"
                : "schedules.inbox.unavailable",
          )}
        </p>
      )}
      {inbox.available && inbox.items.length === 0 && (
        <div className="schedules-empty">
          <Inbox size={24} />
          <p>{t("schedules.inbox.empty")}</p>
        </div>
      )}
      {inbox.items.length > 0 && (
        <ul className="schedule-inbox-list">
          {inbox.items.map((item) => (
            <li key={item.session_id}>
              <button
                type="button"
                className="schedule-inbox-item"
                disabled={item.running || opening}
                onClick={() => void open(item)}
              >
                <span className="schedule-inbox-item-title">
                  <span>{item.job_name || item.job_id}</span>
                  {item.unread && <small>{t("schedules.inbox.unread")}</small>}
                  {item.running && (
                    <small>{t("schedules.inbox.running")}</small>
                  )}
                  <time
                    dateTime={new Date(item.delivered_at * 1000).toISOString()}
                  >
                    {new Date(item.delivered_at * 1000).toLocaleString(locale)}
                  </time>
                </span>
                {item.preview && (
                  <span className="schedule-inbox-preview">{item.preview}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
