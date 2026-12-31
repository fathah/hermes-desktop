import { useCallback, useEffect, useRef, useState } from "react";
import {
  DEFAULT_REASONING_EFFORT,
  normalizeReasoningEffort,
  type ReasoningEffort,
} from "../../../../../shared/reasoning-effort";

interface UseReasoningEffortResult {
  reasoningEffort: ReasoningEffort;
  /** Only an explicit choice in this chat may override a resumed conversation. */
  selectedReasoningEffort?: ReasoningEffort;
  setReasoningEffort: (next: ReasoningEffort) => Promise<void>;
}

interface ReasoningEffortLifetime {
  profile: string | undefined;
  latestRevision: number;
  latestSavePending: boolean;
  savedRevision: number;
  savedEffort: ReasoningEffort;
}

export function useReasoningEffort(profile?: string): UseReasoningEffortResult {
  const [reasoningEffort, setReasoningEffortState] = useState<ReasoningEffort>(
    DEFAULT_REASONING_EFFORT,
  );
  const [selectedReasoningEffort, setSelected] = useState<ReasoningEffort>();
  const lifetimeRef = useRef<ReasoningEffortLifetime | null>(null);

  useEffect(() => {
    const lifetime: ReasoningEffortLifetime = {
      profile,
      latestRevision: 0,
      latestSavePending: false,
      savedRevision: 0,
      savedEffort: DEFAULT_REASONING_EFFORT,
    };
    lifetimeRef.current = lifetime;
    setSelected(undefined);
    setReasoningEffortState(DEFAULT_REASONING_EFFORT);

    void window.hermesAPI
      .getConfig("agent.reasoning_effort", profile)
      .then(normalizeReasoningEffort, () => DEFAULT_REASONING_EFFORT)
      .then((saved) => {
        if (lifetimeRef.current !== lifetime || lifetime.savedRevision > 0) {
          return;
        }
        lifetime.savedEffort = saved;
        if (!lifetime.latestSavePending) setReasoningEffortState(saved);
      });

    return (): void => {
      lifetimeRef.current = null;
    };
  }, [profile]);

  const setReasoningEffort = useCallback(
    async (next: ReasoningEffort): Promise<void> => {
      const lifetime = lifetimeRef.current;
      if (!lifetime || lifetime.profile !== profile) return;

      const revision = ++lifetime.latestRevision;
      lifetime.latestSavePending = true;
      setReasoningEffortState(next);
      setSelected(next);

      try {
        await window.hermesAPI.setConfig(
          "agent.reasoning_effort",
          next,
          profile,
        );
      } catch (error) {
        if (
          lifetimeRef.current === lifetime &&
          revision === lifetime.latestRevision
        ) {
          lifetime.latestSavePending = false;
          setReasoningEffortState(lifetime.savedEffort);
          setSelected(
            lifetime.savedRevision ? lifetime.savedEffort : undefined,
          );
        }
        throw error;
      }

      if (
        lifetimeRef.current !== lifetime ||
        revision <= lifetime.savedRevision
      ) {
        return;
      }
      // Acknowledged saves can become the fallback while a newer choice is pending.
      lifetime.savedRevision = revision;
      lifetime.savedEffort = next;
      if (revision === lifetime.latestRevision)
        lifetime.latestSavePending = false;
      if (!lifetime.latestSavePending) {
        setReasoningEffortState(next);
        setSelected(next);
      }
    },
    [profile],
  );

  return { reasoningEffort, setReasoningEffort, selectedReasoningEffort };
}
