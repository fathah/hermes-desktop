import { useCallback, useEffect, useRef, useState } from "react";
import { LockKeyhole } from "lucide-react";
import type { WorldAccess as Access } from "../../../../shared/world";
import HermesAccountModal from "../../components/HermesAccountModal";
import { useI18n } from "../../components/useI18n";
import World from "./World";

export default function WorldAccess({
  visible,
}: {
  visible: boolean;
}): React.JSX.Element | null {
  const { t } = useI18n();
  const [access, setAccess] = useState<Access | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(false);
  const [signIn, setSignIn] = useState(false);
  const request = useRef<symbol | null>(null);

  const load = useCallback(async (showLoading = true): Promise<void> => {
    if (request.current !== null) return;
    const id = Symbol();
    request.current = id;
    if (showLoading) setBusy(true);
    setError(false);
    try {
      const next = await window.hermesAPI.worldAccess();
      if (id === request.current) setAccess(next);
    } catch {
      if (id !== request.current) return;
      setAccess(null);
      setError(true);
    } finally {
      if (id === request.current) {
        request.current = null;
        setBusy(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!visible) {
      setBusy(true);
      setSignIn(false);
      return;
    }
    void load();
    return () => {
      request.current = null;
    };
  }, [load, visible]);

  useEffect(() => {
    if (!visible || access?.state !== "signed-in") return;
    return window.hermesAPI.onWorldSessionRequired(() => void load(false));
  }, [access?.state, load, visible]);

  if (access?.state === "signed-in") {
    return <World visible={visible && !busy} manageAgents />;
  }
  if (!visible) return null;

  const signedOut = !busy && access?.state === "signed-out";

  return (
    <section
      className="world-screen world-access"
      aria-label={t("navigation.world")}
    >
      <div className="world-access-card">
        <span className="world-access-icon" aria-hidden="true">
          <LockKeyhole size={20} />
        </span>
        <div>
          <h1>{t("navigation.worldAccess.title")}</h1>
          {busy && <p role="status">{t("navigation.worldAccess.loading")}</p>}
          {signedOut && <p>{t("navigation.worldAccess.signInHint")}</p>}
          {error && (
            <p role="alert">{t("navigation.worldAccess.unavailable")}</p>
          )}
        </div>
        {signedOut && (
          <button type="button" onClick={() => setSignIn(true)}>
            {t("navigation.worldAccess.signIn")}
          </button>
        )}
        {error && (
          <button type="button" onClick={() => void load()}>
            {t("common.retry")}
          </button>
        )}
      </div>
      {signIn && (
        <HermesAccountModal
          onClose={() => setSignIn(false)}
          onSignedIn={() => {
            setSignIn(false);
            void load();
          }}
        />
      )}
    </section>
  );
}
