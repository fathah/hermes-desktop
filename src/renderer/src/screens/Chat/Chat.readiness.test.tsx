import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { profileEditorFixture } from "../../test/profileEditorFixture";

vi.mock("../../components/useI18n", () => {
  const t = (key: string): string => key;
  const tr = (text: string): string => text;
  return {
    useI18n: () => ({ t }),
    useLocalize: () => tr,
  };
});

vi.mock("../../components/common/BrandLogo", () => ({
  default: () => <div data-testid="brand-logo" />,
}));

import Chat from "./Chat";
import Gateway from "../Gateway/Gateway";
import { StatusBar } from "../Layout/StatusBar";

function warningReport(profile = "default"): {
  ranAt: number;
  profile: string;
  issues: Array<{ code: string; severity: "warning" }>;
  summary: { errors: number; warnings: number; infos: number };
} {
  return {
    ranAt: Date.now(),
    profile,
    issues: [{ code: "EMPTY_API_SERVER_KEY", severity: "warning" }],
    summary: { errors: 0, warnings: 1, infos: 0 },
  };
}

function cleanReport(profile = "default"): {
  ranAt: number;
  profile: string;
  issues: [];
  summary: { errors: number; warnings: number; infos: number };
} {
  return {
    ranAt: Date.now(),
    profile,
    issues: [],
    summary: { errors: 0, warnings: 0, infos: 0 },
  };
}

function installApi(
  overrides: Record<string, ReturnType<typeof vi.fn>> = {},
): Record<string, ReturnType<typeof vi.fn>> {
  const scope = profileEditorFixture("local");
  const api: Record<string, ReturnType<typeof vi.fn>> = {
    ...scope.api,
    getConnectionConfig: vi.fn().mockResolvedValue({
      connectionId: "local",
      name: "Local",
      mode: "local",
    }),
    getProviderRequestTarget: vi.fn().mockResolvedValue({
      connectionId: "local",
      revision: "local-rev-1",
    }),
    getModelConfig: vi
      .fn()
      .mockResolvedValue({ model: "gpt-x", provider: "openai", baseUrl: "" }),
    listModels: vi.fn().mockResolvedValue([]),
    discoverModels: vi.fn().mockResolvedValue({ models: [], status: "ok" }),
    getConfig: vi.fn().mockResolvedValue(null),
    getConfigHealth: vi.fn().mockResolvedValue(null),
    getSessionUsage: vi.fn().mockResolvedValue(null),
    getSessionContextFolder: vi.fn().mockResolvedValue(null),
    getSessionModelOverride: vi.fn().mockResolvedValue(null),
    getModelContextWindow: vi.fn().mockResolvedValue(200000),
    validateChatReadiness: vi.fn().mockResolvedValue({
      ok: false,
      code: "GATEWAY_DOWN",
      message: "Gateway is not running.",
      fixLocation: "gateway",
    }),
    gatewayStatus: vi.fn().mockResolvedValue(false),
    startGateway: vi.fn().mockResolvedValue({ success: true, running: true }),
    stopGateway: vi.fn().mockResolvedValue(true),
    restartGateway: vi.fn().mockResolvedValue(true),
    getApiServerKeyStatus: vi.fn().mockResolvedValue({ hasKey: true }),
    getMessagingPlatforms: vi
      .fn()
      .mockResolvedValue({ platforms: [], message: null }),
    listProfiles: vi.fn().mockResolvedValue([
      {
        id: "default",
        isActive: true,
        gatewayRunning: false,
        model: "gpt-x",
        skillCount: 0,
      },
    ]),
    ...overrides,
  };
  Object.defineProperty(window, "hermesAPI", {
    configurable: true,
    value: new Proxy(api, {
      get(record, key: string) {
        record[key] ||= key.startsWith("on")
          ? vi.fn().mockReturnValue(() => {})
          : vi.fn().mockResolvedValue(null);
        return record[key];
      },
    }),
  });
  return api;
}

describe("Chat readiness synchronization with gateway status", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("hermes-follow-x-dismissed", "true");
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe = vi.fn();
        disconnect = vi.fn();
        unobserve = vi.fn();
      },
    );
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe = vi.fn();
        disconnect = vi.fn();
        unobserve = vi.fn();
      },
    );
    Element.prototype.scrollIntoView = vi.fn();
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn().mockReturnValue({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("clears the chat readiness and config health banners when Gateway starts for the same profile", async () => {
    let ready = false;
    const api = installApi({
      validateChatReadiness: vi.fn().mockImplementation(async () =>
        ready
          ? { ok: true }
          : {
              ok: false,
              code: "GATEWAY_DOWN",
              message: "Gateway is not running.",
              fixLocation: "gateway",
            },
      ),
      getConfigHealth: vi
        .fn()
        .mockImplementation(async () =>
          ready ? cleanReport("default") : warningReport("default"),
        ),
      gatewayStatus: vi.fn().mockImplementation(async () => ready),
      startGateway: vi.fn().mockImplementation(async () => {
        ready = true;
        return { success: true, running: true };
      }),
    });

    render(
      <>
        <Chat runId="run-1" connectionId="local" profile="default" />
        <Gateway profile="default" connectionId="local" />
      </>,
    );

    expect(await screen.findByTestId("chat-readiness-banner")).toBeTruthy();
    expect(await screen.findByTestId("config-health-banner")).toBeTruthy();
    expect(await screen.findByText("gateway.stopped")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "common.start" }));

    await waitFor(() => {
      expect(screen.getByText("gateway.running")).toBeTruthy();
      expect(screen.queryByTestId("chat-readiness-banner")).toBeNull();
      expect(screen.queryByTestId("config-health-banner")).toBeNull();
    });
    expect(api.validateChatReadiness.mock.calls.length).toBeGreaterThanOrEqual(
      2,
    );
  });

  it("clears the chat readiness banner when StatusBar detects the gateway come online", async () => {
    vi.useFakeTimers();
    let ready = false;
    installApi({
      validateChatReadiness: vi.fn().mockImplementation(async () =>
        ready
          ? { ok: true }
          : {
              ok: false,
              code: "GATEWAY_DOWN",
              message: "Gateway is not running.",
              fixLocation: "gateway",
            },
      ),
      listProfiles: vi.fn().mockImplementation(async () => [
        {
          id: "default",
          isActive: true,
          gatewayRunning: ready,
          model: "gpt-x",
          skillCount: 0,
        },
      ]),
    });

    render(
      <>
        <Chat runId="run-1" connectionId="local" profile="default" />
        <StatusBar activeProfile="default" connectionId="local" />
      </>,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId("chat-readiness-banner")).toBeTruthy();
    expect(screen.getByText("common.statusOffline")).toBeTruthy();

    ready = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000);
    });

    expect(screen.getByText("common.statusGateway")).toBeTruthy();
    expect(screen.queryByTestId("chat-readiness-banner")).toBeNull();
  });

  it("ignores gateway readiness transitions for a different profile or connection", async () => {
    let otherReady = false;
    const api = installApi({
      getConfigHealth: vi.fn().mockResolvedValue(warningReport("default")),
      gatewayStatus: vi.fn().mockImplementation(async () => otherReady),
      startGateway: vi.fn().mockImplementation(async () => {
        otherReady = true;
        return { success: true, running: true };
      }),
    });

    render(
      <>
        <Chat runId="run-1" connectionId="local" profile="default" />
        <Gateway profile="other-profile" connectionId="local" />
      </>,
    );

    expect(await screen.findByTestId("chat-readiness-banner")).toBeTruthy();
    expect(await screen.findByTestId("config-health-banner")).toBeTruthy();
    expect(await screen.findByText("gateway.stopped")).toBeTruthy();

    const readinessCallsBefore = api.validateChatReadiness.mock.calls.length;
    const healthCallsBefore = api.getConfigHealth.mock.calls.length;

    fireEvent.click(screen.getByRole("button", { name: "common.start" }));

    expect(await screen.findByText("gateway.running")).toBeTruthy();
    expect(api.validateChatReadiness).toHaveBeenCalledTimes(
      readinessCallsBefore,
    );
    expect(api.getConfigHealth).toHaveBeenCalledTimes(healthCallsBefore);
    expect(screen.getByTestId("chat-readiness-banner")).toBeTruthy();
    expect(screen.getByTestId("config-health-banner")).toBeTruthy();
  });
});
