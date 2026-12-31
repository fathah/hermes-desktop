import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import toast from "react-hot-toast";
import { afterEach, expect, it, vi } from "vitest";
import { FastModeButton } from "./FastModeButton";
import { useFastMode } from "./hooks/useFastMode";

vi.mock("react-hot-toast", () => ({ default: { error: vi.fn() } }));

function Toggle(): React.JSX.Element {
  const { fastMode, toggle } = useFastMode("work");
  return <FastModeButton enabled={fastMode} onToggle={toggle} />;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

// @lat: [[window-chrome#Fast Mode tooltip]]
it("reports the saved state, keeps focus after a refusal and lets the user retry", async () => {
  const save = vi
    .fn()
    .mockRejectedValueOnce(new Error("refused"))
    .mockResolvedValue(undefined);
  vi.stubGlobal("hermesAPI", {
    getConfig: vi.fn().mockResolvedValue("normal"),
    setConfig: save,
  });
  await act(async () => {
    render(<Toggle />);
  });
  const button = screen.getByRole("button", {
    name: "Fast Mode",
    pressed: false,
  });
  const tooltip = screen.getByRole("tooltip");
  expect(button).toHaveAttribute("aria-describedby", tooltip.id);
  expect(tooltip).toHaveTextContent("Off");
  expect(button).toHaveAccessibleDescription(/OpenAI and Anthropic/);

  button.focus();
  fireEvent.click(button);
  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledExactlyOnceWith("Update failed"),
  );
  expect(button).toHaveFocus();
  expect(button).toHaveAttribute("aria-pressed", "false");
  expect(tooltip).toHaveTextContent("Off");

  await act(async () => {
    fireEvent.click(button);
  });
  expect(button).toHaveAttribute("aria-pressed", "true");
  expect(tooltip).toHaveTextContent("On");
  expect(button).toHaveAccessibleDescription(
    /Faster replies on supported models/,
  );
  expect(save).toHaveBeenCalledTimes(2);
  expect(save).toHaveBeenLastCalledWith("agent.service_tier", "fast", "work");
});
