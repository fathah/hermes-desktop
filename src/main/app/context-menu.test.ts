import { expect, it, vi } from "vitest";
import { setLocale } from "../../shared/i18n";
import { showChatContextMenu } from "./context-menu";

type Item = { role?: string; label?: string; click?: () => void };
const { build } = vi.hoisted(() => ({
  build: vi.fn((_items: Item[]) => ({ popup: vi.fn() })),
}));
vi.mock("electron", () => ({ Menu: { buildFromTemplate: build } }));

// @lat: [[main-process#App Chrome Helpers#Native message menu]]
it("offers a localized copy-message command without overriding selection or editor roles", () => {
  const send = vi.fn();
  const menu = (isEditable: boolean): Item[] => {
    showChatContextMenu(
      { webContents: { send } } as unknown as Electron.BrowserWindow,
      {
        isEditable,
        editFlags: { canCopy: false },
      } as Electron.ContextMenuParams,
    );
    return build.mock.lastCall![0];
  };
  setLocale("es");
  try {
    const bubble = menu(false);
    expect(bubble).toContainEqual({ role: "copy", enabled: false });
    bubble.find((item) => item.label === "Copiar mensaje")?.click?.();
    expect(send).toHaveBeenCalledExactlyOnceWith("context-menu-copy-message");
    const editor = menu(true);
    expect(editor.some((item) => item.label === "Copiar mensaje")).toBe(false);
    expect(editor.map((item) => item.role).filter(Boolean)).toEqual([
      "cut",
      "copy",
      "paste",
      "selectAll",
    ]);
  } finally {
    setLocale("en");
  }
});
