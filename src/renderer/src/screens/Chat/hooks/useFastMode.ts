import { useCallback, useEffect, useRef, useState } from "react";

interface UseFastModeResult {
  fastMode: boolean;
  toggle: () => Promise<void>;
  /** Set fast mode without round-tripping through config (still persists). */
  set: (next: boolean) => Promise<void>;
}

interface FastModeScope {
  profile: string | undefined;
  latest: number;
  pending: boolean;
  savedRevision: number;
  saved: boolean;
}

function isFastTier(val: unknown): boolean {
  return val === "fast" || val === "priority";
}

export function useFastMode(profile?: string): UseFastModeResult {
  const [fastMode, setFastMode] = useState(false);

  const scopeRef = useRef<FastModeScope | null>(null);
  useEffect(() => {
    const scope: FastModeScope = {
      profile,
      latest: 0,
      pending: false,
      savedRevision: 0,
      saved: false,
    };
    scopeRef.current = scope;
    setFastMode(false);
    void window.hermesAPI
      .getConfig("agent.service_tier", profile)
      .then(isFastTier, () => false)
      .then((saved) => {
        if (scopeRef.current !== scope || scope.savedRevision > 0) return;
        scope.saved = saved;
        if (!scope.pending) setFastMode(saved);
      });
    return (): void => {
      scopeRef.current = null;
    };
  }, [profile]);

  const set = useCallback(
    async (next: boolean): Promise<void> => {
      const scope = scopeRef.current;
      if (!scope || scope.profile !== profile) return;
      const revision = ++scope.latest;
      scope.pending = true;
      setFastMode(next);
      try {
        await window.hermesAPI.setConfig(
          "agent.service_tier",
          next ? "fast" : "normal",
          profile,
        );
        // An earlier successful write can supply the fallback for a later one.
        if (revision > scope.savedRevision) {
          scope.savedRevision = revision;
          scope.saved = next;
        }
      } finally {
        if (revision === scope.latest) scope.pending = false;
        if (scopeRef.current === scope && !scope.pending)
          setFastMode(scope.saved);
      }
    },
    [profile],
  );

  const toggle = useCallback(async (): Promise<void> => {
    await set(!fastMode);
  }, [fastMode, set]);

  return { fastMode, toggle, set };
}
