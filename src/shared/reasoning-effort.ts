export const REASONING_LEVELS = [
  "none",
  "auto",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
] as const;
export type ReasoningEffort = (typeof REASONING_LEVELS)[number];

export const DEFAULT_REASONING_EFFORT: ReasoningEffort = "auto";

export function normalizeReasoningEffort(value: unknown): ReasoningEffort {
  const effort = typeof value === "string" ? value.trim().toLowerCase() : value;
  if (effort === false || effort === "false" || effort === "disabled")
    return "none";
  return (
    REASONING_LEVELS.find((level) => level === effort) ??
    DEFAULT_REASONING_EFFORT
  );
}
