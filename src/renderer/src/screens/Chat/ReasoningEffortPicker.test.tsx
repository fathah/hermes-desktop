import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi, type Mock } from "vitest";
import { ReasoningEffortPicker } from "./ReasoningEffortPicker";
import { useFastMode } from "./hooks/useFastMode";
import { useReasoningEffort } from "./hooks/useReasoningEffort";

function Picker({
  effectiveReasoningEffort,
}: {
  effectiveReasoningEffort?: import("../../../../shared/reasoning-effort").ReasoningEffort;
} = {}): React.JSX.Element {
  const { reasoningEffort, setReasoningEffort, selectedReasoningEffort } =
    useReasoningEffort("work");
  const { fastMode, toggle } = useFastMode("work");
  return (
    <ReasoningEffortPicker
      value={
        selectedReasoningEffort ?? effectiveReasoningEffort ?? reasoningEffort
      }
      onChange={setReasoningEffort}
      fastMode={fastMode}
      onToggleFastMode={toggle}
    />
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

async function openPicker(): Promise<{
  trigger: HTMLElement;
  track: HTMLElement;
  save: Mock;
  pointer: (type: string, clientX: number, pointerId?: number) => void;
}> {
  const save = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("hermesAPI", {
    getConfig: vi.fn().mockResolvedValue("auto"),
    setConfig: save,
  });
  await act(async () => {
    render(<Picker />);
  });
  const trigger = screen.getByRole("button");
  fireEvent.click(trigger);
  const track = screen.getByRole("slider", { name: "Reasoning Level" });
  const travel = track.querySelector(".chat-effort-travel")!;
  vi.spyOn(travel, "getBoundingClientRect").mockReturnValue(
    new DOMRect(10, 0, 200, 24),
  );
  // jsdom lacks native pointer events and capture.
  track.setPointerCapture = vi.fn();
  function pointer(type: string, clientX: number, pointerId = 1): void {
    const event = new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX,
    });
    fireEvent(
      track,
      Object.assign(event, { pointerId, isPrimary: pointerId === 1 }),
    );
  }
  return { trigger, track, pointer, save };
}

// @lat: [[reasoning-effort#Fast Mode in the header]]
it("toggles Fast Mode inside the dialog without changing the reasoning level", async () => {
  const { trigger, track, save } = await openPicker();
  const dialog = screen.getByRole("dialog", { name: "Reasoning Level" });
  const bolt = within(dialog).getByRole("button", {
    name: "Fast Mode",
    pressed: false,
  });
  bolt.focus();
  await act(async () => {
    fireEvent.click(bolt);
  });
  expect(save).toHaveBeenCalledExactlyOnceWith(
    "agent.service_tier",
    "fast",
    "work",
  );
  expect(track).toHaveAttribute("aria-valuetext", "Auto");
  expect(bolt).toHaveFocus();
  expect(bolt).toHaveAttribute("aria-pressed", "true");

  fireEvent.keyDown(bolt, { key: "Escape" });
  expect(screen.queryByRole("button", { name: "Fast Mode" })).toBeNull();
  expect(trigger).toHaveFocus();
  fireEvent.click(trigger);
  expect(
    screen.getByRole("button", { name: "Fast Mode", pressed: true }),
  ).toBeVisible();
});

// @lat: [[reasoning-effort#Slider interaction]]
it("tracks fractional positions within one level and settles exactly on release", async () => {
  const { track, pointer, save } = await openPicker();
  const travel = track.querySelector<HTMLElement>(".chat-effort-travel")!;
  const fraction = (): number =>
    Number(travel.style.getPropertyValue("--effort-frac"));

  pointer("pointerdown", 99);
  pointer("pointermove", 98);
  await waitFor(() => expect(fraction()).toBeCloseTo(0.44, 4));
  pointer("pointermove", 106);
  await waitFor(() => expect(fraction()).toBeCloseTo(0.48, 4));
  expect(track).toHaveAttribute("aria-valuetext", "Medium");
  pointer("pointerup", 106);
  await waitFor(() => expect(fraction()).toBeCloseTo(0.5, 5));
  expect(save).toHaveBeenCalledExactlyOnceWith(
    "agent.reasoning_effort",
    "medium",
    "work",
  );
});

// @lat: [[reasoning-effort#Drag ownership and cancellation]]
it.each(["pointercancel", "lostpointercapture"])(
  "saves only crossed levels and stops tracking after %s",
  async (end) => {
    const { track, pointer, save } = await openPicker();
    pointer("pointerdown", 55);
    expect(track.setPointerCapture).toHaveBeenCalledWith(1);
    pointer("pointermove", 48);
    pointer("pointerdown", 210, 2);
    pointer("pointermove", 190, 2);
    pointer("pointerup", 190, 2);
    pointer("pointermove", 77);
    pointer("pointermove", 79);
    pointer(end, 79);
    pointer("pointermove", 250);
    expect(save.mock.calls.map(([, value]) => value)).toEqual([
      "minimal",
      "low",
    ]);
    expect(track).toHaveAttribute("aria-valuenow", "3");
    pointer("pointerdown", 240);
    pointer("pointerup", 240);
    fireEvent.click(track, { clientX: 240 });
    pointer("pointermove", 10);
    expect(save).toHaveBeenCalledTimes(3);
    expect(track).toHaveAttribute("aria-valuetext", "Ultra");
  },
);

// @lat: [[reasoning-effort#Keyboard and direction]]
it("mirrors horizontal input in RTL, clamps levels and returns focus on Escape", async () => {
  const { track, pointer, trigger, save } = await openPicker();
  expect(track).toHaveFocus();
  track.style.direction = "rtl";
  pointer("pointerdown", 110);
  pointer("pointerup", 110);
  expect(track).toHaveAttribute("aria-valuetext", "Medium");
  for (const [key, level] of [
    ["ArrowRight", "Low"],
    ["ArrowLeft", "Medium"],
    ["ArrowUp", "High"],
    ["ArrowDown", "Medium"],
    ["Home", "Off"],
    ["ArrowDown", "Off"],
    ["End", "Ultra"],
    ["ArrowUp", "Ultra"],
  ]) {
    fireEvent.keyDown(track, { key });
    expect(track).toHaveAttribute("aria-valuetext", level);
  }
  expect(save).toHaveBeenCalledTimes(7);
  fireEvent.keyDown(track, { key: "Escape" });
  expect(screen.queryByRole("slider")).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
});

// @lat: [[reasoning-effort#Retry after a refused save]]
it("allows retrying the same level after rollback without reopening the picker", async () => {
  const { track, save } = await openPicker();
  save.mockRejectedValueOnce(new Error("refused"));
  fireEvent.keyDown(track, { key: "ArrowRight" });
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(track).toHaveAttribute("aria-valuetext", "Auto");
  fireEvent.keyDown(track, { key: "ArrowRight" });
  await waitFor(() =>
    expect(screen.queryByRole("alert")).not.toBeInTheDocument(),
  );
  expect(track).toHaveAttribute("aria-valuetext", "Minimal");
  expect(save).toHaveBeenCalledTimes(2);
});

// @lat: [[reasoning-effort#Rollback while dragging]]
it("does not retry a failed save on each pixel of the same drag", async () => {
  const { pointer, save, track } = await openPicker();
  save.mockRejectedValueOnce(new Error("refused"));
  pointer("pointerdown", 99);
  expect(await screen.findByRole("alert")).toBeVisible();
  pointer("pointermove", 98);
  pointer("pointermove", 100);
  pointer("pointerup", 100);
  expect(save).toHaveBeenCalledTimes(1);
  expect(track).toHaveAttribute("aria-valuetext", "Auto");
  pointer("pointerdown", 99);
  pointer("pointerup", 99);
  expect(save).toHaveBeenCalledTimes(2);
  expect(track).toHaveAttribute("aria-valuetext", "Medium");
});

// @lat: [[reasoning-effort#Thinking and extended levels]]
it("saves Off at zero, then Auto and each distinct level through Ultra", async () => {
  const { track, save, trigger, pointer } = await openPicker();
  expect(screen.queryByRole("switch")).toBeNull();
  pointer("pointerdown", 10);
  pointer("pointerup", 10);
  expect(trigger).toHaveTextContent("Off");
  expect(track).toHaveAttribute("aria-valuenow", "0");
  expect(track).toHaveAttribute("aria-valuetext", "Off");
  fireEvent.keyDown(track, { key: "Escape" });
  fireEvent.click(trigger);
  const reopened = screen.getByRole("slider");
  expect(reopened).toHaveFocus();
  for (const label of [
    "Auto",
    "Minimal",
    "Low",
    "Medium",
    "High",
    "Extra High",
    "Max",
    "Ultra",
  ]) {
    fireEvent.keyDown(reopened, { key: "ArrowRight" });
    expect(reopened).toHaveAttribute("aria-valuetext", label);
  }
  expect(trigger).toHaveTextContent("Ultra");
  expect(save.mock.calls.map(([, value]) => value)).toEqual([
    "none",
    "auto",
    "minimal",
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
    "ultra",
  ]);
});

it("reflects backend reasoning without persisting an implicit selection", async () => {
  const save = vi.fn().mockResolvedValue(undefined);

  vi.stubGlobal("hermesAPI", {
    getConfig: vi.fn().mockResolvedValue("high"),
    setConfig: save,
  });

  const { rerender } = render(<Picker effectiveReasoningEffort="low" />);

  await act(async () => {});

  expect(screen.getByRole("button")).toHaveTextContent("Low");

  rerender(<Picker effectiveReasoningEffort="none" />);

  expect(screen.getByRole("button")).toHaveTextContent("Off");
  expect(save).not.toHaveBeenCalled();
});

it("preserves explicit reasoning while backend confirmation is pending", async () => {
  const save = vi.fn().mockResolvedValue(undefined);

  vi.stubGlobal("hermesAPI", {
    getConfig: vi.fn().mockResolvedValue("medium"),
    setConfig: save,
  });

  const { rerender } = render(<Picker effectiveReasoningEffort="low" />);

  await act(async () => {});

  const trigger = screen.getByRole("button");
  expect(trigger).toHaveTextContent("Low");

  fireEvent.click(trigger);
  const track = screen.getByRole("slider");

  await act(async () => {
    fireEvent.keyDown(track, { key: "ArrowUp" });
  });

  await act(async () => {
    fireEvent.keyDown(track, { key: "ArrowUp" });
  });

  expect(trigger).toHaveTextContent("High");

  rerender(<Picker effectiveReasoningEffort="medium" />);
  expect(trigger).toHaveTextContent("High");

  rerender(<Picker effectiveReasoningEffort="high" />);
  expect(trigger).toHaveTextContent("High");

  expect(save.mock.calls.map(([, value]) => value)).toEqual(["medium", "high"]);
});
