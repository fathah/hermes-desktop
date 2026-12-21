import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import toast from "react-hot-toast";
import { afterEach, expect, it, vi } from "vitest";
import { AppToaster, showDashboardFallback } from "./AppToaster";

afterEach(() => {
  act(() => toast.remove());
  vi.unstubAllGlobals();
});

// @lat: [[window-chrome#Chat fallback notice]]
it("deduplicates the fallback, preserves focus and dismisses only the selected toast", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  render(
    <>
      <textarea aria-label="Draft" />
      <AppToaster />
    </>,
  );
  const draft = screen.getByRole("textbox");
  draft.focus();
  act(() => {
    showDashboardFallback();
    showDashboardFallback();
    toast.error("Could not save changes.");
  });
  expect(draft).toHaveFocus();
  const title = screen.getByText("Using basic chat");
  const status = title.closest('[role="status"]');
  expect(status).toHaveAttribute("aria-live", "polite");
  expect(status).toHaveTextContent(
    "Profile switching and chat history are limited.",
  );
  expect(screen.getAllByRole("button", { name: "Dismiss" })).toHaveLength(2);
  fireEvent.click(title.closest(".app-toast")!.querySelector("button")!);
  await waitFor(() => expect(title).not.toBeInTheDocument());
  expect(screen.getByText("Could not save changes.")).toBeVisible();
});
