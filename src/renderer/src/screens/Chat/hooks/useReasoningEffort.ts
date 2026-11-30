import { useCallback, useEffect, useRef, useState } from "react";

export type ReasoningEffort =
  | "auto"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh";

export const DEFAULT_REASONING_EFFORT: ReasoningEffort = "auto";

export function normalizeReasoningEffort(value: unknown): ReasoningEffort {
  return value === "auto" ||
    value === "minimal" ||
    value === "low" ||
    value === "medium" ||
    value === "high" ||
    value === "xhigh"
    ? value
    : DEFAULT_REASONING_EFFORT;
}

interface UseReasoningEffortResult {
  reasoningEffort: ReasoningEffort;
  setReasoningEffort: (next: ReasoningEffort) => Promise<void>;
}

export function useReasoningEffort(profile?: string): UseReasoningEffortResult {
  const [reasoningEffort, setReasoningEffortState] = useState<ReasoningEffort>(
    DEFAULT_REASONING_EFFORT,
  );
  const reasoningEffortRef = useRef<ReasoningEffort | null>(null);

  const revisionRef = useRef(0);
  const lifetimeRef = useRef<{
    active: boolean;
    initialRead: Promise<ReasoningEffort> | null;
  }>({ active: false, initialRead: null });
  const updateEffort = useCallback((next: ReasoningEffort | null): void => {
    reasoningEffortRef.current = next;
    setReasoningEffortState(next ?? DEFAULT_REASONING_EFFORT);
  }, []);

  useEffect(() => {
    const initialRead = window.hermesAPI
      .getConfig("agent.reasoning_effort", profile)
      .then(normalizeReasoningEffort, () => DEFAULT_REASONING_EFFORT);
    const lifetime: typeof lifetimeRef.current = { active: true, initialRead };
    lifetimeRef.current = lifetime;
    const revision = ++revisionRef.current;
    updateEffort(null);
    void initialRead.then((next) => {
      if (lifetime.active && revision === revisionRef.current) {
        lifetime.initialRead = null;
        updateEffort(next);
      }
    });

    return (): void => {
      lifetime.active = false;
    };
  }, [profile, updateEffort]);

  const setReasoningEffort = useCallback(
    async (next: ReasoningEffort): Promise<void> => {
      const previous = reasoningEffortRef.current;
      const lifetime = lifetimeRef.current;
      const revision = ++revisionRef.current;
      updateEffort(next);

      try {
        await window.hermesAPI.setConfig(
          "agent.reasoning_effort",
          next,
          profile,
        );
        lifetime.initialRead = null;
      } catch (error) {
        if (lifetime.active && revision === revisionRef.current) {
          updateEffort(previous);
          // A null previous value is the placeholder shown before loading.
          // Restore it from the initial read once the saved effort is known.
          if (previous === null) {
            void lifetime.initialRead?.then((saved) => {
              if (lifetime.active && revision === revisionRef.current) {
                lifetime.initialRead = null;
                updateEffort(saved);
              }
            });
          }
        }
        throw error;
      }
    },
    [profile, updateEffort],
  );

  return { reasoningEffort, setReasoningEffort };
}
