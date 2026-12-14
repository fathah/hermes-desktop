// @vitest-environment node
import { EventEmitter } from "events";
import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => {
  const windows: Array<EventEmitter & { webContents: EventEmitter }> = [];
  const createWindowCalls: number[] = [];
  let appEmitter: EventEmitter & {
    whenReady: () => Promise<void>;
    quit: ReturnType<typeof vi.fn>;
  };
  let releaseStopDashboards: (() => void) | null = null;
  const beginDashboardShutdown = vi.fn();
  const beginSshTunnelShutdown = vi.fn();
  const stopSshTunnel = vi.fn();
  return {
    windows,
    createWindowCalls,
    get app() {
      return appEmitter;
    },
    set app(value) {
      appEmitter = value;
    },
    get releaseStopDashboards() {
      return releaseStopDashboards;
    },
    set releaseStopDashboards(value) {
      releaseStopDashboards = value;
    },
    beginDashboardShutdown,
    beginSshTunnelShutdown,
    stopSshTunnel,
  };
});

vi.mock("electron", async () => {
  const { EventEmitter: Emitter } = await import("events");
  class MockBrowserWindow extends Emitter {
    webContents = Object.assign(new Emitter(), {
      send: vi.fn(),
      openDevTools: vi.fn(),
      setWindowOpenHandler: vi.fn(),
    });
    show = vi.fn();
    loadFile = vi.fn();
    loadURL = vi.fn();
    constructor() {
      super();
      state.createWindowCalls.push(state.createWindowCalls.length + 1);
      state.windows.push(this);
      this.on("closed", () => {
        const idx = state.windows.indexOf(this);
        if (idx >= 0) state.windows.splice(idx, 1);
      });
    }
    static getAllWindows(): unknown[] {
      return [...state.windows];
    }
  }
  return {
    get app() {
      return state.app;
    },
    BrowserWindow: MockBrowserWindow,
    nativeTheme: { themeSource: "system" },
    session: {
      defaultSession: {
        webRequest: { onHeadersReceived: vi.fn() },
      },
      fromPartition: vi.fn(() => ({})),
    },
    shell: { openExternal: vi.fn() },
  };
});

vi.mock("@electron-toolkit/utils", () => ({
  electronApp: { setAppUserModelId: vi.fn() },
  optimizer: { watchWindowShortcuts: vi.fn() },
  is: { dev: false },
}));

vi.mock("../resources/icon.png?asset", () => ({ default: "icon.png" }));
vi.mock("../src/main/config", () => ({
  getPublicConnectionConfig: () => ({ mode: "ssh" }),
}));
vi.mock("../src/main/hermes", () => ({ stopHealthPolling: vi.fn() }));
vi.mock("../src/main/dashboard", () => ({
  beginDashboardShutdown: state.beginDashboardShutdown,
  stopAllDashboards: () =>
    new Promise<void>((resolve) => {
      state.releaseStopDashboards = resolve;
    }),
}));
vi.mock("../src/main/media", () => ({ cleanupTempMediaFiles: vi.fn() }));
vi.mock("../src/main/db", () => ({ closeDbConnection: vi.fn() }));
vi.mock("../src/main/ssh-tunnel", () => ({
  beginSshTunnelShutdown: state.beginSshTunnelShutdown,
  stopSshTunnel: state.stopSshTunnel,
}));
vi.mock("../src/main/security", () => ({
  hardenAttachedWebContents: vi.fn(),
  hardenWebviewPreferences: vi.fn(),
  isAllowedAppNavigationUrl: vi.fn(() => true),
  isAllowedExternalUrl: vi.fn(() => false),
  isAllowedWebviewUrl: vi.fn(() => false),
}));
vi.mock("../src/main/ipc/register", () => ({ registerIpcHandlers: vi.fn() }));
vi.mock("../src/main/gatewayPrompt", () => ({
  setGatewayPromptParent: vi.fn(),
}));
vi.mock("../src/main/app/context-menu", () => ({
  showChatContextMenu: vi.fn(),
}));
vi.mock("../src/main/app/menu", () => ({ buildMenu: vi.fn() }));
vi.mock("../src/main/app/updater", () => ({ setupUpdater: vi.fn() }));

beforeEach(() => {
  vi.resetModules();
  state.windows.length = 0;
  state.createWindowCalls.length = 0;
  state.releaseStopDashboards = null;
  state.beginDashboardShutdown.mockReset();
  state.beginSshTunnelShutdown.mockReset();
  state.stopSshTunnel.mockReset();
  state.app = Object.assign(new EventEmitter(), {
    whenReady: () => Promise.resolve(),
    quit: vi.fn(),
  });
});

// @lat: [[dashboard-shutdown#Activation blocked during quit]]
it("reopens a window on activate normally, but blocks activate once managed quit starts", async () => {
  const { startMainProcess } = await import("../src/main/app/start");
  startMainProcess();
  await vi.waitFor(() => expect(state.createWindowCalls).toHaveLength(1));

  // Normal window close (Cmd+W) without quitting: activate recreates the window.
  state.windows[0].emit("closed");
  expect(state.windows).toHaveLength(0);
  state.app.emit("activate");
  expect(state.createWindowCalls).toHaveLength(2);

  // Start managed quit (Cmd+Q): admission closes and activate must not open a
  // new window into the shutting-down process.
  state.windows[0].emit("closed");
  const quitEvent = { preventDefault: vi.fn() };
  state.app.emit("before-quit", quitEvent);
  expect(quitEvent.preventDefault).toHaveBeenCalledTimes(1);
  expect(state.beginDashboardShutdown).toHaveBeenCalledTimes(1);
  expect(state.beginSshTunnelShutdown).toHaveBeenCalledTimes(1);

  state.app.emit("activate");
  expect(state.createWindowCalls).toHaveLength(2);

  // Even after async cleanup settles and before process exit, activate remains blocked.
  await vi.waitFor(() => expect(state.releaseStopDashboards).not.toBeNull());
  state.releaseStopDashboards!();
  await vi.waitFor(() => expect(state.app.quit).toHaveBeenCalledTimes(1));
  state.app.emit("activate");
  expect(state.createWindowCalls).toHaveLength(2);
});

it("does not create a window if managed quit starts before app.whenReady settles", async () => {
  let resolveReady!: () => void;
  state.app = Object.assign(new EventEmitter(), {
    whenReady: () =>
      new Promise<void>((resolve) => {
        resolveReady = resolve;
      }),
    quit: vi.fn(),
  });

  const { startMainProcess } = await import("../src/main/app/start");
  startMainProcess();

  state.app.emit("before-quit", { preventDefault: vi.fn() });
  resolveReady();
  await Promise.resolve();
  await Promise.resolve();
  expect(state.createWindowCalls).toHaveLength(0);

  await vi.waitFor(() => expect(state.releaseStopDashboards).not.toBeNull());
  state.releaseStopDashboards!();
  await vi.waitFor(() => expect(state.app.quit).toHaveBeenCalledTimes(1));
});
