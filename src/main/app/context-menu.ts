import { type BrowserWindow, Menu } from "electron";
import { t } from "../../shared/i18n";
import { localizeDefinition } from "../../shared/i18n/definitions";

export function showChatContextMenu(
  mainWindow: BrowserWindow | null,
  params: Electron.ContextMenuParams,
): void {
  const { editFlags, isEditable } = params;
  const template: Electron.MenuItemConstructorOptions[] = [];
  if (isEditable) {
    template.push(
      { role: "cut", enabled: editFlags.canCut },
      { role: "copy", enabled: editFlags.canCopy },
      { role: "paste", enabled: editFlags.canPaste },
      { type: "separator" },
      { role: "selectAll" },
    );
  } else {
    template.push(
      { role: "copy", enabled: editFlags.canCopy },
      {
        label: t("chat.copyMessage"),
        click: () => mainWindow?.webContents.send("context-menu-copy-message"),
      },
      { type: "separator" },
      {
        label: localizeDefinition("Select All"),
        click: () =>
          mainWindow?.webContents.send("context-menu-select-bubble", {
            x: params.x,
            y: params.y,
          }),
      },
    );
  }
  template.push(
    { type: "separator" },
    {
      label: localizeDefinition("Copy entire chat (text)"),
      click: () =>
        mainWindow?.webContents.send("context-menu-copy-chat", "text"),
    },
    {
      label: localizeDefinition("Copy entire chat (Markdown)"),
      click: () =>
        mainWindow?.webContents.send("context-menu-copy-chat", "markdown"),
    },
  );
  Menu.buildFromTemplate(template).popup();
}

/** Right-click menu of a conversation tab. Resolves to null when dismissed. */
export function showTabContextMenu(
  window: BrowserWindow,
  hasOtherTabs: boolean,
): Promise<"close" | "closeOthers" | "closeAll" | null> {
  return new Promise((resolve) => {
    Menu.buildFromTemplate([
      { label: t("sessions.closeTab"), click: () => resolve("close") },
      {
        label: t("sessions.closeOtherTabs"),
        enabled: hasOtherTabs,
        click: () => resolve("closeOthers"),
      },
      { label: t("sessions.closeAllTabs"), click: () => resolve("closeAll") },
    ]).popup({
      window,
      // Electron runs this after a chosen item's click, so the choice wins.
      callback: () => resolve(null),
    });
  });
}
