import {
  Check,
  CircleAlert,
  Info,
  LoaderCircle,
  MessageCircleWarning,
  X,
} from "lucide-react";
import toast, { resolveValue, Toaster } from "react-hot-toast";
import { useI18n } from "./useI18n";

function DashboardFallback(): React.JSX.Element {
  const { t } = useI18n();
  return (
    <>
      <strong>{t("chat.dashboardFallbackTitle")}</strong>
      <span>{t("chat.dashboardUnavailableFallback")}</span>
    </>
  );
}

// A gateway-only connection can report the same fallback from several tabs.
export function showDashboardFallback(): void {
  toast(<DashboardFallback />, {
    id: "dashboard-unavailable-fallback",
    icon: <MessageCircleWarning size={17} />,
    duration: 8000,
  });
}

export function AppToaster(): React.JSX.Element {
  const { t } = useI18n();
  return (
    <Toaster
      position="top-right"
      containerStyle={{ top: 46 }}
      toastOptions={{ removeDelay: 160, error: { duration: 5000 } }}
    >
      {(item) => {
        const Icon = {
          error: CircleAlert,
          success: Check,
          loading: LoaderCircle,
          blank: Info,
          custom: Info,
        }[item.type];
        return (
          <div
            className="app-toast"
            data-tone={item.type}
            inert={!item.visible}
          >
            <span className="app-toast-icon" aria-hidden="true">
              {item.icon ?? <Icon size={17} />}
            </span>
            <div className="app-toast-message" {...item.ariaProps}>
              {resolveValue(item.message, item)}
            </div>
            <button
              type="button"
              className="app-toast-dismiss"
              onClick={() => toast.dismiss(item.id)}
              aria-label={t("common.dismiss")}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        );
      }}
    </Toaster>
  );
}
