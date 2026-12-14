import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { SelectMenu } from "../common/SelectMenu";
import { AppModal, AppModalTitle, type AppModalProps } from "./AppModal";

function SettingsDialog({
  onCloseAutoFocus,
  onDismiss,
  onSelect = () => {},
}: Pick<AppModalProps, "onCloseAutoFocus"> & {
  onDismiss?: () => void;
  onSelect?: (value: string) => void;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Settings</button>
      <AppModal
        open={open}
        onOpenChange={(next) => {
          if (!next) onDismiss?.();
          setOpen(next);
        }}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <AppModalTitle>Settings</AppModalTitle>
        <button onClick={() => setOpen(false)}>Close</button>
        <SelectMenu
          label="Language"
          value="en"
          options={[
            { value: "en", label: "English" },
            { value: "be", label: "Беларуская" },
          ]}
          onSelect={onSelect}
        />
      </AppModal>
    </>
  );
}

function openSettings(): HTMLElement {
  const opener = screen.getByRole("button", { name: "Settings" });
  opener.focus();
  fireEvent.click(opener);
  expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
  return opener;
}

describe("AppModal keyboard dismissal", () => {
  // @lat: [[sidebar-navigation#Profile detail modal#Shared modal shell#Return focus after dismissal]]
  it("returns focus to the opener after the dialog exits", async () => {
    render(<SettingsDialog />);
    const opener = openSettings();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(opener).toHaveFocus());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("respects a nested dialog's explicit focus destination", async () => {
    const onCloseAutoFocus = vi.fn((event: Event) => event.preventDefault());
    render(<SettingsDialog onCloseAutoFocus={onCloseAutoFocus} />);
    const opener = openSettings();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(onCloseAutoFocus).toHaveBeenCalledOnce());
    expect(opener).not.toHaveFocus();
  });

  // @lat: [[settings-select-menu#Escape inside a modal]]
  it("closes just the picker on first Escape, then the dialog on second Escape", async () => {
    const onSelect = vi.fn();
    const onDismiss = vi.fn();
    render(<SettingsDialog onSelect={onSelect} onDismiss={onDismiss} />);
    const opener = openSettings();
    const trigger = screen.getByRole("button", { name: "Language" });
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const selected = screen.getByRole("option", { name: "English" });
    expect(selected).toHaveFocus();
    fireEvent.keyDown(selected, { key: "ArrowDown" });
    const next = screen.getByRole("option", { name: "Беларуская" });
    expect(next).toHaveFocus();
    fireEvent.keyDown(next, { key: "Escape" });
    expect(onDismiss).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    fireEvent.keyDown(trigger, { key: "Escape" });
    expect(onDismiss).toHaveBeenCalledOnce();
    await waitFor(() => expect(opener).toHaveFocus());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
