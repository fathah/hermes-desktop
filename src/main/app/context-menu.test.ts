import { expect, it, vi } from "vitest";
import { setLocale } from "../../shared/i18n";
import { showChatContextMenu, showTabContextMenu } from "./context-menu";

type Item = {
  role?: string;
  label?: string;
  enabled?: boolean;
  click?: () => void;
};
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

// @lat: [[main-process#App Chrome Helpers#Native tab menu]]
it("reports the chosen tab action, or null when the menu is dismissed", async () => {
  const open = (
    hasOtherTabs: boolean,
  ): { choice: Promise<unknown>; items: Item[]; close: () => void } => {
    const choice = showTabContextMenu(
      {} as Electron.BrowserWindow,
      hasOtherTabs,
    );
    const { popup } = build.mock.results.at(-1)!.value;
    return {
      choice,
      items: build.mock.lastCall![0],
      close: popup.mock.lastCall![0].callback,
    };
  };
  setLocale("es");
  try {
    for (const [label, action] of [
      ["Cerrar pestaña", "close"],
      ["Cerrar otras pestañas", "closeOthers"],
      ["Cerrar todas las pestañas", "closeAll"],
    ]) {
      const { choice, items, close } = open(true);
      items.find((item) => item.label === label)?.click?.();
      close();
      await expect(choice).resolves.toBe(action);
    }
    const { choice, items, close } = open(false);
    expect(
      items.filter((item) => item.enabled === false).map((item) => item.label),
    ).toEqual(["Cerrar otras pestañas"]);
    close();
    await expect(choice).resolves.toBeNull();
  } finally {
    setLocale("en");
  }
});
