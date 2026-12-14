import http from "http";
import { once } from "node:events";
import WebSocket, { WebSocketServer } from "ws";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectionConfig } from "../src/main/config";
import { getReviewTarget } from "../src/main/review-target";
import * as relay from "../src/main/dashboard-websocket-relay";

const relaySpy = vi.spyOn(relay, "dashboardWebSocketUrlForRenderer");

const oauthMocks = vi.hoisted(() => ({
  buildRemoteOAuthWsUrl:
    vi.fn<(baseUrl: string, ticket: string, profile?: string) => string>(),
  mintRemoteOAuthWsTicket: vi.fn(),
  probeRemoteAuthMode: vi.fn(),
  remoteOAuthSessionState: vi.fn(),
  requestRemoteOAuthJson: vi.fn(),
}));

const configMocks = vi.hoisted(() => ({
  getActiveConnection: vi.fn(() => ({ connectionId: "connection-active" })),
  getConnectionConfig: vi.fn(),
}));

const sshMocks = vi.hoisted(() => ({
  ensureDashboard: vi.fn(),
  ensureTunnel: vi.fn(),
  tunnelGeneration: vi.fn((_owner?: string) => 1),
  stopTunnel: vi.fn().mockResolvedValue(true),
  tunnelUrl: vi.fn(),
}));

vi.mock("../src/main/remote-oauth", async (importOriginal) => ({
  ...oauthMocks,
  RemoteOAuthError: (
    await importOriginal<typeof import("../src/main/remote-oauth")>()
  ).RemoteOAuthError,
}));
vi.mock("../src/main/ssh-remote", () => ({
  sshEnsureDashboard: sshMocks.ensureDashboard,
  resetSshDashboardAvailability: vi.fn(),
}));
vi.mock("../src/main/ssh-tunnel", () => ({
  ensureSshTunnel: sshMocks.ensureTunnel,
  stopSshTunnel: sshMocks.stopTunnel,
  getSshTunnelGeneration: sshMocks.tunnelGeneration,
  getSshTunnelUrl: sshMocks.tunnelUrl,
}));
vi.mock("../src/main/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/main/config")>()),
  getActiveConnection: configMocks.getActiveConnection,
  getConnectionConfig: configMocks.getConnectionConfig,
}));

import {
  disconnectSshTarget,
  existingDashboardReader,
  startDashboard,
  stopSshDashboard,
  freshDashboardWebSocketUrl,
  getDashboardStatus,
  getRemoteDashboardStatusForConfig,
  publicDashboardStatus,
  probeDashboardWebSocket,
  remoteDashboardConnectionFromConfig,
  sshDashboardConnectionFromTunnel,
} from "../src/main/dashboard";
import { RemoteOAuthError } from "../src/main/remote-oauth";

let server: http.Server | null = null;

// @lat: [[connections#Test specifications#Public dashboard status]]
it.each(["local", "ssh", "remote"] as const)(
  "projects %s status without session credentials or upstream diagnostics",
  (mode) => {
    const connection = {
      mode,
      baseUrl:
        "https://private-user:private-password@fixture.example/path?token=private-query",
      token: "private-token",
      wsUrl: "wss://fixture.example/api/ws?ticket=private-ticket",
      profile: "research",
    };
    const ok = publicDashboardStatus({
      supported: true,
      running: true,
      connection,
    });
    expect(ok.connection).toEqual({
      baseUrl: "https://fixture.example",
      mode,
      profile: "research",
    });
    expect(JSON.stringify(ok)).not.toContain("private-");
    const denied = publicDashboardStatus({
      supported: true,
      running: false,
      connection,
      needsOAuthLogin: true,
      error: "401 response body with private-token",
    });
    expect(denied.needsOAuthLogin).toBe(true);
    expect(JSON.stringify(denied)).not.toContain("private-");
  },
);

function startServer(
  handler: http.RequestListener,
): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    server = http.createServer(handler);
    server.listen(0, "127.0.0.1", () => {
      const address = server!.address();
      if (!address || typeof address === "string") {
        throw new Error("Unexpected server address");
      }
      resolve({
        url: `http://127.0.0.1:${address.port}`,
        close: () => new Promise<void>((done) => server!.close(() => done())),
      });
    });
  });
}

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;
  }
});

beforeEach(() => {
  vi.clearAllMocks();
  oauthMocks.buildRemoteOAuthWsUrl.mockImplementation(
    (baseUrl, ticket, profile) => {
      const url = new URL("/api/ws", baseUrl);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      url.searchParams.set("ticket", ticket);
      if (profile) url.searchParams.set("profile", profile);
      return url.toString();
    },
  );
});

function remoteConnection(
  overrides: Partial<ConnectionConfig>,
): ConnectionConfig {
  return {
    mode: "remote",
    remoteUrl: "https://hermes.example/v1/",
    apiKey: "dashboard-token",
    remoteAuthMode: "auto",
    remoteChatTransport: "auto",
    sshChatTransport: "auto",
    ssh: {
      host: "",
      port: 22,
      username: "",
      keyPath: "",
      remotePort: 8642,
      localPort: 18642,
    },
    ...overrides,
  };
}

type ReadinessReply = { status: number; type?: string; body?: string } | null;

async function readinessServer(
  sessions: ReadinessReply,
  profiles: ReadinessReply = { status: 200 },
  websocket = true,
  onHistory?: (res: http.ServerResponse) => void,
): Promise<{
  url: string;
  seen: Array<{ path: string; token: string | string[] | undefined }>;
  upgrades: string[];
}> {
  const seen: Array<{ path: string; token: string | string[] | undefined }> =
    [];
  const upgrades: string[] = [];
  const { url } = await startServer((req, res) => {
    const path = req.url || "/";
    const token = req.headers["x-hermes-session-token"];
    seen.push({ path, token });
    if (onHistory && path.startsWith("/api/cron/")) return onHistory(res);
    const reply =
      path === "/api/sessions?limit=1"
        ? sessions
        : path === "/api/profiles"
          ? token === "dashboard-token"
            ? profiles
            : { status: 401 }
          : { status: 200 };
    if (!reply) {
      req.socket.destroy();
      return;
    }
    res.writeHead(reply.status, {
      "Content-Type": reply.type ?? "application/json",
    });
    res.end(reply.body ?? "{}");
  });
  server!.on("upgrade", (req, socket) => {
    upgrades.push(req.url || "");
    socket.end(
      websocket
        ? "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n"
        : "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n",
    );
  });
  return { url, seen, upgrades };
}

async function transportStatus(
  mode: "remote" | "ssh",
  url: string,
  token = "dashboard-token",
): ReturnType<typeof getRemoteDashboardStatusForConfig> {
  if (mode === "remote") {
    oauthMocks.probeRemoteAuthMode.mockResolvedValue({ authMode: "token" });
    return getRemoteDashboardStatusForConfig(
      remoteConnection({ remoteUrl: url, apiKey: token }),
    );
  }
  const config = remoteConnection({ mode: "ssh" });
  config.ssh = {
    ...config.ssh!,
    host: "isolated-host",
    username: "fixture-user",
  };
  configMocks.getConnectionConfig.mockReturnValue(config);
  sshMocks.ensureDashboard.mockResolvedValue({ port: 9119, token });
  sshMocks.ensureTunnel.mockResolvedValue(undefined);
  sshMocks.tunnelUrl.mockReturnValue(url);
  return getDashboardStatus("work", "connection-active");
}

describe.each(["remote", "ssh"] as const)(
  "%s fresh dashboard readiness",
  (mode) => {
    // @lat: [[scheduled-jobs#Test specifications#Dashboard fresh-store transport]]
    it.each([
      { sessionsStatus: 503, token: "dashboard-token", running: true },
      { sessionsStatus: 503, token: "invalid-token", running: false },
      { sessionsStatus: 200, token: "dashboard-token", running: true },
    ])(
      "verifies protected access then WebSocket ($sessionsStatus, $token)",
      async ({ sessionsStatus, token, running }) => {
        const fixture = await readinessServer({ status: sessionsStatus });
        await expect(
          transportStatus(mode, fixture.url, token),
        ).resolves.toMatchObject({ running });
        const protectedRequests = fixture.seen.filter(
          ({ path }) => path !== "/api/status",
        );
        expect(protectedRequests).toEqual([
          { path: "/api/sessions?limit=1", token },
          ...(sessionsStatus === 503 ? [{ path: "/api/profiles", token }] : []),
        ]);
        expect(fixture.upgrades).toHaveLength(running ? 1 : 0);
      },
    );

    // @lat: [[scheduled-jobs#Test specifications#Dashboard session readiness refusals]]
    it.each([
      { name: "unauthorized", reply: { status: 401 } },
      { name: "forbidden", reply: { status: 403 } },
      {
        name: "500 mentioning 503",
        reply: { status: 500, body: "503: unavailable" },
      },
      {
        name: "HTML503 header",
        reply: { status: 503, type: "text/html", body: "{}" },
      },
      {
        name: "HTML503 body",
        reply: { status: 503, body: "<html>Unavailable</html>" },
      },
      {
        name: "HTML200",
        reply: { status: 200, type: "text/html", body: "{}" },
      },
      { name: "malformed JSON", reply: { status: 200, body: "invalid" } },
      { name: "network failure", reply: null },
    ])("never retries profiles after $name", async ({ reply }) => {
      const fixture = await readinessServer(reply);
      await expect(transportStatus(mode, fixture.url)).resolves.toMatchObject({
        running: false,
      });
      expect(fixture.seen.some(({ path }) => path === "/api/profiles")).toBe(
        false,
      );
      expect(fixture.upgrades).toEqual([]);
    });

    // @lat: [[scheduled-jobs#Test specifications#Dashboard profile readiness refusals]]
    it.each([
      { name: "unauthorized", reply: { status: 401 } },
      { name: "forbidden", reply: { status: 403 } },
      { name: "server error", reply: { status: 500 } },
      { name: "unavailable", reply: { status: 503 } },
      { name: "HTML", reply: { status: 200, type: "text/html", body: "{}" } },
      { name: "malformed JSON", reply: { status: 200, body: "invalid" } },
      { name: "network failure", reply: null },
    ])(
      "rejects readiness when fallback profiles returns $name",
      async ({ reply }) => {
        const fixture = await readinessServer({ status: 503 }, reply);
        await expect(transportStatus(mode, fixture.url)).resolves.toMatchObject(
          { running: false },
        );
        expect(fixture.seen.map(({ path }) => path)).toContain("/api/profiles");
        expect(fixture.upgrades).toEqual([]);
      },
    );

    // @lat: [[scheduled-jobs#Test specifications#Dashboard WebSocket readiness]]
    it("requires a successful WebSocket after the fresh-store profiles check", async () => {
      const fixture = await readinessServer(
        { status: 503 },
        { status: 200 },
        false,
      );
      await expect(transportStatus(mode, fixture.url)).resolves.toMatchObject({
        running: false,
        error: expect.stringContaining("WebSocket is unavailable"),
      });
      expect(fixture.upgrades).toHaveLength(1);
    });
  },
);

describe("remoteDashboardConnectionFromConfig", () => {
  it("builds an upstream dashboard websocket URL from remote settings", () => {
    const connection = remoteDashboardConnectionFromConfig(
      remoteConnection({}),
    );

    expect(connection).toMatchObject({
      baseUrl: "https://hermes.example",
      mode: "remote",
      token: "dashboard-token",
      wsUrl: "wss://hermes.example/api/ws?token=dashboard-token",
    });
  });

  it("returns null when remote dashboard settings are incomplete", () => {
    expect(
      remoteDashboardConnectionFromConfig(
        remoteConnection({ remoteUrl: "", apiKey: "dashboard-token" }),
      ),
    ).toBeNull();
    expect(
      remoteDashboardConnectionFromConfig(
        remoteConnection({ remoteUrl: "https://hermes.example", apiKey: "" }),
      ),
    ).toBeNull();
  });

  it("builds an OAuth connection without exposing token credentials", () => {
    expect(
      remoteDashboardConnectionFromConfig(
        remoteConnection({ apiKey: "", remoteAuthMode: "oauth" }),
      ),
    ).toMatchObject({
      authMode: "oauth",
      baseUrl: "https://hermes.example",
      token: "",
      wsUrl: "",
    });
  });

  it("ignores non-remote modes", () => {
    expect(
      remoteDashboardConnectionFromConfig(
        remoteConnection({ mode: "ssh", remoteUrl: "https://hermes.example" }),
      ),
    ).toBeNull();
  });
});

describe("OAuth remote dashboard status", () => {
  // @lat: [[scheduled-jobs#Test specifications#OAuth fresh-store readiness]]
  it("keeps fresh-store probes on cookies and still verifies a ticket WebSocket", async () => {
    const fixture = await readinessServer({ status: 503 });
    oauthMocks.probeRemoteAuthMode.mockResolvedValue({ authMode: "oauth" });
    oauthMocks.remoteOAuthSessionState.mockResolvedValue({ signedIn: true });
    oauthMocks.requestRemoteOAuthJson
      .mockRejectedValueOnce(
        new RemoteOAuthError("Fresh store", "oauth_request_failed", 503, {
          responseIsHtml: false,
        }),
      )
      .mockResolvedValueOnce([]);
    oauthMocks.mintRemoteOAuthWsTicket.mockResolvedValue("fresh-store-ticket");

    await expect(
      getRemoteDashboardStatusForConfig(
        remoteConnection({
          remoteUrl: fixture.url,
          apiKey: "must-not-be-used",
        }),
      ),
    ).resolves.toMatchObject({
      running: true,
      connection: { authMode: "oauth", token: "" },
    });
    expect(oauthMocks.requestRemoteOAuthJson.mock.calls).toEqual([
      [`${fixture.url}/api/sessions?limit=1`],
      [`${fixture.url}/api/profiles`],
    ]);
    expect(fixture.seen).toEqual([]);
    expect(fixture.upgrades).toEqual(["/api/ws?ticket=fresh-store-ticket"]);
  });

  // @lat: [[scheduled-jobs#Test specifications#OAuth fresh-store refusal boundary]]
  it.each([
    new RemoteOAuthError("Expired", "oauth_login_required", 401, {
      responseIsHtml: false,
    }),
    new RemoteOAuthError("Forbidden", "oauth_request_failed", 403, {
      responseIsHtml: false,
    }),
    new RemoteOAuthError("503 mentioned", "oauth_request_failed", 500, {
      responseIsHtml: false,
    }),
    new RemoteOAuthError("HTML unavailable", "oauth_request_failed", 503, {
      responseIsHtml: true,
    }),
    new RemoteOAuthError("Response interrupted", "oauth_request_failed", 503),
    new Error("503: unstructured network error"),
  ])(
    "does not change transport or retry profiles after $message",
    async (error) => {
      oauthMocks.probeRemoteAuthMode.mockResolvedValue({ authMode: "oauth" });
      oauthMocks.remoteOAuthSessionState.mockResolvedValue({ signedIn: true });
      oauthMocks.requestRemoteOAuthJson.mockReset().mockRejectedValue(error);

      await expect(
        getRemoteDashboardStatusForConfig(remoteConnection({})),
      ).resolves.toMatchObject({
        running: false,
        needsOAuthLogin:
          error instanceof RemoteOAuthError && error.needsOAuthLogin,
      });
      expect(oauthMocks.requestRemoteOAuthJson).toHaveBeenCalledTimes(1);
      expect(oauthMocks.requestRemoteOAuthJson).toHaveBeenCalledWith(
        "https://hermes.example/api/sessions?limit=1",
      );
      expect(oauthMocks.mintRemoteOAuthWsTicket).not.toHaveBeenCalled();
    },
  );

  // @lat: [[scheduled-jobs#Test specifications#OAuth fresh-store login expiry]]
  it("preserves a login requirement from the fallback profiles request", async () => {
    oauthMocks.probeRemoteAuthMode.mockResolvedValue({ authMode: "oauth" });
    oauthMocks.remoteOAuthSessionState.mockResolvedValue({ signedIn: true });
    oauthMocks.requestRemoteOAuthJson
      .mockReset()
      .mockRejectedValueOnce(
        new RemoteOAuthError("Fresh store", "oauth_request_failed", 503, {
          responseIsHtml: false,
        }),
      )
      .mockRejectedValueOnce(
        new RemoteOAuthError("Expired", "oauth_login_required", 401, {
          responseIsHtml: false,
        }),
      );

    await expect(
      getRemoteDashboardStatusForConfig(remoteConnection({})),
    ).resolves.toMatchObject({ running: false, needsOAuthLogin: true });
    expect(oauthMocks.requestRemoteOAuthJson).toHaveBeenCalledTimes(2);
    expect(oauthMocks.mintRemoteOAuthWsTicket).not.toHaveBeenCalled();
  });

  // @lat: [[remote-dashboard-oauth#Test specifications#OAuth dashboard readiness]]
  it("reports browser login needed without attempting authenticated REST", async () => {
    oauthMocks.probeRemoteAuthMode.mockResolvedValue({
      authMode: "oauth",
      version: "0.2.0",
    });
    oauthMocks.remoteOAuthSessionState.mockResolvedValue({ signedIn: false });

    await expect(
      getRemoteDashboardStatusForConfig(
        remoteConnection({ apiKey: "", remoteAuthMode: "auto" }),
      ),
    ).resolves.toMatchObject({
      supported: true,
      running: false,
      needsOAuthLogin: true,
      connection: { authMode: "oauth", token: "", wsUrl: "" },
    });
    expect(oauthMocks.requestRemoteOAuthJson).not.toHaveBeenCalled();
    expect(oauthMocks.mintRemoteOAuthWsTicket).not.toHaveBeenCalled();
  });

  it("authenticates REST with cookies and probes WebSocket with a ticket", async () => {
    const { url } = await startServer((_req, res) => {
      res.statusCode = 404;
      res.end();
    });
    let upgradeUrl = "";
    server!.on("upgrade", (req, socket) => {
      upgradeUrl = req.url || "";
      socket.write(
        "HTTP/1.1 101 Switching Protocols\r\n" +
          "Upgrade: websocket\r\n" +
          "Connection: Upgrade\r\n\r\n",
      );
      socket.destroy();
    });
    oauthMocks.probeRemoteAuthMode.mockResolvedValue({
      authMode: "oauth",
      version: "0.2.0",
    });
    oauthMocks.remoteOAuthSessionState.mockResolvedValue({ signedIn: true });
    oauthMocks.requestRemoteOAuthJson.mockResolvedValue([]);
    oauthMocks.mintRemoteOAuthWsTicket.mockResolvedValue("probe-once");

    const result = await getRemoteDashboardStatusForConfig(
      remoteConnection({
        remoteUrl: url,
        apiKey: "must-not-be-used",
        remoteAuthMode: "auto",
      }),
    );

    expect(result).toMatchObject({
      supported: true,
      running: true,
      connection: { authMode: "oauth", token: "", wsUrl: "" },
    });
    expect(oauthMocks.requestRemoteOAuthJson).toHaveBeenCalledWith(
      `${url}/api/sessions?limit=1`,
    );
    expect(upgradeUrl).toBe("/api/ws?ticket=probe-once");
  });
});

describe("freshDashboardWebSocketUrl", () => {
  // @lat: [[connections#Test specifications#Connection-explicit dashboard routing]]
  it("resolves the requested saved connection instead of the active one", async () => {
    configMocks.getConnectionConfig.mockImplementation((connectionId) =>
      remoteConnection({
        remoteUrl:
          connectionId === "connection-two"
            ? "https://second.example"
            : "https://active.example",
      }),
    );
    oauthMocks.probeRemoteAuthMode.mockResolvedValue({
      authMode: "token",
      version: null,
    });

    await expect(
      freshDashboardWebSocketUrl("work", "connection-two"),
    ).resolves.toMatch(/^ws:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{64}$/);
    expect(relaySpy).toHaveBeenCalledWith(
      "wss://second.example/api/ws?token=dashboard-token&profile=work",
    );
    expect(configMocks.getConnectionConfig).toHaveBeenCalledWith(
      "connection-two",
    );
  });

  // @lat: [[remote-dashboard-oauth#Test specifications#Fresh ticket per connection]]
  it("mints a new OAuth ticket for every connection attempt", async () => {
    configMocks.getConnectionConfig.mockReturnValue(
      remoteConnection({ apiKey: "", remoteAuthMode: "oauth" }),
    );
    oauthMocks.probeRemoteAuthMode.mockResolvedValue({
      authMode: "oauth",
      version: null,
    });
    oauthMocks.mintRemoteOAuthWsTicket
      .mockResolvedValueOnce("first")
      .mockResolvedValueOnce("second");

    const first = await freshDashboardWebSocketUrl();
    const second = await freshDashboardWebSocketUrl();
    expect(first).toMatch(/^ws:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{64}$/);
    expect(second).not.toBe(first);
    expect(relaySpy).toHaveBeenNthCalledWith(
      1,
      "wss://hermes.example/api/ws?ticket=first",
    );
    expect(relaySpy).toHaveBeenNthCalledWith(
      2,
      "wss://hermes.example/api/ws?ticket=second",
    );
    expect(oauthMocks.mintRemoteOAuthWsTicket).toHaveBeenCalledTimes(2);
  });

  it("keeps the stable token upstream without minting an OAuth ticket", async () => {
    configMocks.getConnectionConfig.mockReturnValue(remoteConnection({}));
    oauthMocks.probeRemoteAuthMode.mockResolvedValue({
      authMode: "token",
      version: null,
    });

    await expect(freshDashboardWebSocketUrl()).resolves.toMatch(
      /^ws:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{64}$/,
    );
    expect(relaySpy).toHaveBeenCalledWith(
      "wss://hermes.example/api/ws?token=dashboard-token",
    );
    expect(oauthMocks.mintRemoteOAuthWsTicket).not.toHaveBeenCalled();
  });

  it("keeps an insecure remote target and token out of renderer IPC", async () => {
    configMocks.getConnectionConfig.mockReturnValue(
      remoteConnection({
        remoteUrl: "http://gateway.lan",
        apiKey: "private-dashboard-token",
      }),
    );
    oauthMocks.probeRemoteAuthMode.mockResolvedValue({
      authMode: "token",
      version: null,
    });

    const result = await freshDashboardWebSocketUrl();

    expect(result).toMatch(/^ws:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{64}$/);
    expect(result).not.toContain("gateway.lan");
    expect(result).not.toContain("private-dashboard-token");
  });
});

describe("connection-scoped dashboard status", () => {
  it("does not start unrequested SSH machines while probing", async () => {
    configMocks.getConnectionConfig.mockReturnValue(
      remoteConnection({ mode: "ssh" }),
    );

    await expect(
      getDashboardStatus(undefined, "connection-inactive"),
    ).resolves.toMatchObject({
      supported: true,
      running: false,
      error: expect.stringContaining("Connect this SSH machine"),
    });
  });

  // @lat: [[connections#Test specifications#Guarded review reconnect]]
  it("rejects a moved or edited target, an unselected Local and a Remote before launch", async () => {
    const saved = remoteConnection({
      mode: "ssh",
      ssh: { ...remoteConnection({}).ssh, host: "a", username: "user" },
    });
    configMocks.getConnectionConfig.mockReturnValue(saved);
    const { revision } = getReviewTarget("original", "work");
    await expect(startDashboard("work", "different", revision)).rejects.toThrow(
      "changed",
    );
    await expect(
      startDashboard("personal", "original", revision),
    ).rejects.toThrow("changed");
    configMocks.getConnectionConfig.mockReturnValue({
      ...saved,
      ssh: { ...saved.ssh, host: "replaced" },
    });
    await expect(startDashboard("work", "original", revision)).rejects.toThrow(
      "changed",
    );
    for (const mode of ["local", "remote"] as const) {
      configMocks.getConnectionConfig.mockReturnValue({ ...saved, mode });
      await expect(
        startDashboard(
          "work",
          "original",
          getReviewTarget("original", "work").revision,
        ),
      ).rejects.toThrow("selected Local");
    }
    expect(sshMocks.ensureDashboard).not.toHaveBeenCalled();
    expect(sshMocks.ensureTunnel).not.toHaveBeenCalled();
    expect(oauthMocks.probeRemoteAuthMode).not.toHaveBeenCalled();
  });

  // @lat: [[connections#Test specifications#Independent SSH review owners]]
  it("keeps two opted-in dashboards isolated across stop and reconfiguration", async () => {
    const first = await readinessServer({ status: 200 });
    const firstServer = server!;
    const second = await readinessServer({ status: 200 });
    const configFor = (id: string): ConnectionConfig =>
      remoteConnection({
        mode: "ssh",
        ssh: { ...remoteConnection({}).ssh, host: id, username: "user" },
      });
    const targets = { a: configFor("a"), b: configFor("b") };
    configMocks.getConnectionConfig.mockImplementation(
      (id: "a" | "b") => targets[id],
    );
    sshMocks.ensureDashboard.mockImplementation(async (ssh) => ({
      port: 9119,
      token: "token-" + ssh.host,
    }));
    sshMocks.tunnelUrl.mockImplementation((id) =>
      id === "a" ? first.url : second.url,
    );
    try {
      expect((await startDashboard("research", "a")).running).toBe(false);
      expect(sshMocks.ensureDashboard).not.toHaveBeenCalled();
      const [a, b] = await Promise.all([
        startDashboard(
          "research",
          "a",
          getReviewTarget("a", "research").revision,
        ),
        startDashboard(
          "research",
          "b",
          getReviewTarget("b", "research").revision,
        ),
      ]);
      expect(a).toEqual({ supported: true, running: true });
      expect(b).toEqual({ supported: true, running: true });
      const readA = existingDashboardReader(targets.a, "research", "a")!;
      const readB = existingDashboardReader(targets.b, "research", "b")!;
      const path = "/api/cron/jobs/same/runs?profile=research";
      await Promise.all([readA(path), readB(path)]);
      expect(first.seen.at(-1)).toEqual({ path, token: "token-a" });
      expect(second.seen.at(-1)).toEqual({ path, token: "token-b" });
      await freshDashboardWebSocketUrl("research", "a", true);
      const [url, current] = relaySpy.mock.calls.at(-1)!;
      expect(new URL(url).searchParams.get("token")).toBe("token-a");
      expect(current?.()).toBe(true);
      stopSshDashboard("a");
      expect(current?.()).toBe(false);
      await expect(readA(path)).rejects.toThrow("dashboard changed");
      await expect(readB(path)).resolves.toEqual({});
      expect(sshMocks.stopTunnel.mock.calls).toEqual([["a"]]);
      expect(sshMocks.ensureTunnel).toHaveBeenCalledTimes(2);
      targets.b = configFor("edited");
      await expect(readB(path)).rejects.toThrow("dashboard changed");
      expect(second.seen.filter((x) => x.path === path)).toHaveLength(2);
    } finally {
      stopSshDashboard("a");
      stopSshDashboard("b");
      sshMocks.tunnelUrl.mockReset();
      await new Promise<void>((resolve) => firstServer.close(() => resolve()));
    }
  });

  // @lat: [[connections#Test specifications#Parallel SSH stream continuity]]
  it("retains a second host's stream and identical pending request when the first disconnects and reconnects", async () => {
    // Use real HTTP, WS upgrades and the production one-use relays. Only the
    // two foreground SSH forwards and remote bootstrap are simulated.
    async function host(name: string): Promise<{
      url: string;
      token: string;
      peers: WebSocketServer;
      replies: string[];
      close: () => Promise<void>;
    }> {
      const token = name + "-only";
      const endpoint = http.createServer((req, res) => {
        const allowed = req.headers["x-hermes-session-token"] === token;
        res
          .writeHead(allowed ? 200 : 401, {
            "Content-Type": "application/json",
          })
          .end("{}");
      });
      const peers = new WebSocketServer({ server: endpoint });
      const replies: string[] = [];
      peers.on("connection", (socket, request) => {
        const query = new URL(request.url!, "http://127.0.0.1").searchParams;
        if (
          query.get("token") !== token ||
          query.get("profile") !== "research"
        ) {
          socket.close(1008);
          return;
        }
        socket.on("message", (raw) => {
          if (raw.toString() === "subscribe") {
            socket.send(
              JSON.stringify({
                method: "approval",
                id: "srq-same",
                params: { session_id: "same", owner: name },
              }),
            );
          } else {
            replies.push(raw.toString());
            socket.send("completed-" + name);
          }
        });
      });
      endpoint.listen(0, "127.0.0.1");
      await once(endpoint, "listening");
      const address = endpoint.address();
      if (!address || typeof address === "string")
        throw new Error("Expected a local TCP port.");
      return {
        url: "http://127.0.0.1:" + address.port,
        token,
        peers,
        replies,
        close: async () => {
          for (const peer of peers.clients) peer.terminate();
          peers.close();
          await new Promise<void>((resolve) => endpoint.close(() => resolve()));
        },
      };
    }

    const endpoints = { left: await host("left"), right: await host("right") };
    type Side = keyof typeof endpoints;
    const clients: WebSocket[] = [];
    configMocks.getConnectionConfig.mockImplementation((id: Side) =>
      remoteConnection({
        mode: "ssh",
        ssh: { ...remoteConnection({}).ssh, host: id, username: "user" },
      }),
    );
    sshMocks.ensureDashboard.mockImplementation(
      async ({ host }: { host: Side }) => ({
        port: 9119,
        token: endpoints[host].token,
      }),
    );
    sshMocks.tunnelUrl.mockImplementation((id: Side) => endpoints[id].url);
    const revision = (id: Side): string =>
      getReviewTarget(id, "research").revision;
    const open = async (id: Side): Promise<WebSocket> => {
      const status = await startDashboard("research", id, revision(id));
      expect(status.running).toBe(true);
      const client = new WebSocket(
        await freshDashboardWebSocketUrl("research", id, true),
      );
      clients.push(client);
      await once(client, "open");
      const request = once(client, "message");
      client.send("subscribe");
      expect(JSON.parse(String((await request)[0]))).toMatchObject({
        id: "srq-same",
        params: { session_id: "same", owner: id },
      });
      return client;
    };
    try {
      const [left, right] = await Promise.all([open("left"), open("right")]);
      const closed = once(left, "close");
      sshMocks.stopTunnel.mockImplementationOnce(async (id: Side) => {
        for (const peer of endpoints[id].peers.clients) peer.terminate();
        return true;
      });
      await expect(
        disconnectSshTarget("left", revision("left"), "research"),
      ).resolves.toBe(true);
      await closed;
      expect(right.readyState).toBe(WebSocket.OPEN);
      await open("left");
      const answer = JSON.stringify({
        id: "srq-same",
        result: { decision: "deny" },
      });
      const completion = once(right, "message");
      right.send(answer);
      expect(String((await completion)[0])).toBe("completed-right");
      expect(endpoints.right.replies).toEqual([answer]);
      expect(endpoints.left.replies).toEqual([]);
      expect(
        sshMocks.ensureTunnel.mock.calls.map(([, id]) => id).sort(),
      ).toEqual(["left", "left", "right"]);
    } finally {
      for (const client of clients) client.terminate();
      stopSshDashboard("left");
      stopSshDashboard("right");
      sshMocks.tunnelUrl.mockReset();
      await Promise.all([endpoints.left.close(), endpoints.right.close()]);
    }
  });

  // @lat: [[connections#Test specifications#Guarded SSH disconnect]]
  it("fences disconnect by saved profile and revision and pauses automatic retries until reconnect", async () => {
    const { url } = await readinessServer({ status: 200 });
    const id = "connection-active";
    const settings = remoteConnection({
      mode: "ssh",
      ssh: { ...remoteConnection({}).ssh, host: "original", username: "user" },
    });
    configMocks.getConnectionConfig.mockReturnValue(settings);
    const { revision } = getReviewTarget(id, "work");
    sshMocks.ensureDashboard.mockResolvedValue({
      port: 9119,
      token: "dashboard-token",
    });
    sshMocks.tunnelUrl.mockReturnValue(url);
    try {
      expect((await startDashboard("work", id, revision)).running).toBe(true);
      sshMocks.stopTunnel.mockClear();
      expect(() => disconnectSshTarget(id, revision, "another")).toThrow(
        "changed",
      );
      expect(() => disconnectSshTarget(undefined, revision, "work")).toThrow(
        "Refresh",
      );
      expect(() => disconnectSshTarget(id)).toThrow("Refresh");
      configMocks.getConnectionConfig.mockReturnValue({
        ...settings,
        ssh: { ...settings.ssh, keyPath: "replaced" },
      });
      expect(() => disconnectSshTarget(id, revision, "work")).toThrow(
        "changed",
      );
      expect(sshMocks.stopTunnel).not.toHaveBeenCalled();
      configMocks.getConnectionConfig.mockReturnValue(settings);
      let finish!: (result: boolean) => void;
      sshMocks.stopTunnel.mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            finish = resolve;
          }),
      );
      const stopped = vi.fn();
      const pending = disconnectSshTarget(id, revision, "work").then(stopped);
      await Promise.resolve();
      expect(stopped).not.toHaveBeenCalled();
      expect(sshMocks.stopTunnel.mock.calls).toEqual([[id], []]);
      expect(existingDashboardReader(settings, "work", id)).toBeUndefined();
      finish(true);
      await pending;
      expect(stopped).toHaveBeenCalledWith(true);
      expect((await startDashboard("work", id)).running).toBe(false);
      expect((await getDashboardStatus("work", id)).running).toBe(false);
      expect(sshMocks.ensureDashboard).toHaveBeenCalledTimes(1);
      expect((await startDashboard("work", id, revision)).running).toBe(true);
      expect(sshMocks.ensureDashboard).toHaveBeenCalledTimes(2);
      sshMocks.stopTunnel.mockResolvedValueOnce(false);
      await expect(disconnectSshTarget(id, revision, "work")).resolves.toBe(
        false,
      );
    } finally {
      stopSshDashboard(id);
    }
  });

  // @lat: [[connections#Test specifications#Cancelled SSH discovery]]
  it("rejects delayed discovery after the user disconnects before a tunnel exists", async () => {
    const config = remoteConnection({
      mode: "ssh",
      ssh: { ...remoteConnection({}).ssh, host: "a", username: "user" },
    });
    configMocks.getConnectionConfig.mockReturnValue(config);
    let resolve!: (value: unknown) => void;
    sshMocks.ensureDashboard.mockImplementationOnce(
      () => new Promise((done) => (resolve = done)),
    );
    const opening = startDashboard(
      "work",
      "cancelled",
      getReviewTarget("cancelled", "work").revision,
    );
    stopSshDashboard("cancelled");
    resolve({ port: 9119, token: "retired" });
    await expect(opening).resolves.toMatchObject({ running: false });
    expect(sshMocks.ensureTunnel).not.toHaveBeenCalled();
  });

  // @lat: [[scheduled-jobs#Test specifications#History during SSH status refresh]]
  it.each(["unchanged", "token", "settings", "tunnel"])(
    "checks an in-flight SSH history read after a successful status probe (%s)",
    async (change) => {
      let received!: (res: http.ServerResponse) => void;
      const response = new Promise<http.ServerResponse>((resolve) => {
        received = resolve;
      });
      const { url } = await readinessServer(
        { status: 200 },
        { status: 200 },
        true,
        received,
      );
      expect((await transportStatus("ssh", url)).running).toBe(true);
      const settings = configMocks.getConnectionConfig();
      const read = existingDashboardReader(
        settings,
        "work",
        "connection-active",
      )!;
      const pending = read("/api/cron/jobs/job1/runs?profile=work");
      const res = await response;
      if (change === "token")
        sshMocks.ensureDashboard.mockResolvedValue({
          port: 9119,
          token: "rotated",
        });
      if (change === "settings")
        configMocks.getConnectionConfig.mockReturnValue({
          ...settings,
          ssh: { ...settings.ssh, username: "other" },
        });
      if (change === "tunnel")
        sshMocks.tunnelGeneration.mockReturnValue(
          sshMocks.tunnelGeneration() + 1,
        );
      const status = await getDashboardStatus("work", "connection-active");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end('{"runs":[]}');
      expect(status.running).toBe(true);
      if (change === "unchanged")
        await expect(pending).resolves.toEqual({ runs: [] });
      else await expect(pending).rejects.toThrow("dashboard changed");
    },
  );

  // @lat: [[scheduled-jobs#Test specifications#History tunnel replacement]]
  it("reads through the authenticated SSH tunnel and discards replies across a tunnel replacement", async () => {
    const { url, seen } = await readinessServer({ status: 200 });
    expect((await transportStatus("ssh", url)).running).toBe(true);
    const settings = configMocks.getConnectionConfig();
    expect(
      existingDashboardReader(settings, "work", "inactive"),
    ).toBeUndefined();
    const read = existingDashboardReader(
      settings,
      "work",
      "connection-active",
    )!;
    const path = "/api/cron/jobs/job1/runs?limit=20&profile=work";
    await expect(read(path)).resolves.toEqual({});
    expect(seen.at(-1)).toEqual({ path, token: "dashboard-token" });
    const pending = read(path);
    sshMocks.tunnelGeneration.mockReturnValue(999);
    await expect(pending).rejects.toThrow("dashboard changed");
    await expect(read(path)).rejects.toThrow("dashboard changed");
    expect(seen.filter((request) => request.path === path)).toHaveLength(2);
    expect(sshMocks.ensureTunnel).toHaveBeenCalledTimes(1);
  });

  // @lat: [[scheduled-jobs#Inbox delivery#Passive dashboard discovery]]
  it("probes the Inbox through an existing SSH dashboard without starting or retargeting the tunnel", async () => {
    const { url } = await readinessServer({ status: 200 });
    const settings = remoteConnection({
      mode: "ssh",
      ssh: {
        ...remoteConnection({}).ssh,
        host: "host.test",
        username: "hermes",
      },
    });
    configMocks.getConnectionConfig.mockReturnValue(settings);
    sshMocks.tunnelUrl.mockReturnValue(url);
    sshMocks.tunnelGeneration.mockReturnValue(17);
    sshMocks.ensureDashboard.mockResolvedValue({
      port: 9119,
      token: "dashboard-token",
    });

    await expect(
      freshDashboardWebSocketUrl("work", "connection-active", true),
    ).rejects.toThrow("No active SSH dashboard");
    expect(sshMocks.ensureDashboard).not.toHaveBeenCalled();
    expect(sshMocks.ensureTunnel).not.toHaveBeenCalled();

    await expect(
      getDashboardStatus("default", "connection-active"),
    ).resolves.toMatchObject({ running: true });
    await expect(
      freshDashboardWebSocketUrl("work", "connection-active", true),
    ).resolves.toMatch(/^ws:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{64}$/);
    expect(relaySpy).toHaveBeenCalledWith(
      `${url.replace("http:", "ws:")}/api/ws?token=dashboard-token&profile=work`,
      expect.any(Function),
    );
    expect(sshMocks.ensureDashboard).toHaveBeenCalledTimes(1);
    expect(sshMocks.ensureTunnel).toHaveBeenCalledTimes(1);

    sshMocks.tunnelGeneration.mockReturnValue(18);
    await expect(
      freshDashboardWebSocketUrl("work", "connection-active", true),
    ).rejects.toThrow("No active SSH dashboard");
    expect(sshMocks.ensureTunnel).toHaveBeenCalledTimes(1);
  });
});

describe("sshDashboardConnectionFromTunnel", () => {
  it.each(["default", "work"])(
    "selects the %s Agent home on the shared token WebSocket upgrade",
    (profile) => {
      const remote = remoteDashboardConnectionFromConfig(
        remoteConnection({}),
        profile,
      );
      const ssh = sshDashboardConnectionFromTunnel(
        remoteConnection({ mode: "ssh" }),
        "http://127.0.0.1:18642",
        "ssh-dashboard-token",
        profile,
      );
      expect(new URL(remote!.wsUrl).searchParams.get("profile")).toBe(profile);
      expect(new URL(ssh!.wsUrl).searchParams.get("profile")).toBe(profile);
    },
  );

  it("builds an upstream dashboard websocket URL from an SSH tunnel", () => {
    const connection = sshDashboardConnectionFromTunnel(
      remoteConnection({ mode: "ssh" }),
      "http://127.0.0.1:18642/",
      "ssh-dashboard-token",
    );

    expect(connection).toMatchObject({
      baseUrl: "http://127.0.0.1:18642",
      mode: "ssh",
      token: "ssh-dashboard-token",
      wsUrl: "ws://127.0.0.1:18642/api/ws?token=ssh-dashboard-token",
    });
  });

  it("returns null when SSH dashboard tunnel settings are incomplete", () => {
    expect(
      sshDashboardConnectionFromTunnel(
        remoteConnection({ mode: "ssh" }),
        "",
        "ssh-dashboard-token",
      ),
    ).toBeNull();
    expect(
      sshDashboardConnectionFromTunnel(
        remoteConnection({ mode: "ssh" }),
        "http://127.0.0.1:18642",
        "",
      ),
    ).toBeNull();
  });

  it("ignores non-SSH modes", () => {
    expect(
      sshDashboardConnectionFromTunnel(
        remoteConnection({ mode: "remote" }),
        "http://127.0.0.1:18642",
        "ssh-dashboard-token",
      ),
    ).toBeNull();
  });
});

describe("probeDashboardWebSocket", () => {
  it("accepts dashboards that support the embedded chat websocket", async () => {
    const { url } = await startServer((_req, res) => {
      res.statusCode = 404;
      res.end();
    });
    server!.on("upgrade", (_req, socket) => {
      socket.write(
        "HTTP/1.1 101 Switching Protocols\r\n" +
          "Upgrade: websocket\r\n" +
          "Connection: Upgrade\r\n" +
          "\r\n",
      );
      socket.destroy();
    });

    await expect(
      probeDashboardWebSocket({
        baseUrl: url,
        wsUrl: url.replace("http:", "ws:") + "/api/ws?token=token",
        token: "token",
        mode: "remote",
      }),
    ).resolves.toBeUndefined();
  });

  it("rejects dashboards where REST works but embedded chat is disabled", async () => {
    const { url } = await startServer((_req, res) => {
      res.statusCode = 403;
      res.end("embedded chat disabled");
    });

    await expect(
      probeDashboardWebSocket({
        baseUrl: url,
        wsUrl: url.replace("http:", "ws:") + "/api/ws?token=token",
        token: "token",
        mode: "remote",
      }),
    ).rejects.toThrow(
      /WebSocket is unavailable \(403: embedded chat disabled\)/,
    );
  });
});
