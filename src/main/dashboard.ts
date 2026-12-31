import { stopDashboardProcess } from "./dashboard-process-stop";
import { createRoutingBridge } from "./chat-routing";
import { spawn, type ChildProcess } from "child_process";
import { randomBytes } from "crypto";
import { closeSync, existsSync, mkdirSync, openSync } from "fs";
import http from "http";
import https from "https";
import net from "net";
import { homedir } from "os";
import { join } from "path";
import {
  getActiveConnection,
  getConnectionConfig,
  type ConnectionConfig,
} from "./config";
import {
  getEnhancedPath,
  hermesCliArgs,
  hermesRuntimeKind,
  HERMES_HOME,
  HERMES_PYTHON,
  HERMES_REPO,
} from "./installer";
import { buildLocalDashboardCliArgs } from "./dashboard-launch";
import { dashboardWebSocketUrlForRenderer } from "./dashboard-websocket-relay";
import { ensureLocalDashboardCompatibility } from "./hermes-agent-compat";
import { HIDDEN_SUBPROCESS_OPTIONS } from "./process-options";
import {
  buildRemoteOAuthWsUrl,
  mintRemoteOAuthWsTicket,
  probeRemoteAuthMode,
  RemoteOAuthError,
  remoteOAuthSessionState,
  requestRemoteOAuthJson,
} from "./remote-oauth";
import {
  ensureSshTunnel,
  getSshTunnelGeneration,
  getSshTunnelUrl,
} from "./ssh-tunnel";
import { sshEnsureDashboard } from "./ssh-remote";
import { providerTargetRevision } from "./provider-request-target";
import {
  getActiveProfileNameSync,
  normalizeProfileName,
  profileHome,
} from "./utils";

export interface DashboardConnection {
  routingId?: string;
  baseUrl: string;
  wsUrl: string;
  token: string;
  authMode?: "token" | "oauth";
  mode: "local" | "remote" | "ssh";
  profile?: string;
  pid?: number;
  port?: number;
  logPath?: string;
  alreadyRunning?: boolean;
}

export interface DashboardStatus {
  supported: boolean;
  running: boolean;
  connection?: DashboardConnection;
  error?: string;
  logPath?: string;
  needsOAuthLogin?: boolean;
}

interface ManagedDashboard {
  proc: ChildProcess;
  connection: DashboardConnection;
}

const dashboards = new Map<string, ManagedDashboard>();
const stopping = new Map<ChildProcess, Promise<boolean>>();
const stoppingProfiles = new Map<string, Promise<boolean>>();
const starting = new Map<
  string,
  {
    promise: Promise<DashboardStatus>;
    controller: AbortController;
    cancellation: { requested: boolean };
  }
>();
let shutdownStarted = false;
let readySshDashboard:
  | {
      tunnelGeneration: number;
      revision: string;
      connection: DashboardConnection;
    }
  | undefined;

/** App quit closes launch admission permanently for this process. */
export function beginDashboardShutdown(): void {
  shutdownStarted = true;
}

function shutdownStatus(): DashboardStatus {
  return {
    supported: true,
    running: false,
    error: "Hermes Desktop is shutting down.",
  };
}

function stoppedStartupStatus(): DashboardStatus {
  return shutdownStarted
    ? shutdownStatus()
    : {
        supported: true,
        running: false,
        error: "Hermes dashboard startup was stopped.",
      };
}

function stopManagedProcess(proc: ChildProcess): Promise<boolean> {
  const existing = stopping.get(proc);
  if (existing) return existing;
  const pending = stopDashboardProcess(proc).finally(() =>
    stopping.delete(proc),
  );
  stopping.set(proc, pending);
  return pending;
}

function resolveProfile(profile?: string): string | undefined {
  return normalizeProfileName(profile ?? getActiveProfileNameSync());
}

function profileKey(profile?: string): string {
  return resolveProfile(profile) ?? "default";
}

function inactiveSshDashboardStatus(
  config: ConnectionConfig,
  connectionId?: unknown,
): DashboardStatus | null {
  if (
    config.mode !== "ssh" ||
    !connectionId ||
    connectionId === getActiveConnection().connectionId
  ) {
    return null;
  }
  return {
    supported: true,
    running: false,
    error:
      "Select this SSH connection before starting its dashboard; Hermes Desktop uses one SSH tunnel at a time.",
  };
}

function dashboardWsUrl(
  baseUrl: string,
  token: string,
  profile?: string,
): string {
  const url = new URL("/api/ws", baseUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("token", token);
  if (profile) url.searchParams.set("profile", profile);
  return url.toString();
}

function normalizeRemoteDashboardBaseUrl(value: string): string | null {
  const raw = value.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    url.hash = "";
    url.search = "";
    url.pathname = url.pathname.replace(/\/+$/, "");
    if (url.pathname === "/v1" || url.pathname === "/api") {
      url.pathname = "";
    }
    return url.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

export function remoteDashboardConnectionFromConfig(
  config: ConnectionConfig,
  profile?: string,
): DashboardConnection | null {
  if (config.mode !== "remote") return null;
  const baseUrl = normalizeRemoteDashboardBaseUrl(config.remoteUrl);
  const token = config.apiKey.trim();
  const selectedProfile = resolveProfile(profile);
  const authMode = config.remoteAuthMode === "oauth" ? "oauth" : "token";
  if (!baseUrl || (authMode === "token" && !token)) return null;
  return {
    baseUrl,
    wsUrl:
      authMode === "oauth"
        ? ""
        : dashboardWsUrl(
            baseUrl,
            token,
            profile === "default" ? profile : selectedProfile,
          ),
    token: authMode === "oauth" ? "" : token,
    authMode,
    mode: "remote",
    profile: selectedProfile,
  };
}

export function sshDashboardConnectionFromTunnel(
  config: ConnectionConfig,
  baseUrl: string | null,
  token: string,
  profile?: string,
): DashboardConnection | null {
  if (config.mode !== "ssh") return null;
  const normalizedBaseUrl = normalizeRemoteDashboardBaseUrl(baseUrl || "");
  const cleanToken = token.trim();
  const selectedProfile = resolveProfile(profile);
  if (!normalizedBaseUrl || !cleanToken) return null;
  return {
    baseUrl: normalizedBaseUrl,
    wsUrl: dashboardWsUrl(
      normalizedBaseUrl,
      cleanToken,
      profile === "default" ? profile : selectedProfile,
    ),
    token: cleanToken,
    authMode: "token",
    mode: "ssh",
    profile: selectedProfile,
  };
}

async function sshDashboardConnectionFromConfig(
  config: ConnectionConfig,
  profile?: string,
): Promise<DashboardConnection | null> {
  if (config.mode !== "ssh" || !config.ssh) return null;

  // Start `hermes dashboard` on the remote and tunnel to it (full parity with
  // local mode). NB: the dashboard is NOT a /v1 superset — web_server.py has no
  // /v1 chat routes (those live only on the gateway api_server, port 8642).
  // This tunnel serves the /api/* set and the /api/ws chat WebSocket, gated by
  // the dashboard session token, which is the SSH credential here. Returns
  // null when the remote can't run the dashboard (no Node / no web dist) —
  // the caller then falls back to legacy over the gateway /v1 tunnel.
  const dash = await sshEnsureDashboard(config.ssh, profile);
  if (shutdownStarted) throw new Error("Hermes Desktop is shutting down.");
  if (!dash) return null;

  await ensureSshTunnel({ ...config.ssh, remotePort: dash.port });
  if (shutdownStarted) throw new Error("Hermes Desktop is shutting down.");
  return sshDashboardConnectionFromTunnel(
    config,
    getSshTunnelUrl(),
    dash.token,
    profile,
  );
}

function getManagedDashboard(profile?: string): ManagedDashboard | undefined {
  const key = profileKey(profile);
  const managed = dashboards.get(key);
  if (!managed) return undefined;
  if (managed.proc.exitCode === null && !managed.proc.killed) return managed;
  dashboards.delete(key);
  return undefined;
}

function unsupportedReasonForLocalSpawn(): string | undefined {
  if (!existsSync(HERMES_REPO)) {
    return `Hermes repo not found at ${HERMES_REPO}.`;
  }
  if (!existsSync(HERMES_PYTHON)) {
    return `Hermes Python environment not found at ${HERMES_PYTHON}.`;
  }
  return undefined;
}

function dashboardLogPath(profile: string | undefined): string {
  const dir = profileHome(profile);
  mkdirSync(dir, { recursive: true });
  return join(dir, "dashboard-stderr.log");
}

function dashboardHasPrebuiltWebDist(): boolean {
  return existsSync(join(HERMES_REPO, "hermes_cli", "web_dist", "index.html"));
}

async function getFreePort(): Promise<number> {
  const preferred = Number(process.env.HERMES_DESKTOP_DASHBOARD_PORT);
  if (Number.isInteger(preferred) && preferred > 0 && preferred < 65536) {
    if (await isPortFree(preferred)) return preferred;
  }

  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port =
        typeof address === "object" && address !== null ? address.port : 0;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => {
      server.close(() => resolve(true));
    });
  });
}

class DashboardHttpError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
    readonly responseIsHtml: boolean,
  ) {
    super(message);
    this.name = "DashboardHttpError";
  }
}

function requestJson(
  url: string,
  token: string,
  timeoutMs = 2_000,
  signal?: AbortSignal,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const client = parsed.protocol === "https:" ? https : http;
    const req = client.request(
      parsed,
      {
        method: "GET",
        ...(signal ? { signal } : {}),
        headers: {
          "Content-Type": "application/json",
          "X-Hermes-Session-Token": token,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("error", reject);
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          const statusCode = res.statusCode ?? 500;
          const responseIsHtml =
            String(res.headers["content-type"] ?? "")
              .toLowerCase()
              .includes("text/html") || /^\s*<(?:!doctype|html)/i.test(text);
          if (statusCode >= 400) {
            reject(
              new DashboardHttpError(
                `${res.statusCode}: ${text || res.statusMessage}`,
                statusCode,
                responseIsHtml,
              ),
            );
            return;
          }
          if (responseIsHtml) {
            reject(new Error(`Expected JSON from ${url} but received HTML.`));
            return;
          }
          if (!text) {
            resolve(null);
            return;
          }
          try {
            resolve(JSON.parse(text));
          } catch {
            reject(
              new Error(
                `Invalid JSON from ${url} (status ${res.statusCode}): ${text.slice(
                  0,
                  200,
                )}`,
              ),
            );
          }
        });
      },
    );
    req.on("error", reject);
    req.setTimeout(timeoutMs, () => {
      req.destroy(
        new Error(
          `Timed out connecting to Hermes dashboard after ${timeoutMs}ms`,
        ),
      );
    });
    req.end();
  });
}

// @lat: [[scheduled-jobs#Fresh dashboard transport readiness]]
async function verifyDashboardProtectedAccess(
  baseUrl: string,
  request: (url: string) => Promise<unknown>,
): Promise<void> {
  try {
    await request(`${baseUrl}/api/sessions?limit=1`);
  } catch (error) {
    if (
      !(
        error instanceof DashboardHttpError || error instanceof RemoteOAuthError
      ) ||
      error.statusCode !== 503 ||
      error.responseIsHtml !== false
    ) {
      throw error;
    }
    // Fresh Agent stores have no state.db before their first session. Keep
    // verification on this exact authenticated transport; 503 alone is not
    // readiness, and the caller must still verify the chat WebSocket.
    await request(`${baseUrl}/api/profiles`);
  }
}

export function probeDashboardWebSocket(
  connection: DashboardConnection,
  timeoutMs = 2_000,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(connection.wsUrl);
    const client = parsed.protocol === "wss:" ? https : http;
    parsed.protocol = parsed.protocol === "wss:" ? "https:" : "http:";
    const req = client.request(parsed, {
      method: "GET",
      ...(signal ? { signal } : {}),
      headers: {
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Key": randomBytes(16).toString("base64"),
        "Sec-WebSocket-Version": "13",
      },
    });

    let settled = false;
    const finish = (err?: Error): void => {
      if (settled) return;
      settled = true;
      req.destroy();
      if (err) reject(err);
      else resolve();
    };

    req.on("upgrade", (_res, socket) => {
      socket.destroy();
      finish();
    });
    req.on("response", (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf8").trim();
        finish(
          new Error(
            `Hermes dashboard chat WebSocket is unavailable (${res.statusCode}${
              body ? `: ${body.slice(0, 160)}` : ""
            })`,
          ),
        );
      });
    });
    req.on("error", (err) => finish(err));
    req.setTimeout(timeoutMs, () => {
      finish(
        new Error(
          `Timed out connecting to Hermes dashboard chat WebSocket after ${timeoutMs}ms`,
        ),
      );
    });
    req.end();
  });
}

async function waitForDashboardReady(
  connection: DashboardConnection,
  timeoutMs = 45_000,
  signal?: AbortSignal,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    if (shutdownStarted) throw new Error("Hermes Desktop is shutting down.");
    signal?.throwIfAborted();
    try {
      await requestJson(
        `${connection.baseUrl}/api/status`,
        connection.token,
        2_000,
        signal,
      );
      signal?.throwIfAborted();
      return;
    } catch (err) {
      if (shutdownStarted || signal?.aborted) throw err;
      lastError = err;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  const message =
    lastError instanceof Error
      ? lastError.message
      : "dashboard did not respond";
  throw new Error(`Timed out waiting for Hermes dashboard: ${message}`);
}

function dashboardStatusRequiresOAuth(status: unknown): boolean {
  return (
    typeof status === "object" &&
    status !== null &&
    (status as { auth_required?: unknown }).auth_required === true
  );
}

function errorNeedsOAuthLogin(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { needsOAuthLogin?: unknown }).needsOAuthLogin === true
  );
}

export async function getRemoteDashboardStatusForConfig(
  config: ConnectionConfig,
  profile?: string,
): Promise<DashboardStatus> {
  if (config.remoteChatTransport === "legacy") {
    return {
      supported: false,
      running: false,
      error: "Remote dashboard transport is disabled in Settings.",
    };
  }

  const baseUrl = normalizeRemoteDashboardBaseUrl(config.remoteUrl);
  if (!baseUrl) {
    return {
      supported: true,
      running: false,
      error: "Remote dashboard transport needs a valid dashboard URL.",
    };
  }

  let connection: DashboardConnection | undefined;
  try {
    const detected = await probeRemoteAuthMode(baseUrl);
    connection =
      remoteDashboardConnectionFromConfig(
        { ...config, remoteAuthMode: detected.authMode },
        profile,
      ) ?? undefined;

    if (detected.authMode === "oauth") {
      if (!connection) throw new Error("Could not resolve remote OAuth URL.");
      const sessionState = await remoteOAuthSessionState(baseUrl);
      if (!sessionState.signedIn) {
        return {
          supported: true,
          running: false,
          connection,
          needsOAuthLogin: true,
          error: "Sign in with your browser to connect to this remote gateway.",
        };
      }

      await verifyDashboardProtectedAccess(baseUrl, requestRemoteOAuthJson);
      const ticket = await mintRemoteOAuthWsTicket(baseUrl);
      await probeDashboardWebSocket({
        ...connection,
        wsUrl: buildRemoteOAuthWsUrl(baseUrl, ticket, profile),
      });
      return { supported: true, running: true, connection };
    }

    if (!connection) {
      return {
        supported: true,
        running: false,
        error:
          "Remote dashboard transport needs a session token for this gateway.",
      };
    }

    const sessionToken = connection.token;
    await verifyDashboardProtectedAccess(connection.baseUrl, (url) =>
      requestJson(url, sessionToken),
    );
    await probeDashboardWebSocket(connection);

    return { supported: true, running: true, connection };
  } catch (err) {
    return {
      supported: true,
      running: false,
      connection,
      needsOAuthLogin: errorNeedsOAuthLogin(err),
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function getSshDashboardStatusForConfig(
  config: ConnectionConfig,
  profile?: string,
): Promise<DashboardStatus> {
  if (config.sshChatTransport === "legacy") {
    return {
      supported: false,
      running: false,
      error: "SSH dashboard transport is disabled in Settings.",
    };
  }

  if (!config.ssh?.host || !config.ssh.username) {
    return {
      supported: true,
      running: false,
      error: "SSH dashboard transport needs a configured host and username.",
    };
  }

  let connection: DashboardConnection | null = null;
  try {
    connection = await sshDashboardConnectionFromConfig(config, profile);
  } catch (err) {
    return {
      supported: true,
      running: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  if (!connection) {
    return {
      supported: true,
      running: false,
      error:
        "SSH dashboard transport needs an active tunnel and API_SERVER_KEY on the remote Hermes host.",
    };
  }

  const generation = getSshTunnelGeneration();
  try {
    const status = await requestJson(
      `${connection.baseUrl}/api/status`,
      connection.token,
    );
    if (dashboardStatusRequiresOAuth(status)) {
      return {
        supported: true,
        running: false,
        connection,
        error:
          "SSH dashboard requires OAuth browser authentication. Token-based dashboard over SSH is supported now; OAuth ticket flow is not wired in Hermes One yet.",
      };
    }

    await verifyDashboardProtectedAccess(connection.baseUrl, (url) =>
      requestJson(url, connection.token),
    );
    await probeDashboardWebSocket(connection);

    if (generation === getSshTunnelGeneration()) {
      readySshDashboard = {
        tunnelGeneration: generation,
        revision: providerTargetRevision(config),
        connection,
      };
    }
    return { supported: true, running: true, connection };
  } catch (err) {
    return {
      supported: true,
      running: false,
      connection,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function getDashboardStatus(
  profile?: string,
  connectionId?: unknown,
): Promise<DashboardStatus> {
  if (shutdownStarted) return shutdownStatus();
  const config = getConnectionConfig(connectionId);
  const mode =
    config.mode === "remote" || config.mode === "ssh" ? config.mode : "local";
  if (mode === "remote")
    return getRemoteDashboardStatusForConfig(config, profile);
  if (mode === "ssh") {
    const inactive = inactiveSshDashboardStatus(config, connectionId);
    if (inactive) return inactive;
    return getSshDashboardStatusForConfig(config, profile);
  }

  const managed = getManagedDashboard(profile);
  if (managed) {
    return {
      supported: true,
      running: true,
      connection: { ...managed.connection, alreadyRunning: true },
      logPath: managed.connection.logPath,
    };
  }

  const unsupported = unsupportedReasonForLocalSpawn();
  if (unsupported) {
    return { supported: false, running: false, error: unsupported };
  }

  return {
    supported: true,
    running: false,
    logPath: dashboardLogPath(resolveProfile(profile)),
  };
}

function existingSshDashboard(
  config: ConnectionConfig,
  connectionId: unknown,
): DashboardConnection | undefined {
  const cached = readySshDashboard;
  if (
    config.sshChatTransport === "legacy" ||
    inactiveSshDashboardStatus(config, connectionId) ||
    !cached ||
    cached.tunnelGeneration !== getSshTunnelGeneration() ||
    cached.connection.baseUrl !== getSshTunnelUrl() ||
    cached.revision !== providerTargetRevision(config)
  )
    return;
  return cached.connection;
}

/** Capture one already-connected dashboard for related main-process reads.
 * Never start a process, discover a new port or move an SSH tunnel. */
export function existingDashboardReader(
  config: ConnectionConfig,
  profile: string,
  connectionId: string,
): ((path: string) => Promise<unknown>) | undefined {
  const current = (): DashboardConnection | undefined => {
    if (shutdownStarted) return;
    if (config.mode === "ssh")
      return existingSshDashboard(config, connectionId);
    if (config.mode === "local")
      return getManagedDashboard(profile)?.connection;
    return;
  };
  const connection = current();
  if (!connection) return;
  // An SSH status probe rebuilds the WebSocket connection even when the
  // authenticated HTTP endpoint serving this profile-scoped read is unchanged.
  const ssh = config.mode === "ssh" ? readySshDashboard : undefined;
  const check = (): void => {
    const active = current();
    if (active === connection) return;
    if (
      ssh &&
      active &&
      readySshDashboard?.tunnelGeneration === ssh.tunnelGeneration &&
      readySshDashboard.revision === ssh.revision &&
      active.baseUrl === connection.baseUrl &&
      active.token === connection.token
    )
      return;
    throw new Error("Agent dashboard changed. Reload history.");
  };
  return async (path) => {
    check();
    const data = await requestJson(
      connection.baseUrl + path,
      connection.token,
      10000,
    );
    check();
    return data;
  };
}

export async function freshDashboardWebSocketUrl(
  profile?: string,
  connectionId?: unknown,
  existingOnly = false,
): Promise<string> {
  if (shutdownStarted) throw new Error("Hermes Desktop is shutting down.");
  const config = getConnectionConfig(connectionId);
  if (
    existingOnly &&
    ((config.mode === "remote" && config.remoteChatTransport === "legacy") ||
      (config.mode === "ssh" && config.sshChatTransport === "legacy"))
  ) {
    throw new Error("Dashboard transport is disabled.");
  }
  if (existingOnly && config.mode === "ssh") {
    const connection = existingSshDashboard(config, connectionId);
    if (!connection) throw new Error("No active SSH dashboard.");
    const url = dashboardWsUrl(
      connection.baseUrl,
      connection.token,
      profile ?? connection.profile,
    );
    return dashboardWebSocketUrlForRenderer(url);
  }
  if (config.mode === "remote") {
    const baseUrl = normalizeRemoteDashboardBaseUrl(config.remoteUrl);
    if (!baseUrl) throw new Error("Remote dashboard URL is invalid.");
    const detected = await probeRemoteAuthMode(baseUrl);
    if (detected.authMode === "oauth") {
      const ticket = await mintRemoteOAuthWsTicket(baseUrl);
      return dashboardWebSocketUrlForRenderer(
        buildRemoteOAuthWsUrl(baseUrl, ticket, profile),
      );
    }
    const connection = remoteDashboardConnectionFromConfig(
      { ...config, remoteAuthMode: "token" },
      profile,
    );
    if (!connection) {
      throw new Error("Remote dashboard session token is missing.");
    }
    return dashboardWebSocketUrlForRenderer(connection.wsUrl);
  }

  const status = await getDashboardStatus(profile, connectionId);
  if (!status.running || !status.connection?.wsUrl) {
    throw new Error(status.error || "Dashboard WebSocket is unavailable.");
  }
  return dashboardWebSocketUrlForRenderer(status.connection.wsUrl);
}

// @lat: [[connections#Session locations#Connection-explicit dashboard transport]]
export async function startDashboard(
  profile?: string,
  connectionId?: unknown,
): Promise<DashboardStatus> {
  if (shutdownStarted) return shutdownStatus();
  const config = getConnectionConfig(connectionId);
  const mode =
    config.mode === "remote" || config.mode === "ssh" ? config.mode : "local";
  if (mode === "remote")
    return getRemoteDashboardStatusForConfig(config, profile);
  if (mode === "ssh") {
    const inactive = inactiveSshDashboardStatus(config, connectionId);
    if (inactive) return inactive;
    return getSshDashboardStatusForConfig(config, profile);
  }

  const resolvedProfile = resolveProfile(profile);
  const key = resolvedProfile ?? "default";
  const pending = starting.get(key);
  if (pending) return pending.promise;
  const controller = new AbortController();
  const cancellation = { requested: false };
  const launch = startLocalDashboard(resolvedProfile, key, controller).then(
    (result) =>
      shutdownStarted || cancellation.requested
        ? stoppedStartupStatus()
        : result,
  );
  const entry = { promise: launch, controller, cancellation };
  starting.set(key, entry);
  try {
    return await launch;
  } finally {
    if (starting.get(key) === entry) starting.delete(key);
  }
}

async function startLocalDashboard(
  resolvedProfile: string | undefined,
  key: string,
  controller: AbortController,
): Promise<DashboardStatus> {
  const existing = dashboards.get(key);
  if (existing && existing.proc.exitCode === null && !existing.proc.killed) {
    return {
      supported: true,
      running: true,
      connection: { ...existing.connection, alreadyRunning: true },
      logPath: existing.connection.logPath,
    };
  }

  const unsupported = unsupportedReasonForLocalSpawn();
  if (unsupported) {
    return { supported: false, running: false, error: unsupported };
  }

  const compat = ensureLocalDashboardCompatibility();
  const compatWarning = compat.ok
    ? ""
    : compat.error
      ? `${compat.detail}: ${compat.error}`
      : compat.detail;

  const token = randomBytes(24).toString("hex");
  const port = await getFreePort();
  // A launch admitted before quit may still be waiting for its port. Nothing
  // after this check awaits before registering the owned process.
  if (shutdownStarted || controller.signal.aborted)
    return stoppedStartupStatus();
  const baseUrl = `http://127.0.0.1:${port}`;
  const logPath = dashboardLogPath(resolvedProfile);
  const stderrFd = openSync(logPath, "a");
  const hasPrebuiltWebDist = dashboardHasPrebuiltWebDist();
  const cliArgs = buildLocalDashboardCliArgs(resolvedProfile, port, {
    skipBuild: hasPrebuiltWebDist,
    headless:
      typeof hermesRuntimeKind === "function" &&
      hermesRuntimeKind() === "managed",
  });

  let proc: ChildProcess;
  const bridge = createRoutingBridge(cliArgs);
  try {
    proc = spawn(HERMES_PYTHON, bridge?.args ?? hermesCliArgs(cliArgs), {
      cwd: HERMES_REPO,
      env: {
        ...process.env,
        PATH: getEnhancedPath(),
        HOME: process.env.HOME || homedir(),
        HERMES_HOME,
        HERMES_DASHBOARD_SESSION_TOKEN: token,
        HERMES_DESKTOP: "1",
        ...(bridge && { HERMES_ONE_ROUTE_DIR: bridge.directory }),
        ...(hasPrebuiltWebDist
          ? { HERMES_WEB_DIST: join(HERMES_REPO, "hermes_cli", "web_dist") }
          : {}),
      },
      stdio: ["ignore", "ignore", stderrFd],
      detached: false,
      ...HIDDEN_SUBPROCESS_OPTIONS,
    });
  } catch (err) {
    bridge?.dispose();
    closeSync(stderrFd);
    return {
      supported: true,
      running: false,
      logPath,
      error: err instanceof Error ? err.message : String(err),
    };
  }
  closeSync(stderrFd);
  if (bridge) {
    proc.once("error", bridge.dispose);
    proc.once("exit", bridge.dispose);
  }

  const connection: DashboardConnection = {
    baseUrl,
    wsUrl: dashboardWsUrl(baseUrl, token),
    token,
    authMode: "token",
    mode: "local",
    profile: resolvedProfile,
    pid: proc.pid,
    port,
    logPath,
  };

  dashboards.set(key, { proc, connection });
  proc.once("exit", (code, signal) => {
    if (dashboards.get(key)?.proc === proc) dashboards.delete(key);
    controller.abort(
      new Error(`Hermes dashboard exited during startup (${signal || code}).`),
    );
  });

  try {
    await waitForDashboardReady(
      connection,
      hasPrebuiltWebDist ? 45_000 : 180_000,
      controller.signal,
    );
    if (shutdownStarted) throw new Error("Hermes Desktop is shutting down.");
    await probeDashboardWebSocket(connection, 5_000, controller.signal);
    // Registration runs before serve starts. Older or isolated Agents leave
    // the marker absent and should never wait for a routing catalog.
    if (bridge && existsSync(join(bridge.directory, "ready"))) {
      connection.routingId = bridge.id;
    }
  } catch (err) {
    if (dashboards.get(key)?.proc === proc) dashboards.delete(key);
    await stopManagedProcess(proc);
    return {
      supported: true,
      running: false,
      logPath,
      error: [
        err instanceof Error ? err.message : String(err),
        compatWarning ? `compatibility: ${compatWarning}` : "",
      ]
        .filter(Boolean)
        .join("; "),
    };
  }

  if (shutdownStarted) return shutdownStatus();
  if (controller.signal.aborted)
    return {
      supported: true,
      running: false,
      logPath,
      error:
        controller.signal.reason instanceof Error
          ? controller.signal.reason.message
          : "Hermes dashboard exited during startup.",
    };
  return { supported: true, running: true, connection, logPath };
}

export async function stopDashboard(profile?: string): Promise<boolean> {
  const key = profileKey(profile);
  const launch = starting.get(key);
  starting.delete(key);
  if (launch) launch.cancellation.requested = true;
  launch?.controller.abort();
  const managed = dashboards.get(key);
  if (!managed) return stoppingProfiles.get(key) ?? true;
  dashboards.delete(key);
  const pending = stopManagedProcess(managed.proc).finally(() => {
    if (stoppingProfiles.get(key) === pending) stoppingProfiles.delete(key);
  });
  stoppingProfiles.set(key, pending);
  return pending;
}

export async function stopAllDashboards(): Promise<void> {
  const launches = [...starting.values()].map((entry) => entry.promise);
  const keys = new Set([...dashboards.keys(), ...starting.keys()]);
  const pending = [...keys].map((key) => stopDashboard(key));
  // Include already admitted stops after their profile entries were removed.
  const results = await Promise.all([...pending, ...stopping.values()]);
  if (results.some((success) => !success))
    console.warn("[SHUTDOWN] A managed dashboard did not confirm termination.");
  // Drain the launches captured before stop removed their admission entries.
  // Cancelled pre-spawn starts create no child and readiness probes stop retrying.
  await Promise.allSettled(launches);
}
