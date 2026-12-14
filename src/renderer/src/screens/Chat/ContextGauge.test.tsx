import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../components/useI18n", () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>): string =>
      params ? `${key} ${JSON.stringify(params)}` : key,
  }),
}));

import { ContextGauge } from "./ContextGauge";

// @lat: [[model-context#Context popover]]
it("keeps the ring, remaining capacity, bar and cache details in sync", () => {
  const view = (used: number): React.JSX.Element => (
    <ContextGauge
      used={used}
      window={128000}
      cacheReadTokens={64000}
      cacheWriteTokens={400}
    />
  );
  const { rerender } = render(view(124500));
  const ring = screen.getByRole("img");
  const tooltip = screen.getByRole("tooltip");
  expect(ring).toHaveAttribute("aria-describedby", tooltip.id);
  expect(ring).toHaveAccessibleName(/"pct":97,"left":3/);
  expect(tooltip).toHaveTextContent('chat.contextLeft {"left":3}');
  expect(tooltip).toHaveTextContent('chat.contextPercent {"pct":97}');
  expect(tooltip).toHaveTextContent('"read":"64k","write":"400"');
  const fill = tooltip.querySelector(".chat-ctx-bar > span");
  expect(fill).toHaveStyle({ width: "97%" });
  rerender(view(130000));
  expect(fill).toHaveStyle({ width: "100%" });
  expect(tooltip).toHaveTextContent('chat.contextLeft {"left":0}');
  rerender(view(102399));
  expect(ring.closest(".chat-ctx-gauge")).not.toHaveAttribute(
    "data-near-limit",
  );
  rerender(view(102400));
  expect(ring.closest(".chat-ctx-gauge")).toHaveAttribute("data-near-limit");
});

describe("ContextGauge estimated marker", () => {
  it("marks an estimated count with ~ in the ring and the tooltip", () => {
    const { container } = render(
      <ContextGauge used={12_000} window={200_000} estimated />,
    );
    expect(container.querySelector(".chat-ctx-gauge-num")?.textContent).toBe(
      "~6",
    );
    expect(screen.getByText(/"used":"~12k"/)).toBeTruthy();
    expect(screen.getByText("chat.contextEstimated")).toBeTruthy();
  });

  it("shows an exact count without the marker", () => {
    const { container } = render(
      <ContextGauge used={12_000} window={200_000} />,
    );
    expect(container.querySelector(".chat-ctx-gauge-num")?.textContent).toBe(
      "6",
    );
    expect(screen.getByText(/"used":"12k"/)).toBeTruthy();
    expect(screen.queryByText("chat.contextEstimated")).toBeNull();
  });
});
