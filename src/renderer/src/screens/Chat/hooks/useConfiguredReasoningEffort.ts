import { useEffect, useState } from "react";
import type { ReasoningEffort } from "../../../../../shared/reasoning-effort";

type Loader = () => Promise<ReasoningEffort | undefined>;

export function useConfiguredReasoningEffort(
  enabled: boolean,
  load: Loader | undefined,
): ReasoningEffort | undefined {
  const [snapshot, setSnapshot] = useState<{
    load: Loader;
    effort: ReasoningEffort | undefined;
  }>();
  useEffect(() => {
    if (!enabled || !load) return;
    let cancelled = false;
    void load().then(
      (effort) => {
        if (!cancelled) setSnapshot({ load, effort });
      },
      () => {
        if (!cancelled) setSnapshot({ load, effort: undefined });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [enabled, load]);
  return enabled && snapshot?.load === load ? snapshot?.effort : undefined;
}
