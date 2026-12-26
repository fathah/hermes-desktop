import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { ReasoningEffort } from "../../../../../shared/reasoning-effort";
import { useConfiguredReasoningEffort } from "./useConfiguredReasoningEffort";

it("ignores a late response after switching models", async () => {
  let resolveOld!: (value: ReasoningEffort) => void;
  const old = vi.fn(
    () =>
      new Promise<ReasoningEffort>((resolve) => {
        resolveOld = resolve;
      }),
  );
  const next = vi.fn(async (): Promise<ReasoningEffort> => "medium");
  const { result, rerender } = renderHook(
    ({ load }) => useConfiguredReasoningEffort(true, load),
    {
      initialProps: { load: old as () => Promise<ReasoningEffort | undefined> },
    },
  );
  rerender({ load: next });
  await waitFor(() => expect(result.current).toBe("medium"));
  await act(async () => resolveOld("low"));
  expect(result.current).toBe("medium");
});

it("clears metadata when disabled and tolerates unavailable metadata", async () => {
  const load = vi.fn(async (): Promise<ReasoningEffort> => "none");
  const { result, rerender } = renderHook(
    ({ enabled, loader }) => useConfiguredReasoningEffort(enabled, loader),
    {
      initialProps: {
        enabled: true,
        loader: load as () => Promise<ReasoningEffort | undefined>,
      },
    },
  );
  await waitFor(() => expect(result.current).toBe("none"));
  rerender({ enabled: false, loader: load });
  expect(result.current).toBeUndefined();
  rerender({
    enabled: true,
    loader: async () => {
      throw new Error("unavailable");
    },
  });
  await act(async () => {});
  expect(result.current).toBeUndefined();
});
