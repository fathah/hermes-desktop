import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { FolderControls } from "./AttachmentMenu";
import { ChatInput } from "./ChatInput";

vi.mock("border-beam", () => ({ BorderBeam: () => null }));

afterEach(() => {
  vi.unstubAllGlobals();
});

function composer(isLoading = false): {
  add: HTMLElement;
  folder: FolderControls;
  list: ReturnType<typeof vi.fn>;
  input: HTMLInputElement;
  update: (loading: boolean, path?: string) => void;
} {
  const list = vi.fn().mockResolvedValue(["/work/Project"]);
  vi.stubGlobal("hermesAPI", { listRecentSessionContextFolders: list });
  const folder = {
    contextFolder: null,
    worktreeVisible: false,
    onPickFolder: vi.fn(),
    onSelectRecentFolder: vi.fn(),
    onClearFolder: vi.fn(),
    onToggleWorktree: vi.fn(),
  };
  const view = (
    loading: boolean,
    path: string | null = null,
  ): React.JSX.Element => (
    <ChatInput
      isLoading={loading}
      hasSession
      folder={{ ...folder, contextFolder: path }}
      onSubmit={vi.fn()}
      onQuickAsk={vi.fn()}
      onAbort={vi.fn()}
    />
  );
  const { container, rerender } = render(view(isLoading));
  const input =
    container.querySelector<HTMLInputElement>('input[type="file"]')!;
  const add = screen.getByRole("button", { name: "Add" });
  return {
    add,
    folder,
    list,
    input,
    update: (loading: boolean, path?: string) => rerender(view(loading, path)),
  };
}

// @lat: [[chat-input#Add menu#File selection and dismissal]]
it("opens two actions above the draft and only launches the file input on selection", () => {
  const { add, input, list } = composer();
  const pick = vi.spyOn(input, "click");
  const draft = screen.getByRole("textbox");
  fireEvent.change(draft, { target: { value: "Keep this draft" } });
  expect(screen.queryByText("Choose Folder")).toBeNull();
  expect(add.closest(".chat-input-toolbar")?.querySelector("button")).toBe(add);
  fireEvent.click(add);
  const items = screen.getAllByRole("menuitem");
  expect(items.map((item) => item.textContent)).toEqual([
    "Attach Files",
    "Folder",
  ]);
  expect(items[0]).toHaveFocus();
  fireEvent.keyDown(items[0], { key: "ArrowDown" });
  expect(items[1]).toHaveFocus();
  fireEvent.keyDown(items[1], { key: "Escape" });
  expect(add).toHaveFocus();
  expect(add).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(add);
  fireEvent.mouseDown(draft);
  expect(screen.queryByRole("menu")).toBeNull();
  expect(pick).not.toHaveBeenCalled();
  fireEvent.click(add);
  fireEvent.click(screen.getByRole("menuitem", { name: "Attach Files" }));
  expect(pick).toHaveBeenCalledOnce();
  expect(input).toHaveAttribute("multiple");
  expect(screen.queryByRole("menu")).toBeNull();
  expect(draft).toHaveValue("Keep this draft");
  expect(list).not.toHaveBeenCalled();
});

// @lat: [[chat-input#Add menu#Folder access during replies]]
it("keeps folder actions usable during a reply and restores file access without stealing focus", async () => {
  const { add, folder, list, update } = composer(true);
  fireEvent.click(add);
  const files = screen.getByRole("menuitem", { name: "Attach Files" });
  const folders = screen.getByRole("menuitem", { name: "Folder" });
  expect(files).toBeDisabled();
  expect(folders).toHaveFocus();
  update(false);
  expect(folders).toHaveFocus();
  expect(files).toBeEnabled();
  fireEvent.click(folders);
  fireEvent.click(
    await screen.findByRole("menuitemradio", { name: "Project" }),
  );
  expect(folder.onSelectRecentFolder).toHaveBeenCalledWith("/work/Project");
  expect(screen.queryByRole("menu")).toBeNull();
  update(false, "/work/Project");
  fireEvent.click(screen.getByRole("button", { name: "Project" }));
  expect(
    await screen.findByRole("menuitemradio", { checked: true }),
  ).toHaveAttribute("title", "/work/Project");
  fireEvent.click(screen.getByRole("menuitem", { name: "Back" }));
  list.mockRejectedValueOnce(new Error("Unavailable"));
  fireEvent.click(screen.getByRole("menuitem", { name: "Folder" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Open folder..." }));
  expect(folder.onPickFolder).toHaveBeenCalledOnce();
  expect(screen.queryByRole("menu")).toBeNull();
  fireEvent.click(screen.getByTitle("Show file explorer"));
  expect(folder.onToggleWorktree).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByTitle("Remove context folder"));
  expect(folder.onClearFolder).toHaveBeenCalledOnce();
});
