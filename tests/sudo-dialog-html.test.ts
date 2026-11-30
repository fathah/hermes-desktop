// @vitest-environment jsdom

import { expect, it, vi } from "vitest";
import { buildSudoDialogHtml } from "../src/main/sudoCreds";
import { localizeDefinition } from "../src/shared/i18n/definitions";

vi.mock("electron", () => ({ BrowserWindow: vi.fn(), ipcMain: {} }));
vi.mock("../src/shared/i18n/definitions", () => ({
  localizeDefinition: vi.fn(),
}));

// @lat: [[desktop-security#Localized credential dialogs#Sudo translation escaping]]
it("renders translated sudo labels and the placeholder as literal text", () => {
  const label = `Беларускі <b>тэкст</b> & "двукоссі" камп'ютар`;
  vi.mocked(localizeDefinition).mockReturnValue(label);
  const html = new DOMParser().parseFromString(
    buildSudoDialogHtml(),
    "text/html",
  );

  for (const selector of [".title", ".prompt", "#cancel", "#ok"]) {
    expect(html.querySelector(selector)?.textContent).toBe(label);
  }
  expect(html.querySelector("#pw")?.getAttribute("placeholder")).toBe(label);
  expect(html.querySelector("b")).toBeNull();
});
