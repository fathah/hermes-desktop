import { expect, it, vi } from "vitest";
import { setAppLocale } from "../locale";
import { buildMenu } from "./menu";

type MenuItem = {
  label?: string;
  role?: string;
  accelerator?: string;
  submenu?: MenuItem[];
};

const { desktopConfig, setApplicationMenu } = vi.hoisted(() => ({
  desktopConfig: { locale: "en" } as Record<string, unknown>,
  setApplicationMenu: vi.fn<(items: MenuItem[]) => void>(),
}));

vi.mock("../config", () => ({
  readDesktopConfig: () => ({ ...desktopConfig }),
  writeDesktopConfig: (next: Record<string, unknown>) =>
    Object.assign(desktopConfig, next),
}));
vi.mock("electron", () => ({
  app: { name: "Hermes One" },
  Menu: {
    buildFromTemplate: (items: MenuItem[]) => items,
    setApplicationMenu,
  },
}));
vi.mock("@electron-toolkit/utils", () => ({ is: { dev: false } }));

// @lat: [[main-process#App Chrome Helpers#Application menu zoom shortcuts]]
it("assigns standard accelerators to the native zoom menu roles", () => {
  buildMenu({ getMainWindow: () => null, openExternalUrl: vi.fn() });

  const viewMenu = setApplicationMenu.mock.lastCall?.[0].find(
    (item) => item.label === "View",
  );
  const zoomShortcuts = viewMenu?.submenu
    ?.filter(
      (item) =>
        item.role === "zoomIn" ||
        item.role === "zoomOut" ||
        item.role === "resetZoom",
    )
    .map(({ role, accelerator }) => ({ role, accelerator }));

  expect(zoomShortcuts).toEqual([
    { role: "resetZoom", accelerator: "CmdOrCtrl+0" },
    { role: "zoomIn", accelerator: "CmdOrCtrl+=" },
    { role: "zoomOut", accelerator: "CmdOrCtrl+-" },
  ]);
});

// @lat: [[main-process#App Chrome Helpers#Application menu locale]]
it("rebuilds the native menu when the saved application language changes", () => {
  setApplicationMenu.mockClear();

  const refreshMenu = (): void =>
    buildMenu({ getMainWindow: () => null, openExternalUrl: vi.fn() });
  const labels = (): Array<string | undefined> =>
    setApplicationMenu.mock.lastCall?.[0].map((item) => item.label) ?? [];

  refreshMenu();
  expect(labels()).toContain("Chat");

  expect(setAppLocale("be", refreshMenu)).toBe("be");
  expect(desktopConfig.locale).toBe("be");
  expect(labels()).toContain("Чат");

  setAppLocale("be", refreshMenu);
  expect(setApplicationMenu).toHaveBeenCalledTimes(2);

  setAppLocale("en", refreshMenu);
  expect(labels()).toContain("Chat");
  expect(setApplicationMenu).toHaveBeenCalledTimes(3);
});
