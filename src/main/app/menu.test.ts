import { expect, it, vi } from "vitest";
import { setAppLocale } from "../locale";
import { buildMenu } from "./menu";

const { desktopConfig, setApplicationMenu } = vi.hoisted(() => ({
  desktopConfig: { locale: "en" } as Record<string, unknown>,
  setApplicationMenu: vi.fn<(items: Array<{ label?: string }>) => void>(),
}));

vi.mock("../config", () => ({
  readDesktopConfig: () => ({ ...desktopConfig }),
  writeDesktopConfig: (next: Record<string, unknown>) =>
    Object.assign(desktopConfig, next),
}));
vi.mock("electron", () => ({
  app: { name: "Hermes One" },
  Menu: {
    buildFromTemplate: (items: Array<{ label?: string }>) => items,
    setApplicationMenu,
  },
}));
vi.mock("@electron-toolkit/utils", () => ({ is: { dev: false } }));

// @lat: [[main-process#App Chrome Helpers#Application menu locale]]
it("rebuilds the native menu when the saved application language changes", () => {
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
