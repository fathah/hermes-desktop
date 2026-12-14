import { providerTargetRevision } from "./provider-request-target";
import { ChildProcess, spawn } from "child_process";
import { createHash, randomUUID } from "crypto";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  appendFileSync,
  unlinkSync,
  rmSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  closeSync,
} from "fs";
import { join } from "path";
import { homedir, tmpdir } from "os";
import http from "http";
import https from "https";
import net from "net";
import { StringDecoder } from "string_decoder";
import WebSocket from "ws";
import {
  HERMES_HOME,
  HERMES_REPO,
  HERMES_PYTHON,
  hermesCliArgs,
  hermesPythonArgs,
  hermesRuntimeKind,
  getEnhancedPath,
} from "./installer";
import {
  getApiServerKey,
  getActiveConnection,
  getConnectionConfig,
  getConfigValue,
  getModelConfig,
  readEnv,
  type ConnectionConfig,
} from "./config";
import {
  getSshTunnelUrl,
  getSshTunnelGeneration,
  isSshTunnelActive,
  isSshTunnelHealthy,
  ensureSshTunnel,
} from "./ssh-tunnel";
import {
  pidIsAliveAs,
  stripAnsi,
  profileHome,
  profilePaths,
  normalizeProfileName,
  getActiveProfileNameSync,
} from "./utils";
import { getProfilePort } from "./gateway-ports";
import { isMultiplexGatewayRunning } from "./gateway-liveness";
import {
  collectGatewayRequestValue,
  promptSudoPassword,
  promptSecretValue,
} from "./gatewayPrompt";
import { getSecret } from "./secrets";
import { readModels } from "./models";
import { normalizeModelEndpointUrl } from "../shared/model-endpoint";
import { providerListSafe } from "./secrets";
import { HIDDEN_SUBPROCESS_OPTIONS } from "./process-options";
import { type Attachment, escapeXmlAttr } from "../shared/attachments";
import { type SessionModelOverride } from "../shared/model-override";
import {
  gatewayApprovalRequestId,
  normalizeApprovalRequest,
  type ApprovalChoice,
  type ChatApprovalRequest,
} from "../shared/chat-approval";
import {
  OPENAI_COMPAT_PROVIDERS,
  customProviderEnvKey,
} from "../shared/url-key-map";
import {
  chatToolEventFromPayload,
  chatToolProgressLabel,
  type ChatToolEvent,
} from "../shared/chat-stream";
import {
  chatToolEventFromRunEvent,
  parseRunSseBlock,
  runCompletedUsage,
  runEventReasoningText,
  supportsHermesRunsTransport,
  type HermesApiCapabilities,
} from "./run-stream";
import {
  gatewayCompletionSuffix,
  gatewayMessageCompleteText,
  gatewayMessageDelta,
  gatewayReasoningText,
  gatewayToolEvent,
  gatewayUsage,
  type GatewayEvent,
} from "./tui-gateway-stream";
import {
  hostDerivedEnvKeyForUrl,
  shouldPruneOpenRouterApiKey,
} from "./host-derived-env";
import {
  sanitizeAgentCommandInventory,
  sanitizeAgentRuntimeInfo,
} from "../shared/agent-capabilities";
import {
  GATEWAY_WINDOW_REQUESTS,
  gatewayClarifyResult,
  gatewayRequestRecord,
  normalizeGatewayServerRequestEvent,
  parseGatewayServerRequest,
  type GatewayClarifyQuestion,
  type GatewayServerRequest,
} from "../shared/gateway-server-requests";

/**
 * Resolve which profile a gateway call targets. An explicit profile always
 * wins; otherwise we fall back to the file-backed active profile so that
 * callers without a profile argument (health polling, status, app-exit)
 * operate on whatever the desktop is currently showing — not a hardcoded
 * "default". Returns `undefined` for the default profile (matching the
 * profileHome/readEnv/getProfilePort convention).
 */
function resolveProfile(profile?: string): string | undefined {
  return normalizeProfileName(profile ?? getActiveProfileNameSync());
}

/** Map a resolved profile to the key used in the per-profile process maps. */
function profileKey(profile?: string): string {
  return resolveProfile(profile) ?? "default";
}

/**
 * Normalise a remote-mode URL the user typed into the connection
 * settings.  Strips trailing slashes and, importantly, a trailing
 * `/v1` segment — callers append `/v1/<path>` themselves, so leaving
 * the user's `/v1` would produce `http://host/v1/v1/chat/completions`
 * → 404.  Reported as #266 (multiple users entered the URL "with
 * /v1" because the gateway's curl examples show that form).
 *
 * Also tolerates trailing whitespace and the rare `/v1/` (slash-suffixed)
 * form.  Returns the cleaned string.
 */
export function normaliseRemoteUrl(raw: string): string {
  let url = (raw || "").trim();
  // Strip trailing slashes
  url = url.replace(/\/+$/, "");
  // Strip trailing `/v1` (callers append /v1/<path> themselves)
  url = url.replace(/\/v1$/i, "");
  return url;
}

export function getApiUrl(
  profile?: string,
  conn: ConnectionConfig = getConnectionConfig(),
): string {
  if (conn.mode === "ssh") {
    const sshUrl = getSshTunnelUrl(sshCredential(conn)?.owner, conn.ssh);
    if (sshUrl) return normaliseRemoteUrl(sshUrl);
    throw new Error("SSH tunnel is not active");
  }
  if (conn.mode === "remote" && conn.remoteUrl) {
    return normaliseRemoteUrl(conn.remoteUrl);
  }
  // Local mode: each profile's gateway binds its own port so they can run
  // concurrently. Address the active (or explicitly requested) profile's
  // gateway rather than a fixed 8642 — that constant would always resolve to
  // whichever gateway grabbed the port first, regardless of active profile.
  return `http://127.0.0.1:${getProfilePort(resolveProfile(profile))}`;
}

export function isRemoteMode(
  conn: ConnectionConfig = getConnectionConfig(),
): boolean {
  const mode = conn.mode;
  return mode === "remote" || mode === "ssh";
}

/** True only for pure remote HTTP — SSH tunnel has full local access via SSH exec */
export function isRemoteOnlyMode(
  conn: ConnectionConfig = getConnectionConfig(),
): boolean {
  return conn.mode === "remote";
}

// Compatibility API calls use the selected machine only. Never combine a
// credential from one forward with a replacement port or another SSH host.
let selectedSshCredential:
  | {
      owner: string;
      generation: number;
      revision: string;
      key: string;
    }
  | undefined;

export function setSshRemoteApiKey(
  key: string,
  conn: ConnectionConfig,
  owner = "",
): void {
  if (conn.mode !== "ssh" || !getSshTunnelUrl(owner, conn.ssh)) return;
  selectedSshCredential = {
    owner,
    key,
    generation: getSshTunnelGeneration(owner),
    revision: providerTargetRevision(conn),
  };
}

function sshCredential(conn: ConnectionConfig): typeof selectedSshCredential {
  const saved = selectedSshCredential;
  if (
    saved &&
    saved.revision === providerTargetRevision(conn) &&
    (!saved.owner || getActiveConnection().connectionId === saved.owner) &&
    saved.generation === getSshTunnelGeneration(saved.owner) &&
    getSshTunnelUrl(saved.owner, conn.ssh)
  )
    return saved;
  return undefined;
}

export function getRemoteAuthHeader(
  conn: ConnectionConfig = getConnectionConfig(),
): Record<string, string> {
  if (conn.mode === "ssh") {
    const key = sshCredential(conn)?.key;
    if (key) return { Authorization: `Bearer ${key}` };
    return {};
  }
  if (
    conn.mode === "remote" &&
    conn.remoteAuthMode !== "oauth" &&
    conn.apiKey
  ) {
    return { Authorization: `Bearer ${conn.apiKey}` };
  }
  return {};
}

function getApiAuthHeaders(
  profile?: string,
  conn: ConnectionConfig = getConnectionConfig(),
): Record<string, string> {
  const headers: Record<string, string> = {
    ...getRemoteAuthHeader(conn),
  };
  // Local API server key (API_SERVER_KEY in the profile's .env /
  // config.yaml) only applies in local mode — in remote/SSH mode the
  // remote endpoint's own auth header is authoritative.
  if (!isRemoteMode(conn)) {
    const apiServerKey = getApiServerKey(profile);
    if (apiServerKey) {
      headers.Authorization = `Bearer ${apiServerKey}`;
    }
  }
  return headers;
}

function getJsonApiHeaders(
  profile: string | undefined,
  bodyBuf: Buffer,
  conn: ConnectionConfig = getConnectionConfig(),
): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "Content-Length": String(bodyBuf.length),
    ...getApiAuthHeaders(profile, conn),
  };
}

function capabilityCacheKey(
  profile?: string,
  conn: ConnectionConfig = getConnectionConfig(),
): string {
  const auth = getApiAuthHeaders(profile, conn).Authorization ?? "";
  const authScope = auth
    ? createHash("sha256").update(auth).digest("hex")
    : "anon";
  return `${getApiUrl(profile, conn)}|${authScope}`;
}

async function getApiCapabilities(
  profile?: string,
  conn: ConnectionConfig = getConnectionConfig(),
): Promise<HermesApiCapabilities | null> {
  let key: string;
  try {
    key = capabilityCacheKey(profile, conn);
  } catch {
    return null;
  }
  const cached = capabilitiesCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const url = `${getApiUrl(profile, conn)}/v1/capabilities`;
  const requester = url.startsWith("https") ? https : http;
  const value = await new Promise<HermesApiCapabilities | null>((resolve) => {
    let done = false;
    let timeout: NodeJS.Timeout | null = null;
    const finish = (result: HermesApiCapabilities | null): void => {
      if (done) return;
      done = true;
      if (timeout) clearTimeout(timeout);
      resolve(result);
    };
    const req = requester.request(
      url,
      {
        method: "GET",
        headers: getApiAuthHeaders(profile, conn),
        timeout: CAPABILITIES_TIMEOUT_MS,
      },
      (res) => {
        let raw = "";
        res.on("data", (chunk) => {
          raw += chunk.toString();
        });
        res.on("end", () => {
          if (res.statusCode !== 200) {
            finish(null);
            return;
          }
          try {
            finish(JSON.parse(raw) as HermesApiCapabilities);
          } catch {
            finish(null);
          }
        });
      },
    );
    req.on("timeout", () => {
      req.destroy();
      finish(null);
    });
    req.on("error", () => finish(null));
    timeout = setTimeout(() => {
      req.destroy();
      finish(null);
    }, CAPABILITIES_TIMEOUT_MS);
    req.end();
  });
  capabilitiesCache.set(key, {
    value,
    expiresAt: Date.now() + CAPABILITIES_CACHE_MS,
  });
  return value;
}

function resolveRemoteApiKey(url: string, apiKey?: string): string {
  if (apiKey !== undefined) return apiKey;

  const conn = getConnectionConfig();
  if (conn.mode !== "remote" || !conn.apiKey || !conn.remoteUrl) return "";
  if (normaliseRemoteUrl(conn.remoteUrl) !== normaliseRemoteUrl(url)) {
    return "";
  }
  if (conn.remoteAuthMode === "oauth") return "";
  return conn.apiKey;
}

export async function ensureSshTunnelIfNeeded(): Promise<void> {
  const conn = getConnectionConfig();
  if (
    conn.mode === "ssh" &&
    (!isSshTunnelActive() || !(await isSshTunnelHealthy()))
  ) {
    await ensureSshTunnel(conn.ssh);
  }
}

function audioExtensionForMime(mimeType: string): string {
  const type = mimeType.split(";", 1)[0].trim().toLowerCase();
  if (type === "audio/mp4") return ".m4a";
  if (type === "audio/mpeg") return ".mp3";
  if (type === "audio/ogg") return ".ogg";
  if (type === "audio/wav" || type === "audio/x-wav") return ".wav";
  if (type === "audio/flac") return ".flac";
  if (type === "video/webm" || type === "audio/webm") return ".webm";
  return ".webm";
}

function transcribeAudioViaLocalPython(
  audio: Uint8Array,
  mimeType: string,
  profile?: string,
): Promise<string> {
  if (!existsSync(HERMES_PYTHON) || !existsSync(HERMES_REPO)) {
    throw new Error(
      "Voice input needs a local Hermes Agent install with speech-to-text support.",
    );
  }

  const dir = mkdtempSync(join(tmpdir(), "hermes-desktop-stt-"));
  const audioPath = join(dir, `speech${audioExtensionForMime(mimeType)}`);
  writeFileSync(audioPath, Buffer.from(audio));

  const script = [
    "import json, sys",
    "from tools.transcription_tools import transcribe_audio",
    "result = transcribe_audio(sys.argv[1])",
    "print(json.dumps(result))",
  ].join("\n");

  return new Promise((resolve, reject) => {
    const proc = spawn(
      HERMES_PYTHON,
      hermesPythonArgs(["-c", script, audioPath]),
      {
        cwd: HERMES_REPO,
        env: tuiGatewayEnv(profile),
        stdio: ["ignore", "pipe", "pipe"],
        ...HIDDEN_SUBPROCESS_OPTIONS,
      },
    );

    let stdout = "";
    let stderr = "";
    const cleanup = (): void => {
      try {
        unlinkSync(audioPath);
      } catch {
        // best effort
      }
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // best effort; the file cleanup above is the important part.
      }
    };

    proc.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf-8");
    });
    proc.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf-8");
    });
    proc.on("error", (error) => {
      cleanup();
      reject(error);
    });
    proc.on("close", (code) => {
      cleanup();
      if (code !== 0) {
        reject(
          new Error(
            `Local transcription failed (${code ?? "unknown"}). ${stderr.slice(
              0,
              200,
            )}`.trim(),
          ),
        );
        return;
      }
      const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
      const jsonLine = lines[lines.length - 1] || "";
      let result: {
        success?: boolean;
        transcript?: string;
        text?: string;
        error?: string;
      };
      try {
        result = JSON.parse(jsonLine) as typeof result;
      } catch {
        reject(
          new Error(
            `Local transcription returned an invalid response. ${stdout
              .slice(0, 200)
              .trim()}`,
          ),
        );
        return;
      }
      if (result.success === false) {
        reject(new Error(result.error || "Local transcription failed."));
        return;
      }
      resolve((result.transcript || result.text || "").trim());
    });
  });
}

/**
 * Transcribe a recorded audio clip through the Hermes API server.
 *
 * The Python server owns STT provider selection (`stt.provider`, local
 * faster-whisper, Groq, OpenAI, ElevenLabs, etc.). Keeping desktop voice input
 * on `/api/audio/transcribe` matches upstream and avoids assuming that the
 * active chat model endpoint also exposes Whisper-compatible routes.
 *
 * Throws with a user-readable message so the caller can surface it.
 */
export async function transcribeAudio(
  audio: Uint8Array,
  mimeType: string,
  profile?: string,
): Promise<string> {
  const resolved = resolveProfile(profile);
  if (!isRemoteMode()) {
    const ready =
      apiServerAvailable === true ||
      (await isApiServerReady(resolved)) ||
      (await startGatewayWithRecovery(resolved));
    setApiCacheFor(resolved, ready);
    if (!ready) {
      throw new Error(
        "Voice input needs the Hermes API server, but it is not running.",
      );
    }
  }

  const safeMimeType = mimeType || "audio/webm";
  const body = {
    data_url: `data:${safeMimeType};base64,${Buffer.from(audio).toString(
      "base64",
    )}`,
    mime_type: safeMimeType,
  };
  const res = await fetch(`${getApiUrl(resolved)}/api/audio/transcribe`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...getApiAuthHeaders(resolved),
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const bodyText = await res.text().catch(() => "");
    if (!isRemoteMode() && res.status === 404) {
      return transcribeAudioViaLocalPython(audio, safeMimeType, resolved);
    }
    throw new Error(
      `Transcription failed (${res.status}). ${bodyText.slice(0, 200)}`.trim(),
    );
  }
  const data = (await res.json().catch(() => null)) as {
    transcript?: string;
    text?: string;
  } | null;
  if (!data) {
    throw new Error(
      "Transcription failed. The Hermes API returned an invalid response.",
    );
  }
  return (data.transcript || data.text || "").trim();
}

interface ChatHandle {
  abort: () => void;
}

interface GatewayRpcFrame {
  error?: { message?: string };
  id?: string | number | null;
  method?: string;
  params?: GatewayEvent & Record<string, unknown>;
  result?: unknown;
}

interface GatewayPending {
  reject: (error: Error) => void;
  resolve: (value: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
}

type GatewayEventHandler = (event: GatewayEvent) => void;
type GatewayServerRequestHandler = (
  request: GatewayServerRequest,
) => boolean | "defer";

const DASHBOARD_GATEWAY_PORT_FLOOR = 9120;
const DASHBOARD_GATEWAY_PORT_CEILING = 9199;

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => {
      server.close(() => resolve(true));
    });
    server.listen(port, "127.0.0.1");
  });
}

async function pickDashboardPort(): Promise<number> {
  for (
    let port = DASHBOARD_GATEWAY_PORT_FLOOR;
    port <= DASHBOARD_GATEWAY_PORT_CEILING;
    port += 1
  ) {
    if (await isPortAvailable(port)) return port;
  }
  throw new Error(
    `No free localhost port in ${DASHBOARD_GATEWAY_PORT_FLOOR}-${DASHBOARD_GATEWAY_PORT_CEILING}`,
  );
}

function isDashboardReady(baseUrl: string, token: string): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.request(
      `${baseUrl}/api/status`,
      {
        method: "GET",
        headers: { "X-Hermes-Session-Token": token },
        timeout: 1500,
      },
      (res) => {
        resolve((res.statusCode || 500) < 400);
        res.resume();
      },
    );
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
    req.end();
  });
}

async function waitForDashboardReady(
  baseUrl: string,
  token: string,
  timeoutMs: number,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isDashboardReady(baseUrl, token)) return;
    await delay(500);
  }
  throw new Error("Hermes dashboard gateway did not become ready");
}

// @lat: [[main-server-requests#Main process server requests]]
class TuiGatewayClient {
  private handlers = new Set<GatewayEventHandler>();
  private requestHandlers = new Set<GatewayServerRequestHandler>();
  private serverRequests = new Map<string, GatewayServerRequest>();
  private settledServerRequests = new Set<string>();
  private dispatchedServerRequests = new Set<string>();
  private nextId = 0;
  private pending = new Map<string, GatewayPending>();
  private port = 0;
  private proc: ChildProcess | null = null;
  private recentEvents: GatewayEvent[] = [];
  private ready: Promise<void> | null = null;
  private readyReject: ((error: Error) => void) | null = null;
  private readyResolve: (() => void) | null = null;
  private token = "";
  private ws: WebSocket | null = null;

  constructor(
    private readonly key: string,
    private readonly env: Record<string, string>,
  ) {}

  onEvent(handler: GatewayEventHandler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  onServerRequest(handler: GatewayServerRequestHandler): () => void {
    this.requestHandlers.add(handler);
    return () => this.requestHandlers.delete(handler);
  }

  private rememberSettled(id: string): void {
    this.settledServerRequests.add(id);
    if (this.settledServerRequests.size > 512) {
      this.settledServerRequests.delete(
        this.settledServerRequests.values().next().value!,
      );
    }
  }

  respondServerRequest(id: string, result: Record<string, unknown>): boolean {
    if (!this.serverRequests.has(id) || this.ws?.readyState !== WebSocket.OPEN)
      return false;
    try {
      this.ws.send(JSON.stringify({ jsonrpc: "2.0", id, result }));
    } catch {
      return false;
    }
    this.serverRequests.delete(id);
    this.dispatchedServerRequests.delete(id);
    this.rememberSettled(id);
    return true;
  }

  rejectServerRequest(id: string, code: number, message: string): void {
    if (this.serverRequests.has(id))
      this.declineServerRequest(id, code, message);
  }

  private declineServerRequest(
    id: string,
    code: number,
    message: string,
  ): void {
    this.serverRequests.delete(id);
    this.dispatchedServerRequests.delete(id);
    this.rememberSettled(id);
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(
        JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }),
      );
    } catch {
      // A disconnected peer cannot receive a refusal; the request stays retired.
    }
  }

  private receiveServerRequest(request: GatewayServerRequest): void {
    if (
      this.serverRequests.has(request.id) ||
      this.settledServerRequests.has(request.id)
    )
      return;
    if (this.serverRequests.size >= 128) {
      this.declineServerRequest(
        request.id,
        -32000,
        "Too many pending interactive requests.",
      );
      return;
    }
    this.serverRequests.set(request.id, request);
    this.dispatchServerRequest(request);
  }

  private dispatchServerRequest(request: GatewayServerRequest): void {
    if (this.dispatchedServerRequests.has(request.id)) return;
    let deferred = false;
    for (const handler of this.requestHandlers) {
      try {
        const handled = handler(request);
        if (handled === true) {
          if (this.serverRequests.has(request.id))
            this.dispatchedServerRequests.add(request.id);
          return;
        }
        if (handled === "defer") deferred = true;
      } catch {
        this.declineServerRequest(
          request.id,
          -32603,
          "The interaction could not be displayed.",
        );
        return;
      }
    }
    if (deferred) return;
    this.declineServerRequest(
      request.id,
      GATEWAY_WINDOW_REQUESTS.has(request.method) ? 4404 : -32601,
      "This chat client cannot answer the requested interaction.",
    );
  }

  activateServerRequests(): void {
    for (const request of this.serverRequests.values())
      this.dispatchServerRequest(request);
  }

  restoreServerRequests(result: unknown): void {
    const requests = gatewayRequestRecord(result)?.open_requests;
    if (!Array.isArray(requests)) return;
    for (const frame of requests.slice(0, 128)) {
      const request = parseGatewayServerRequest(frame);
      if (request) this.receiveServerRequest(request);
    }
  }

  findRecentEvent(
    predicate: (event: GatewayEvent) => boolean,
  ): GatewayEvent | null {
    for (let i = this.recentEvents.length - 1; i >= 0; i--) {
      const event = this.recentEvents[i];
      if (predicate(event)) return event;
    }
    return null;
  }

  async request<T>(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = 120_000,
  ): Promise<T> {
    await this.start();
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error("Hermes dashboard gateway stream is not connected");
    }

    const id = `r${++this.nextId}`;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Hermes gateway request timed out: ${method}`));
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(id, {
        reject,
        resolve: (value) => resolve(value as T),
        timer,
      });

      try {
        this.ws!.send(JSON.stringify({ id, jsonrpc: "2.0", method, params }));
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  async start(): Promise<void> {
    if (this.ready) return this.ready;

    this.ready = new Promise<void>((resolve, reject) => {
      this.readyResolve = resolve;
      this.readyReject = reject;
    });

    void this.startDashboardBackend()
      .then(() => this.readyResolve?.())
      .catch((error) => {
        const err = error instanceof Error ? error : new Error(String(error));
        this.readyReject?.(err);
        this.rejectPending(err);
        this.reset();
      });

    return this.ready;
  }

  stop(): void {
    this.ws?.close();
    this.proc?.kill("SIGTERM");
    this.rejectPending(new Error("Hermes dashboard gateway stream stopped"));
    this.reset();
  }

  private async startDashboardBackend(): Promise<void> {
    if (!existsSync(HERMES_PYTHON)) {
      throw new Error(`Python interpreter not found at ${HERMES_PYTHON}`);
    }
    if (!existsSync(HERMES_REPO)) {
      throw new Error(`hermes-agent repo not found at ${HERMES_REPO}`);
    }

    this.port = await pickDashboardPort();
    this.token = randomUUID();
    const dashboardEnv = {
      ...this.env,
      HERMES_DESKTOP: "1",
      HERMES_DASHBOARD_SESSION_TOKEN: this.token,
      HERMES_DASHBOARD_TUI: "1",
    };
    // Managed Agent uses the headless backend; legacy installations keep the
    // browser-backed dashboard command they already support.
    const managed = hermesRuntimeKind() === "managed";
    const args = hermesCliArgs([
      managed ? "serve" : "dashboard",
      ...(managed ? ["--isolated"] : []),
      "--no-open",
      "--host",
      "127.0.0.1",
      "--port",
      String(this.port),
    ]);
    const proc = spawn(HERMES_PYTHON, args, {
      cwd: HERMES_REPO,
      env: dashboardEnv,
      stdio: ["ignore", "pipe", "pipe"],
      ...HIDDEN_SUBPROCESS_OPTIONS,
    });
    this.proc = proc;

    const exitBeforeReady = new Promise<never>((_resolve, reject) => {
      proc.once("error", reject);
      proc.once("exit", (code, signal) => {
        reject(
          new Error(
            `Hermes dashboard gateway exited before ready (${signal || code})`,
          ),
        );
      });
    });

    proc.stdout?.on("data", (chunk: Buffer) => {
      const line = stripAnsi(chunk.toString()).trim();
      if (line) console.log(`[dashboard-gateway:${this.key}] ${line}`);
    });
    proc.stderr?.on("data", (chunk: Buffer) => {
      const line = stripAnsi(chunk.toString()).trim();
      if (line) console.warn(`[dashboard-gateway:${this.key}] ${line}`);
    });

    const baseUrl = `http://127.0.0.1:${this.port}`;
    await Promise.race([
      waitForDashboardReady(baseUrl, this.token, 45_000),
      exitBeforeReady,
    ]);
    await Promise.race([
      this.connectWebSocket(
        `ws://127.0.0.1:${this.port}/api/ws?token=${encodeURIComponent(this.token)}`,
      ),
      exitBeforeReady,
    ]);

    proc.removeAllListeners("exit");
    proc.once("exit", (code, signal) => {
      const error = new Error(
        `Hermes dashboard gateway exited (${signal || code})`,
      );
      this.rejectPending(error);
      this.reset();
    });
  }

  private connectWebSocket(url: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      this.ws = ws;
      const timer = setTimeout(() => {
        reject(new Error("Hermes dashboard gateway WebSocket timed out"));
        ws.close();
      }, 15_000);
      timer.unref?.();

      ws.on("open", () => {
        clearTimeout(timer);
        // Send before any session RPC; old Agents may reject the capability
        // probe, which is harmless and must not disable their legacy events.
        ws.send(
          JSON.stringify({
            jsonrpc: "2.0",
            id: `cap-${++this.nextId}`,
            method: "client.capabilities",
            params: { server_requests: true },
          }),
        );
        resolve();
      });
      ws.on("message", (data) => this.handleFrame(wsDataToString(data)));
      ws.on("error", (error) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      });
      ws.on("close", () => {
        if (this.ws !== ws) return;
        const error = new Error("Hermes dashboard gateway WebSocket closed");
        this.rejectPending(error);
        this.reset();
      });
    });
  }

  private handleFrame(raw: string): void {
    let frame: GatewayRpcFrame;
    try {
      frame = JSON.parse(raw) as GatewayRpcFrame;
    } catch {
      return;
    }

    if (frame.id != null && typeof frame.method === "string") {
      const request = parseGatewayServerRequest(frame);
      if (request) this.receiveServerRequest(request);
      else if (typeof frame.id === "string" && frame.id.startsWith("srq-")) {
        this.declineServerRequest(
          frame.id,
          -32602,
          "Invalid interactive request.",
        );
      }
      return;
    }

    if (frame.id != null) {
      const pending = this.pending.get(String(frame.id));
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(String(frame.id));
      if (frame.error) {
        pending.reject(new Error(frame.error.message || "Hermes RPC failed"));
      } else {
        pending.resolve(frame.result);
      }
      return;
    }

    if (frame.method !== "event" || !frame.params?.type) return;
    if (frame.params.type === "request.cancel") {
      const id = frame.params.payload?.id;
      if (typeof id === "string") {
        const request = this.serverRequests.get(id);
        if (
          !request ||
          !frame.params.session_id ||
          request.sessionId === frame.params.session_id
        ) {
          this.serverRequests.delete(id);
          this.dispatchedServerRequests.delete(id);
          this.rememberSettled(id);
        }
      }
    }
    this.recentEvents.push(frame.params);
    if (this.recentEvents.length > 50) {
      this.recentEvents.splice(0, this.recentEvents.length - 50);
    }
    if (frame.params.type === "gateway.ready") {
      this.readyResolve?.();
    }
    for (const handler of this.handlers) {
      handler(frame.params);
    }
  }

  private rejectPending(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }

  private reset(): void {
    const ws = this.ws;
    const proc = this.proc;
    this.ws = null;
    try {
      ws?.removeAllListeners();
      if (ws && ws.readyState === WebSocket.OPEN) ws.close();
    } catch {
      // best-effort cleanup
    }
    this.proc = null;
    try {
      if (proc && !proc.killed && proc.exitCode === null) proc.kill("SIGTERM");
    } catch {
      // best-effort cleanup
    }
    this.port = 0;
    this.recentEvents = [];
    this.serverRequests.clear();
    this.dispatchedServerRequests.clear();
    this.settledServerRequests.clear();
    this.ready = null;
    this.readyReject = null;
    this.readyResolve = null;
    this.token = "";
    if (ws) {
      for (const handler of this.handlers) {
        handler({ type: "gateway.disconnected" });
      }
    }
  }
}

function waitForGatewayEvent(
  client: TuiGatewayClient,
  predicate: (event: GatewayEvent) => boolean,
  timeoutMs: number,
): Promise<GatewayEvent> {
  const recent = client.findRecentEvent(predicate);
  if (recent) return Promise.resolve(recent);

  return new Promise((resolve, reject) => {
    let cleanup = (): void => undefined;
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Timed out waiting for Hermes gateway readiness"));
    }, timeoutMs);
    timer.unref?.();
    cleanup = client.onEvent((event) => {
      if (!predicate(event)) return;
      clearTimeout(timer);
      cleanup();
      resolve(event);
    });
  });
}

function wsDataToString(
  data: string | Buffer | ArrayBuffer | Buffer[],
): string {
  if (typeof data === "string") return data;
  if (Buffer.isBuffer(data)) return data.toString("utf-8");
  if (Array.isArray(data)) return Buffer.concat(data).toString("utf-8");
  return Buffer.from(data).toString("utf-8");
}

const tuiGatewayClients = new Map<string, TuiGatewayClient>();

export function tuiGatewayEnv(profile?: string): Record<string, string> {
  const resolved = resolveProfile(profile);
  const envPathDelimiter = process.platform === "win32" ? ";" : ":";
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    PATH: getEnhancedPath(),
    HOME: homedir(),
    HERMES_HOME: profileHome(resolved),
    HERMES_PYTHON_SRC_ROOT: HERMES_REPO,
    PYTHONUNBUFFERED: "1",
  };
  const existingPythonPath = env.PYTHONPATH?.trim();
  env.PYTHONPATH = existingPythonPath
    ? `${HERMES_REPO}${envPathDelimiter}${existingPythonPath}`
    : HERMES_REPO;
  if (resolved) env.HERMES_PROFILE = resolved;
  for (const [key, value] of Object.entries(readEnv(profile))) {
    if (value) env[key] = value;
  }
  // Overlay provider-enumerated secrets BENEATH the values above (fill only
  // keys still absent), so a `command`-provider user gets the same resolved
  // key set here as on the CLI fallback path: process.env > .env > provider.
  for (const [key, value] of Object.entries(providerListSafe(profile))) {
    if (value && !env[key]) env[key] = value;
  }
  return env;
}

function getTuiGatewayClient(profile?: string): TuiGatewayClient {
  const key = profileKey(profile);
  let client = tuiGatewayClients.get(key);
  if (!client) {
    client = new TuiGatewayClient(key, tuiGatewayEnv(profile));
    tuiGatewayClients.set(key, client);
  }
  return client;
}

/** Bot groups reuse the existing default Dashboard process, never chat auto-approval. */
export async function requestLocalBotGroup(
  operation: import("../shared/bot-groups").BotGroupOperation,
  params: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  return getTuiGatewayClient("default").request(
    operation === "profiles" ? "profiles.list" : `groups.${operation}`,
    params,
    15000,
  );
}

function shouldUseTuiGatewayClient(): boolean {
  return (
    process.env.VITEST !== "true" &&
    process.env.NODE_ENV !== "test" &&
    process.env.npm_lifecycle_event !== "test"
  );
}

function warmTuiGatewayClient(profile?: string): void {
  if (isRemoteMode()) return;
  if (!shouldUseTuiGatewayClient()) return;
  void getTuiGatewayClient(profile)
    .start()
    .catch((error) => {
      console.warn(
        `[dashboard-gateway:${profileKey(profile)}] warmup failed:`,
        error instanceof Error ? error.message : String(error),
      );
    });
}

function stopTuiGatewayClient(profile?: string): void {
  const key = profileKey(profile);
  const client = tuiGatewayClients.get(key);
  if (!client) return;
  client.stop();
  tuiGatewayClients.delete(key);
}

const CAPABILITIES_TIMEOUT_MS = 350;
const CAPABILITIES_CACHE_MS = 60_000;

const capabilitiesCache = new Map<
  string,
  { expiresAt: number; value: HermesApiCapabilities | null }
>();

const agentRuntimeInfoCache = new Map<string, Record<string, unknown>>();
const agentCommandInventoryCache = new Map<string, string[]>();

function agentCapabilityLocationKey(
  profile?: string,
  connectionId = getActiveConnection().connectionId,
): string {
  return `${connectionId}:${profileKey(profile)}`;
}

/**
 * Keep only the bounded compatibility fields from gateway session.info. The
 * renderer already receives this payload, but the main process never retains
 * model prompts, tools, paths, or other session data just to gate desktop UI.
 */
// @lat: [[agent-capabilities#Bounded runtime evidence]]
export function recordAgentRuntimeInfo(
  value: unknown,
  profile?: string,
  connectionId?: string,
): boolean {
  const location = agentCapabilityLocationKey(profile, connectionId);
  const info = sanitizeAgentRuntimeInfo(value);
  if (!info) {
    agentRuntimeInfoCache.delete(location);
    agentCommandInventoryCache.delete(location);
    capabilitiesCache.clear();
    return false;
  }
  const previous = agentRuntimeInfoCache.get(location);
  if (
    previous &&
    (previous.version !== info.version ||
      previous.desktop_contract !== info.desktop_contract)
  ) {
    agentCommandInventoryCache.delete(location);
  }
  agentRuntimeInfoCache.set(location, info);
  // session.info is emitted again after reconnect, so the API feature probe
  // must not retain evidence from the previous Agent process.
  capabilitiesCache.clear();
  return true;
}

// @lat: [[agent-capabilities#Bounded command inventory]]
export function recordAgentCommandInventory(
  value: unknown,
  profile?: string,
  connectionId?: string,
): boolean {
  const commands = sanitizeAgentCommandInventory(value);
  const location = agentCapabilityLocationKey(profile, connectionId);
  if (!commands) {
    agentCommandInventoryCache.delete(location);
    return false;
  }
  agentCommandInventoryCache.set(location, commands);
  return true;
}

export async function getAgentCapabilityEvidence(
  profile?: string,
  connectionId = getActiveConnection().connectionId,
  conn: ConnectionConfig = getConnectionConfig(connectionId),
): Promise<{
  apiRunsTransport: boolean | null;
  commandNames: string[] | null;
  runtimeInfo: Record<string, unknown> | null;
}> {
  const capabilities = await getApiCapabilities(profile, conn);
  const location = agentCapabilityLocationKey(profile, connectionId);
  return {
    apiRunsTransport: capabilities
      ? supportsHermesRunsTransport(capabilities)
      : null,
    commandNames: agentCommandInventoryCache.get(location) ?? null,
    runtimeInfo: agentRuntimeInfoCache.get(location) ?? null,
  };
}

export function getCachedAgentCapabilityEvidence(
  connectionId: string,
  profile?: string,
): {
  apiRunsTransport: null;
  commandNames: string[] | null;
  runtimeInfo: Record<string, unknown> | null;
} {
  const location = agentCapabilityLocationKey(profile, connectionId);
  return {
    apiRunsTransport: null,
    commandNames: agentCommandInventoryCache.get(location) ?? null,
    runtimeInfo: agentRuntimeInfoCache.get(location) ?? null,
  };
}

export function clearAgentCapabilityEvidence(connectionId?: string): void {
  capabilitiesCache.clear();
  if (!connectionId) {
    agentCommandInventoryCache.clear();
    agentRuntimeInfoCache.clear();
    return;
  }
  const prefix = `${connectionId}:`;
  for (const key of agentCommandInventoryCache.keys()) {
    if (key.startsWith(prefix)) agentCommandInventoryCache.delete(key);
  }
  for (const key of agentRuntimeInfoCache.keys()) {
    if (key.startsWith(prefix)) agentRuntimeInfoCache.delete(key);
  }
}

// ────────────────────────────────────────────────────
//  API Server health check
// ────────────────────────────────────────────────────

function isApiServerReady(
  profile?: string,
  conn: ConnectionConfig = getConnectionConfig(),
): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const url = `${getApiUrl(profile, conn)}/health`;
      const mod = url.startsWith("https") ? https : http;
      const req = mod.request(
        url,
        {
          method: "GET",
          timeout: 1500,
          headers: getRemoteAuthHeader(conn),
        },
        (res) => {
          // Dashboard SPA answers GET /health with HTML 200. That is NOT the
          // gateway api_server — treating it as ready causes POST /v1 → 405.
          const contentType = String(res.headers?.["content-type"] || "");
          const looksLikeHtml = contentType.toLowerCase().includes("text/html");
          resolve(res.statusCode === 200 && !looksLikeHtml);
          res.resume();
        },
      );
      req.on("error", () => resolve(false));
      req.on("timeout", () => {
        req.destroy();
        resolve(false);
      });
      req.end();
    } catch {
      resolve(false);
    }
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForApiServerReady(
  timeoutMs = 8000,
  profile?: string,
  pollMs = 250,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isApiServerReady(profile)) return true;
    await delay(pollMs);
  }
  return false;
}

// ────────────────────────────────────────────────────
//  Ensure API server is enabled in config
// ────────────────────────────────────────────────────

function ensureApiServerConfig(profile?: string): void {
  try {
    const { configFile } = profilePaths(resolveProfile(profile));
    if (!existsSync(configFile)) return;
    const content = readFileSync(configFile, "utf-8");
    // If api_server is already configured, skip — the port is then governed
    // by the existing block (reconciled for collisions by getProfilePort) and
    // by the API_SERVER_PORT env we pass at spawn.
    if (/api_server/i.test(content)) return;
    // Bind this profile's gateway to its own allocated port so profiles can
    // run concurrently without fighting over 8642.
    const port = getProfilePort(profile);
    const addition = `
# Desktop app API server (auto-configured)
platforms:
  api_server:
    enabled: true
    extra:
      port: ${port}
      host: "127.0.0.1"
`;
    appendFileSync(configFile, addition, "utf-8");
  } catch {
    /* non-fatal */
  }
}

// ────────────────────────────────────────────────────
//  HTTP API streaming (fast path — no process spawn)
// ────────────────────────────────────────────────────

/**
 * Pull the streaming reasoning / thinking text from one SSE `delta`
 * object, if present. Two shapes seen in the wild:
 *
 *   - DeepSeek (reasoning models): `delta.reasoning_content`
 *   - OpenAI o1/o3-style streams + some OpenRouter routes:
 *     `delta.reasoning` (older OpenAI thinking-mode docs also use this
 *     field name).
 *
 * Returns `""` (falsy) for any other shape, so the caller can skip
 * forwarding without a null check.
 *
 * Exported so we can unit-test the field-extraction without booting
 * the whole HTTP path. (#352)
 */
export function extractReasoningDelta(delta: unknown): string {
  if (!delta || typeof delta !== "object") return "";
  const d = delta as Record<string, unknown>;
  if (typeof d.reasoning_content === "string" && d.reasoning_content)
    return d.reasoning_content;
  if (typeof d.reasoning === "string" && d.reasoning) return d.reasoning;
  return "";
}

/**
 * Pending clarify requests, keyed by the gateway `request_id`. When the agent
 * asks a clarifying question the stream handler registers a resolver here (a
 * closure over the live gateway client) and surfaces the question to the
 * renderer. The renderer's answer arrives via the `clarify-respond` IPC handler,
 * which calls `resolvePendingClarify` to fire the resolver and forward the
 * answer to the gateway. Entries are one-shot and self-clear on use; the stream
 * handler also clears any leftover on turn end so an abandoned turn can't leak a
 * stale resolver.
 */
const pendingClarify = new Map<string, (answer: string) => void | boolean>();

export function registerPendingClarify(
  requestId: string,
  resolver: (answer: string) => void | boolean,
): void {
  pendingClarify.set(requestId, resolver);
}

/** Fire and remove the resolver for `requestId`. Returns true if one was waiting. */
export function resolvePendingClarify(
  requestId: string,
  answer: string,
): boolean {
  const resolver = pendingClarify.get(requestId);
  if (!resolver) return false;
  if (resolver(answer) === false) return false;
  if (pendingClarify.get(requestId) === resolver)
    pendingClarify.delete(requestId);
  return true;
}

export function clearPendingClarify(requestId: string): void {
  pendingClarify.delete(requestId);
}

interface PendingApproval {
  choices: ReadonlySet<ApprovalChoice>;
  ownerId?: number;
  responding: boolean;
  responder: (choice: ApprovalChoice) => Promise<boolean>;
  runId?: string;
}

const pendingApprovals = new Map<string, PendingApproval>();

export function registerPendingApproval(
  choices: readonly ApprovalChoice[],
  responder: (choice: ApprovalChoice) => Promise<boolean>,
): string {
  const requestId = `approval-${randomUUID()}`;
  pendingApprovals.set(requestId, {
    choices: new Set(choices),
    responding: false,
    responder,
  });
  return requestId;
}

export function bindPendingApproval(
  requestId: string,
  owner: { ownerId: number; runId: string },
): boolean {
  const pending = pendingApprovals.get(requestId);
  if (
    !pending ||
    pending.ownerId !== undefined ||
    pending.runId !== undefined
  ) {
    return false;
  }
  pending.ownerId = owner.ownerId;
  pending.runId = owner.runId;
  return true;
}

export async function resolvePendingApproval(
  requestId: string,
  choice: unknown,
  owner?: { ownerId: number; runId: string },
): Promise<boolean> {
  const pending = pendingApprovals.get(requestId);
  if (
    !pending ||
    (pending.ownerId !== undefined && pending.ownerId !== owner?.ownerId) ||
    (pending.runId !== undefined && pending.runId !== owner?.runId) ||
    typeof choice !== "string" ||
    !pending.choices.has(choice as ApprovalChoice) ||
    pending.responding
  ) {
    return false;
  }

  pending.responding = true;
  try {
    const acknowledged = await pending.responder(choice as ApprovalChoice);
    if (!acknowledged || pendingApprovals.get(requestId) !== pending)
      return false;
    pendingApprovals.delete(requestId);
    return true;
  } catch {
    return false;
  } finally {
    if (pendingApprovals.get(requestId) === pending) {
      pending.responding = false;
    }
  }
}

export function clearPendingApproval(requestId: string): void {
  pendingApprovals.delete(requestId);
}

export function clearAllPendingApprovals(): void {
  pendingApprovals.clear();
}

export interface ChatCallbacks {
  onChunk: (text: string) => void;
  /** Streaming reasoning / thinking tokens, when the provider emits them
   *  alongside `content`. DeepSeek surfaces these as `delta.reasoning_content`;
   *  OpenAI o1/o3-style streams use `delta.reasoning`. Forwarded on a
   *  dedicated channel so the renderer can render the thinking bubble
   *  live instead of waiting for a state-DB refresh on focus change
   *  (issue #352). */
  onReasoningChunk?: (text: string) => void;
  onDone: (sessionId?: string) => void;
  onSessionStarted?: (sessionId: string) => void;
  onError: (error: string) => void;
  onToolProgress?: (tool: string) => void;
  onToolEvent?: (event: ChatToolEvent) => void;
  onUsage?: (usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    cost?: number;
    rateLimitRemaining?: number;
    rateLimitReset?: number;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
  }) => void;
  /** The agent asked a clarifying question mid-turn (`clarify.request`). The
   *  renderer shows an inline card; the user's answer returns via the
   *  `clarify-respond` IPC handler, which resolves the pending request for this
   *  `requestId` by calling `clarify.respond` on the live gateway client. */
  onClarify?: (req: {
    requestId: string;
    question: string;
    choices: string[];
    questions?: GatewayClarifyQuestion[];
    answers?: Record<string, string | null>;
  }) => void;
  onApproval?: (req: ChatApprovalRequest) => boolean | void;
  onRequestCancelled?: (req: {
    requestId: string;
    kind: "approval" | "clarify";
  }) => void;
}

type ChatContent =
  | string
  | Array<
      | { type: "text"; text: string }
      | { type: "image_url"; image_url: { url: string } }
    >;

/**
 * Build the OpenAI-compatible `content` payload for a user turn.
 *
 * - No attachments → plain string (preserves prompt-cache friendliness for
 *   the all-text path).
 * - Text-file attachments → inlined into the text part as `<file …>…</file>`
 *   wrappers (the gateway rejects `file`/`input_file` content parts, see
 *   gateway/platforms/api_server.py:263).
 * - Image attachments → emitted as `image_url` parts in the OpenAI vision
 *   format, which the gateway accepts and converts for Anthropic providers.
 * - Path-ref attachments → appended as `[Attached file: <abs-path>]` lines
 *   so the agent's existing file-reading skills can pick them up.  Works
 *   for PDFs/docx/binaries the gateway won't pass through inline.
 */
export function buildUserContent(
  text: string,
  attachments?: Attachment[],
): ChatContent {
  if (!attachments || attachments.length === 0) return text;

  const textFiles = attachments.filter((a) => a.kind === "text-file");
  const pathRefs = attachments.filter(
    (a) => a.kind === "path-ref" && typeof a.path === "string" && a.path,
  );
  const images = attachments.filter(
    (a) => a.kind === "image" && typeof a.dataUrl === "string" && a.dataUrl,
  );

  const parts: string[] = [];
  if (text.trim()) parts.push(text);
  for (const f of textFiles) {
    if (typeof f.text !== "string") continue;
    const name = escapeXmlAttr(f.name);
    const mime = escapeXmlAttr(f.mime || "text/plain");
    parts.push(`<file name="${name}" mime="${mime}">\n${f.text}\n</file>`);
  }
  if (pathRefs.length > 0) {
    const lines = pathRefs.map((f) => `[Attached file: ${f.path}]`);
    parts.push(lines.join("\n"));
  }
  const composedText = parts.join("\n\n");

  if (images.length === 0) return composedText;

  const imageParts = images.map((img) => ({
    type: "image_url" as const,
    image_url: { url: img.dataUrl! },
  }));

  // Omit the text part entirely when there's nothing to say — some
  // providers (Anthropic via Bedrock, certain vision endpoints) reject an
  // empty-string text part as `invalid_content_part`.
  if (!composedText) return imageParts;

  return [{ type: "text" as const, text: composedText }, ...imageParts];
}

/**
 * Build the system message that scopes a conversation to a working folder
 * (issue #27). Returns null when no folder is set (undefined / empty /
 * whitespace) so callers can skip injection. Exported for unit testing.
 */
export function contextFolderSystemMessage(
  contextFolder?: string,
): { role: "system"; content: string } | null {
  const folder = contextFolder?.trim();
  if (!folder) return null;
  return {
    role: "system",
    content:
      `The working folder for this conversation is ${folder}. ` +
      `When the user asks you to read, create, modify, or run project ` +
      `files, use the file, terminal, and code-execution tools with ` +
      `absolute paths under this folder.`,
  };
}

function reasoningEffortForProfile(
  profile?: string,
): "minimal" | "low" | "medium" | "high" | "xhigh" | null {
  const value = (getConfigValue("agent.reasoning_effort", profile) || "")
    .trim()
    .toLowerCase();

  return value === "minimal" ||
    value === "low" ||
    value === "medium" ||
    value === "high" ||
    value === "xhigh"
    ? value
    : null;
}

function sendMessageViaApi(
  message: string,
  cb: ChatCallbacks,
  profile?: string,
  _resumeSessionId?: string,
  history?: Array<{ role: string; content: string }>,
  attachments?: Attachment[],
  contextFolder?: string,
  override?: SessionModelOverride,
  conn: ConnectionConfig = getConnectionConfig(),
): ChatHandle {
  const mc = effectiveModelConfig(profile, override);
  const controller = new AbortController();

  // Build full conversation from history + current message (standard OpenAI format).
  // History items are kept text-only — attachments from prior turns live in
  // the gateway's session state when resuming via session_id.
  const messages: Array<{ role: string; content: ChatContent }> = [];
  if (history && history.length > 0) {
    for (const msg of history) {
      messages.push({
        role: msg.role === "agent" ? "assistant" : msg.role,
        content: msg.content,
      });
    }
  }
  const userContent = buildUserContent(message, attachments);
  messages.push({ role: "user", content: userContent });

  // Context folder (issue #27): when the conversation is bound to a working
  // folder, prepend a system message so the agent scopes file/terminal work
  // there. Injected only at the request-build step — the renderer's visible
  // transcript stays clean, and getSessionMessages filters non-user/assistant
  // roles, so reloaded sessions stay clean too.
  const ctxSystem = contextFolderSystemMessage(contextFolder);
  if (ctxSystem) messages.unshift(ctxSystem);

  const reasoningEffort = reasoningEffortForProfile(profile);
  const bodyObj: Record<string, unknown> = {
    model: mc.model || "hermes-agent",
    messages,
    stream: true,
    ...(_resumeSessionId ? { session_id: _resumeSessionId } : {}),
  };
  if (reasoningEffort) bodyObj.reasoning_effort = reasoningEffort;
  const body = JSON.stringify(bodyObj);

  // Encode the body up-front into a Buffer so we can:
  //  1. Set `Content-Length` accurately based on byte length (NOT char
  //     count — JSON.stringify of an image data URL is ASCII so they
  //     match, but multi-byte chars in user text would diverge).
  //  2. Disable Node's default `Transfer-Encoding: chunked` framing for
  //     bodies written via `req.write(body); req.end();`. Chunked
  //     framing skips the gateway's `body_limit_middleware` (which
  //     inspects Content-Length only), so an oversized payload that
  //     should produce a clean 413 "body_too_large" gets the
  //     misleading 400 "Invalid JSON in request body" via aiohttp's
  //     client_max_size overflow path. See #405.
  const bodyBuf = Buffer.from(body, "utf-8");

  const headers = getJsonApiHeaders(profile, bodyBuf, conn);

  // Session id: always send via `X-Hermes-Session-Id` so the gateway
  // doesn't fall back to its `_derive_chat_session_id` fingerprint —
  // sha256(system_prompt + first_user_message)[:16] — which collides
  // across every chat whose first user message is the same (e.g. "Hi").
  // The collision silently fragments state.db rows across unrelated
  // conversations and, post-#352, surfaces as old-session content
  // bleeding into new chats when our end-of-stream merge reads
  // getSessionMessages(). Filed upstream as
  // NousResearch/hermes-agent#7484 (security framing — same root cause).
  //
  // Format: `desk-<ms>-<uuidv4>`. UUIDv4 alone is collision-safe
  // probabilistically (~10⁻³⁶ for any pair); the timestamp prefix makes
  // it defensively unique even under a hypothetical PRNG bug, and the
  // `desk-` tag makes desktop-originated sessions visually distinct
  // from the gateway's fingerprint-derived `api-<hash>` ids in
  // state.db / logs.
  //
  // Gate on auth: the gateway rejects `X-Hermes-Session-Id` with 403
  // when API_SERVER_KEY isn't configured (its history-load is gated
  // behind auth). The desktop auto-generates API_SERVER_KEY at install
  // and remote mode supplies its own bearer, so in practice this
  // branch is always taken; the guard exists only so a misconfigured
  // local install degrades to the pre-fix (fingerprint) behaviour
  // rather than 403-looping.
  const hasAuth = "Authorization" in headers;
  const resumingExistingSession = Boolean(_resumeSessionId);
  let sessionId =
    _resumeSessionId || (hasAuth ? `desk-${Date.now()}-${randomUUID()}` : "");
  if (sessionId) {
    headers["X-Hermes-Session-Id"] = sessionId;
  }
  let announcedSessionId = "";
  function announceSessionId(id: string): void {
    if (!id || announcedSessionId === id) return;
    announcedSessionId = id;
    cb.onSessionStarted?.(id);
  }
  if (resumingExistingSession) {
    announceSessionId(sessionId);
  }

  let hasContent = false;
  let finished = false; // guard against double callbacks
  let lastError = ""; // capture embedded error messages
  // Tool progress pattern: `emoji tool_name` or `emoji description`
  const toolProgressRe = /^`([^\s`]+)\s+([^`]+)`$/;

  function finish(error?: string): void {
    if (finished) return;
    finished = true;
    console.log(
      "[hermes] finish called:",
      error ? `error=${error}` : "done",
      "sessionId=",
      sessionId,
    );
    if (error) {
      cb.onError(error);
    } else {
      cb.onDone(sessionId || undefined);
    }
  }

  function probeRealError(): void {
    // When streaming returns empty, make a non-streaming request to surface the real error
    const probeBodyObj: Record<string, unknown> = {
      model: mc.model || "hermes-agent",
      messages: [{ role: "user", content: userContent }],
      stream: false,
    };
    if (reasoningEffort) probeBodyObj.reasoning_effort = reasoningEffort;
    const probeBody = JSON.stringify(probeBodyObj);
    const probeBodyBuf = Buffer.from(probeBody, "utf-8");
    // Per-request Content-Length (the outer `headers` object's value
    // belongs to the streaming request — reusing it here would lie about
    // this body's size and break the framing the same way the missing
    // Content-Length did before #405). Spread + override.
    const probeHeaders = {
      ...headers,
      "Content-Length": String(probeBodyBuf.length),
    };
    const probeUrl = `${getApiUrl(profile, conn)}/v1/chat/completions`;
    const probeMod = probeUrl.startsWith("https") ? https : http;
    const probeReq = probeMod.request(
      probeUrl,
      { method: "POST", headers: probeHeaders },
      (res) => {
        let raw = "";
        res.on("data", (d) => {
          raw += d.toString();
        });
        res.on("end", () => {
          try {
            const parsed = JSON.parse(raw);
            const content = parsed.choices?.[0]?.message?.content || "";
            const errMsg = parsed.error?.message || "";
            finish(
              content ||
                errMsg ||
                "No response received from the model. Check your model configuration and API key.",
            );
          } catch {
            finish(
              "No response received from the model. Check your model configuration and API key.",
            );
          }
        });
      },
    );
    probeReq.on("error", () => {
      finish(
        "No response received from the model. Check your model configuration and API key.",
      );
    });
    probeReq.write(probeBodyBuf);
    probeReq.end();
  }

  /** Handle a custom SSE event (non-data lines with `event:` prefix). */
  function processCustomEvent(eventType: string, data: string): void {
    if (eventType === "hermes.tool.progress") {
      try {
        const payload = JSON.parse(data) as Record<string, unknown>;
        const toolEvent = chatToolEventFromPayload(payload);
        announceSessionId(sessionId);
        if (cb.onToolEvent) {
          cb.onToolEvent(toolEvent);
        }
        if (!cb.onToolEvent && cb.onToolProgress) {
          cb.onToolProgress(chatToolProgressLabel(toolEvent));
        }
      } catch {
        /* malformed — skip */
      }
    }
  }

  function processSseData(data: string): boolean {
    if (data === "[DONE]") {
      if (hasContent) {
        finish();
      } else if (lastError) {
        finish(lastError);
      } else {
        // Streaming returned empty — probe non-streaming to get the real error
        probeRealError();
      }
      return true; // signals done
    }
    try {
      const parsed = JSON.parse(data);

      // Capture error responses forwarded through SSE
      if (parsed.error) {
        lastError = parsed.error.message || JSON.stringify(parsed.error);
        return false;
      }

      const choice = parsed.choices?.[0];
      const delta = choice?.delta;

      // Extract usage from final chunk (with optional cost + rate limit info)
      if (parsed.usage && cb.onUsage) {
        cb.onUsage({
          promptTokens: parsed.usage.prompt_tokens || 0,
          completionTokens: parsed.usage.completion_tokens || 0,
          totalTokens: parsed.usage.total_tokens || 0,
          cost: parsed.usage.cost,
          rateLimitRemaining: parsed.usage.rate_limit_remaining,
          rateLimitReset: parsed.usage.rate_limit_reset,
          // Prompt-cache stats for the context gauge. The gateway emits
          // cache_read_tokens / cache_write_tokens; OpenAI-style providers
          // expose cached_tokens under prompt_tokens_details.
          cacheReadTokens:
            parsed.usage.cache_read_tokens ??
            parsed.usage.prompt_tokens_details?.cached_tokens,
          cacheWriteTokens: parsed.usage.cache_write_tokens,
        });
      }

      // Reasoning / thinking tokens, when the provider emits them.
      // Forwarded on a dedicated callback so the renderer can render the
      // thinking bubble live (#352). We do NOT set `hasContent = true`
      // here — reasoning alone shouldn't suppress the "empty stream"
      // diagnostic probe.
      const reasoningDelta = extractReasoningDelta(delta);
      if (reasoningDelta && cb.onReasoningChunk) {
        announceSessionId(sessionId);
        cb.onReasoningChunk(reasoningDelta);
      }

      if (delta?.content) {
        const content = delta.content.trim();
        // Legacy: Detect tool progress lines injected into content: `🔍 search_web`
        const match = toolProgressRe.exec(content);
        if (match && cb.onToolProgress) {
          cb.onToolProgress(`${match[1]} ${match[2]}`);
        } else {
          hasContent = true;
          announceSessionId(sessionId);
          cb.onChunk(delta.content);
        }
      }
    } catch {
      /* malformed chunk — skip */
    }
    return false;
  }

  const chatUrl = `${getApiUrl(profile, conn)}/v1/chat/completions`;
  const requester = chatUrl.startsWith("https") ? https.request : http.request;
  const req = requester(
    chatUrl,
    {
      method: "POST",
      headers,
      signal: controller.signal,
      timeout: 120000,
    },
    (res) => {
      const sid = res.headers["x-hermes-session-id"];
      if (sid && typeof sid === "string") {
        sessionId = sid;
        announceSessionId(sessionId);
      }

      if (res.statusCode !== 200) {
        let errBody = "";
        res.on("data", (d) => {
          errBody += d.toString();
        });
        res.on("end", () => {
          try {
            const err = JSON.parse(errBody);
            finish(err.error?.message || `API error ${res.statusCode}`);
          } catch {
            finish(
              `API server returned ${res.statusCode}: ${errBody.slice(0, 200)}`,
            );
          }
        });
        return;
      }

      let buffer = "";
      // HTTP chunks can split a UTF-8 character; retain incomplete bytes until
      // the next chunk instead of inserting replacement characters into JSON.
      const decoder = new StringDecoder("utf8");

      /** Parse an SSE block which may contain `event:` and `data:` lines. */
      function processSseBlock(block: string): boolean {
        let eventType = "";
        let dataLine = "";
        for (const line of block.split("\n")) {
          if (line.startsWith("event: ")) {
            eventType = line.slice(7).trim();
          } else if (line.startsWith("data: ")) {
            dataLine = line.slice(6);
          }
        }
        if (!dataLine) return false;
        if (eventType) {
          // Custom event (e.g. hermes.tool.progress) — never signals [DONE]
          processCustomEvent(eventType, dataLine);
          return false;
        }
        return processSseData(dataLine);
      }

      res.on("data", (chunk: Buffer) => {
        buffer += decoder.write(chunk);
        const parts = buffer.split("\n\n");
        buffer = parts.pop() || "";

        for (const part of parts) {
          if (processSseBlock(part)) return;
        }
      });

      res.on("end", () => {
        buffer += decoder.end();
        if (buffer.trim()) {
          for (const part of buffer.split("\n\n")) {
            if (processSseBlock(part)) return;
          }
        }
        // Signal completion — even when no content was received
        if (!hasContent && !lastError) {
          probeRealError();
          return;
        }
        finish(hasContent ? undefined : lastError);
      });

      res.on("error", (err) => {
        if (err.message === "aborted" || err.name === "AbortError") return;
        finish(`Stream error: ${err.message}`);
      });
    },
  );

  req.on("error", (err) => {
    if (err.name === "AbortError") return;
    finish(`API request failed: ${err.message}`);
  });
  req.on("timeout", () => {
    finish(
      "API request timed out. Check the SSH tunnel and remote Hermes gateway.",
    );
    req.destroy();
  });

  req.write(bodyBuf);
  req.end();

  return {
    abort: () => {
      controller.abort();
    },
  };
}

function apiHistory(
  history?: Array<{ role: string; content: string }>,
): Array<{ role: string; content: string }> {
  if (!history || history.length === 0) return [];
  return history.map((msg) => ({
    role:
      msg.role === "agent"
        ? "assistant"
        : msg.role === "assistant"
          ? "assistant"
          : "user",
    content: msg.content,
  }));
}

function postRunStop(
  apiUrl: string,
  profile: string | undefined,
  runId: string,
  conn: ConnectionConfig = getConnectionConfig(),
): void {
  const url = `${apiUrl}/v1/runs/${encodeURIComponent(runId)}/stop`;
  const requester = url.startsWith("https") ? https : http;
  const req = requester.request(url, {
    method: "POST",
    headers: getApiAuthHeaders(profile, conn),
    timeout: 3000,
  });
  req.on("error", () => undefined);
  req.on("timeout", () => req.destroy());
  req.end();
}

function sendMessageViaRuns(
  message: string,
  cb: ChatCallbacks,
  profile?: string,
  resumeSessionId?: string,
  history?: Array<{ role: string; content: string }>,
  attachments?: Attachment[],
  contextFolder?: string,
  override?: SessionModelOverride,
  conn: ConnectionConfig = getConnectionConfig(),
): ChatHandle {
  const mc = effectiveModelConfig(profile, override);
  const controller = new AbortController();
  const apiUrl = getApiUrl(profile, conn);
  const headersForAuth = getApiAuthHeaders(profile, conn);
  const sessionId =
    resumeSessionId ||
    (headersForAuth.Authorization ? `desk-${Date.now()}-${randomUUID()}` : "");
  const ctxSystem = contextFolderSystemMessage(contextFolder);
  const bodyObj: Record<string, unknown> = {
    model: mc.model || "hermes-agent",
    input: message,
    conversation_history: apiHistory(history),
  };
  const reasoningEffort = reasoningEffortForProfile(profile);
  if (reasoningEffort) bodyObj.reasoning_effort = reasoningEffort;
  if (sessionId) bodyObj.session_id = sessionId;
  if (ctxSystem) bodyObj.instructions = ctxSystem.content;
  const bodyBuf = Buffer.from(JSON.stringify(bodyObj), "utf-8");
  const headers = getJsonApiHeaders(profile, bodyBuf, conn);
  if (sessionId) {
    headers["X-Hermes-Session-Id"] = sessionId;
  }
  const resumingExistingSession = Boolean(resumeSessionId);
  let announcedSessionId = "";
  function announceSessionId(id: string): void {
    if (!id || announcedSessionId === id) return;
    announcedSessionId = id;
    cb.onSessionStarted?.(id);
  }
  if (resumingExistingSession) {
    announceSessionId(sessionId);
  }

  let runId = "";
  let hasContent = false;
  let finished = false;
  let fallbackStarted = false;
  let startReq: http.ClientRequest | null = null;
  let eventsReq: http.ClientRequest | null = null;
  let fallbackHandle: ChatHandle | null = null;
  let approvalInteraction = false;
  function finish(error?: string): void {
    if (finished || fallbackStarted) return;
    finished = true;
    if (error) {
      cb.onError(
        approvalInteraction ? `Approval flow failed: ${error}` : error,
      );
    } else {
      cb.onDone(sessionId || undefined);
    }
  }

  function fallbackToChatCompletions(): void {
    if (finished || fallbackStarted) return;
    if (approvalInteraction) {
      finish(
        "Hermes lost the run after requesting approval. The prompt was not replayed.",
      );
      return;
    }
    fallbackStarted = true;
    fallbackHandle = sendMessageViaApi(
      message,
      cb,
      profile,
      resumeSessionId,
      history,
      attachments,
      contextFolder,
      override,
      conn,
    );
  }

  function stopRunAndFallback(): void {
    if (finished || fallbackStarted) return;
    if (runId) postRunStop(apiUrl, profile, runId, conn);
    eventsReq?.destroy();
    fallbackToChatCompletions();
  }

  function handleRunEvent(raw: Record<string, unknown>): void {
    if (finished || fallbackStarted) return;
    const eventName = typeof raw.event === "string" ? raw.event : "";
    if (eventName === "message.delta") {
      const delta = typeof raw.delta === "string" ? raw.delta : "";
      if (delta) {
        hasContent = true;
        announceSessionId(sessionId);
        cb.onChunk(delta);
      }
      return;
    }

    const reasoning = runEventReasoningText(raw);
    if (reasoning && cb.onReasoningChunk) {
      announceSessionId(sessionId);
      cb.onReasoningChunk(reasoning);
      return;
    }

    const toolEvent = chatToolEventFromRunEvent(raw);
    if (toolEvent) {
      announceSessionId(sessionId);
      if (cb.onToolEvent) {
        cb.onToolEvent(toolEvent);
      } else if (cb.onToolProgress) {
        cb.onToolProgress(chatToolProgressLabel(toolEvent));
      }
      return;
    }

    if (eventName === "run.completed") {
      const output = typeof raw.output === "string" ? raw.output : "";
      if (output && !hasContent) {
        hasContent = true;
        announceSessionId(sessionId);
        cb.onChunk(output);
      }
      const usage = runCompletedUsage(raw);
      if (usage && cb.onUsage) cb.onUsage(usage);
      finish();
      return;
    }

    if (eventName === "run.failed") {
      const err =
        typeof raw.error === "string" && raw.error
          ? raw.error
          : "Hermes run failed.";
      if (!hasContent) {
        fallbackToChatCompletions();
        return;
      }
      finish(err);
      return;
    }

    if (eventName === "run.cancelled") {
      finish(hasContent ? undefined : "Hermes run was cancelled.");
      return;
    }

    if (eventName === "approval.request") {
      approvalInteraction = true;
      // The current upstream Runs endpoint ignores request_id and resolves
      // FIFO. A stale card could approve a different command after a timeout.
      // Keep ordinary Runs streaming, but never approve through that endpoint.
      if (runId) postRunStop(apiUrl, profile, runId, conn);
      finish(
        "Hermes stopped this run because its approval API cannot safely target a specific command. Use Dashboard chat for manual command approvals.",
      );
      eventsReq?.destroy();
    }
  }

  function openEventStream(nextRunId: string): void {
    const eventsUrl = `${apiUrl}/v1/runs/${encodeURIComponent(nextRunId)}/events`;
    const requester = eventsUrl.startsWith("https") ? https : http;
    eventsReq = requester.request(
      eventsUrl,
      {
        method: "GET",
        headers: getApiAuthHeaders(profile, conn),
        signal: controller.signal,
        timeout: 120000,
      },
      (res) => {
        if (res.statusCode !== 200) {
          stopRunAndFallback();
          return;
        }
        let buffer = "";
        const decoder = new StringDecoder("utf8");
        res.on("data", (chunk: Buffer) => {
          buffer += decoder.write(chunk);
          const parts = buffer.split("\n\n");
          buffer = parts.pop() || "";
          for (const part of parts) {
            const parsed = parseRunSseBlock(part);
            if (!parsed || !parsed.data || parsed.data.startsWith(":")) {
              continue;
            }
            try {
              handleRunEvent(
                JSON.parse(parsed.data) as Record<string, unknown>,
              );
            } catch {
              /* malformed run event — skip */
            }
          }
        });
        res.on("end", () => {
          buffer += decoder.end();
          if (buffer.trim()) {
            const parsed = parseRunSseBlock(buffer);
            if (parsed?.data) {
              try {
                handleRunEvent(
                  JSON.parse(parsed.data) as Record<string, unknown>,
                );
              } catch {
                /* malformed run event — skip */
              }
            }
          }
          if (!finished && approvalInteraction) {
            if (runId) postRunStop(apiUrl, profile, runId, conn);
            finish(
              "Run event stream ended while approval was pending. The run was stopped without approving.",
            );
          } else if (!finished) {
            finish();
          }
        });
      },
    );
    eventsReq.on("error", (err) => {
      if (err.name === "AbortError" || finished) return;
      if (!hasContent) {
        stopRunAndFallback();
        return;
      }
      finish(`Run event stream failed: ${err.message}`);
    });
    eventsReq.on("timeout", () => {
      eventsReq?.destroy();
      if (!hasContent) {
        stopRunAndFallback();
        return;
      }
      finish("Run event stream timed out.");
    });
    eventsReq.end();
  }

  const startUrl = `${apiUrl}/v1/runs`;
  const requester = startUrl.startsWith("https") ? https : http;
  startReq = requester.request(
    startUrl,
    {
      method: "POST",
      headers,
      signal: controller.signal,
      timeout: 30000,
    },
    (res) => {
      let raw = "";
      res.on("data", (chunk) => {
        raw += chunk.toString();
      });
      res.on("end", () => {
        if (res.statusCode !== 202 && res.statusCode !== 200) {
          fallbackToChatCompletions();
          return;
        }
        try {
          const parsed = JSON.parse(raw) as { run_id?: unknown };
          runId = typeof parsed.run_id === "string" ? parsed.run_id : "";
        } catch {
          runId = "";
        }
        if (!runId) {
          fallbackToChatCompletions();
          return;
        }
        openEventStream(runId);
      });
    },
  );
  startReq.on("error", (err) => {
    if (err.name === "AbortError" || finished) return;
    fallbackToChatCompletions();
  });
  startReq.on("timeout", () => {
    startReq?.destroy();
    fallbackToChatCompletions();
  });
  startReq.write(bodyBuf);
  startReq.end();

  return {
    abort: () => {
      if (finished && !fallbackStarted) return;
      controller.abort();
      startReq?.destroy();
      eventsReq?.destroy();
      fallbackHandle?.abort();
      if (runId) postRunStop(apiUrl, profile, runId, conn);
    },
  };
}

async function sendMessageViaTuiGateway(
  message: string,
  cb: ChatCallbacks,
  profile?: string,
  resumeSessionId?: string,
  history?: Array<{ role: string; content: string }>,
  contextFolder?: string,
  conn: ConnectionConfig = getConnectionConfig(),
  connectionId?: string,
): Promise<ChatHandle> {
  const client = getTuiGatewayClient(profile);
  let activeSessionId = "";
  let storedSessionId = resumeSessionId || "";
  let finished = false;
  let hasGatewayOutput = false;
  let hasSessionInfo = false;
  let streamedText = "";
  let fallbackAborted = false;
  let fallbackHandle: ChatHandle | null = null;
  let fallbackStarted = false;
  let promptSubmitted = false;
  let approvalInteraction = false;
  let interactiveRequestSeen = false;
  let cleanup = (): void => undefined;
  // request_id of an in-flight clarify question, if the agent is awaiting an
  // answer. Cleared on turn end so an abandoned turn leaks no stale resolver.
  let pendingClarifyId: string | null = null;
  const pendingApprovalIds = new Set<string>();
  const interactiveServerRequests = new Map<string, GatewayServerRequest>();
  const interactiveCards = new Map<
    string,
    { requestId: string; kind: "approval" | "clarify" }
  >();
  const sensitiveRequests = new Map<string, AbortController>();
  let announcedSessionId = "";

  // @lat: [[sidebar-navigation#Provisional fresh sessions#Live first-turn rows]]
  //
  // First real turn activity (visible text, reasoning, or a tool event) is
  // also the moment a fresh session id stops being provisional, exactly as
  // in sendMessageViaApi. Announcing here instead of waiting for finish() is
  // what puts a still-running first turn on the sidebar list (#980), while a
  // turn that dies before producing anything still leaves no row behind. The
  // stored id is announced because that is the one finish() reports and the
  // one state.db (and therefore the session cache) is keyed by.
  function noteGatewayActivity(): void {
    hasGatewayOutput = true;
    if (!storedSessionId || announcedSessionId === storedSessionId) return;
    announcedSessionId = storedSessionId;
    cb.onSessionStarted?.(storedSessionId);
  }

  function clearApprovals(): void {
    for (const requestId of pendingApprovalIds) {
      clearPendingApproval(requestId);
    }
    pendingApprovalIds.clear();
  }

  function clearServerInteractions(): void {
    for (const controller of sensitiveRequests.values()) controller.abort();
    sensitiveRequests.clear();
    for (const id of interactiveServerRequests.keys()) {
      client.rejectServerRequest(
        id,
        -32000,
        "The originating chat turn has ended.",
      );
    }
    for (const [id, card] of interactiveCards) {
      cb.onRequestCancelled?.(card);
      interactiveCards.delete(id);
    }
    interactiveCards.clear();
    interactiveServerRequests.clear();
  }

  function finish(error?: string): void {
    if (finished) return;
    finished = true;
    if (pendingClarifyId) {
      clearPendingClarify(pendingClarifyId);
      pendingClarifyId = null;
    }
    clearApprovals();
    clearServerInteractions();
    cleanup();
    if (error) {
      cb.onError(
        approvalInteraction ? `Approval flow failed: ${error}` : error,
      );
    } else {
      cb.onDone(storedSessionId || undefined);
    }
  }

  function cancel(): void {
    if (finished) return;
    finished = true;
    if (pendingClarifyId) {
      clearPendingClarify(pendingClarifyId);
      pendingClarifyId = null;
    }
    clearApprovals();
    clearServerInteractions();
    cleanup();
  }

  function startApiFallback(reason: string): void {
    if (finished || fallbackStarted) return;
    if (interactiveRequestSeen || approvalInteraction) {
      finish(
        `${reason} The prompt was not replayed after the interactive request.`,
      );
      return;
    }
    fallbackStarted = true;
    cleanup();
    client.stop();
    console.warn(
      "[chat] Hermes gateway stream failed before output; falling back to API stream:",
      reason,
    );
    void sendMessageViaNonGatewayApi(
      message,
      cb,
      profile,
      resumeSessionId,
      history,
      undefined,
      contextFolder,
      undefined,
      conn,
    )
      .then((handle) => {
        fallbackHandle = handle;
        if (fallbackAborted) handle.abort();
      })
      .catch((error) => {
        finish(error instanceof Error ? error.message : String(error));
      });
  }

  const handleGatewayEvent = (event: GatewayEvent): void => {
    if (finished || fallbackStarted) return;
    if (
      event.type === "gateway.disconnected" &&
      (approvalInteraction || interactiveRequestSeen)
    ) {
      finish(
        "The gateway disconnected after requesting user input. The prompt was not replayed.",
      );
      return;
    }
    if (event.session_id && event.session_id !== activeSessionId) return;

    if (event.type === "request.cancel") {
      const id = event.payload?.id;
      if (typeof id !== "string") return;
      sensitiveRequests.get(id)?.abort();
      sensitiveRequests.delete(id);
      interactiveServerRequests.delete(id);
      const card = interactiveCards.get(id);
      if (!card) return;
      interactiveCards.delete(id);
      if (card.kind === "approval") {
        clearPendingApproval(card.requestId);
        pendingApprovalIds.delete(card.requestId);
      } else {
        clearPendingClarify(card.requestId);
        if (pendingClarifyId === card.requestId) pendingClarifyId = null;
      }
      cb.onRequestCancelled?.(card);
      return;
    }

    if (event.type === "session.info") {
      if (connectionId) {
        recordAgentRuntimeInfo(event.payload, profile, connectionId);
      }
      hasSessionInfo = true;
      return;
    }

    const delta = gatewayMessageDelta(event);
    if (delta) {
      streamedText += delta;
      noteGatewayActivity();
      cb.onChunk(delta);
      return;
    }

    const reasoning = gatewayReasoningText(event);
    if (reasoning && cb.onReasoningChunk) {
      noteGatewayActivity();
      cb.onReasoningChunk(reasoning);
      return;
    }

    const toolEvent = gatewayToolEvent(event);
    if (toolEvent) {
      noteGatewayActivity();
      if (cb.onToolEvent) {
        cb.onToolEvent(toolEvent);
      } else if (cb.onToolProgress) {
        cb.onToolProgress(chatToolProgressLabel(toolEvent));
      }
      return;
    }

    if (event.type === "message.complete") {
      const finalText = gatewayMessageCompleteText(event);
      const completionSuffix = gatewayCompletionSuffix(streamedText, finalText);
      if (completionSuffix) {
        streamedText += completionSuffix;
        cb.onChunk(completionSuffix);
      }
      const usage = gatewayUsage(event);
      if (usage && cb.onUsage) cb.onUsage(usage);
      finish();
      return;
    }

    if (event.type === "error") {
      if (!promptSubmitted) return;
      const error =
        typeof event.payload?.message === "string"
          ? event.payload.message
          : "Hermes gateway stream reported an error.";
      if (!hasGatewayOutput) {
        startApiFallback(error);
        return;
      }
      finish(error);
      return;
    }

    if (event.type === "approval.request") {
      approvalInteraction = true;
      interactiveRequestSeen = true;
      const gatewayRequestId = gatewayApprovalRequestId(event.payload);
      const serverRequestId =
        typeof event.payload?.server_request_id === "string"
          ? event.payload.server_request_id
          : null;
      if (!gatewayRequestId) {
        void client
          .request("session.interrupt", { session_id: activeSessionId }, 5_000)
          .catch(() => undefined);
        finish(
          "Hermes did not provide an addressable approval request. The turn was stopped without approving.",
        );
        return;
      }
      let requestId = "";
      const normalized = normalizeApprovalRequest(event.payload, "");
      requestId = registerPendingApproval(
        normalized.choices,
        async (choice) => {
          if (pendingApprovalIds.values().next().value !== requestId) {
            return false;
          }
          if (serverRequestId) {
            const sent = client.respondServerRequest(serverRequestId, {
              choice,
              all: false,
            });
            if (sent) {
              pendingApprovalIds.delete(requestId);
              interactiveCards.delete(serverRequestId);
              interactiveServerRequests.delete(serverRequestId);
            }
            return sent;
          }
          const result = await client.request<{ resolved?: unknown }>(
            "approval.respond",
            {
              session_id: activeSessionId,
              request_id: gatewayRequestId,
              choice,
              all: false,
            },
            30_000,
          );
          if (result?.resolved !== 1) {
            void client
              .request(
                "session.interrupt",
                { session_id: activeSessionId },
                5_000,
              )
              .catch(() => undefined);
            finish(
              "Hermes could not confirm the selected approval request. The turn was stopped without replaying the prompt.",
            );
            return false;
          }
          pendingApprovalIds.delete(requestId);
          return true;
        },
      );
      pendingApprovalIds.add(requestId);
      if (serverRequestId)
        interactiveCards.set(serverRequestId, { requestId, kind: "approval" });
      const request = { ...normalized, requestId };
      let delivered = false;
      try {
        delivered = cb.onApproval?.(request) !== false && !!cb.onApproval;
      } catch {
        delivered = false;
      }
      if (!delivered) {
        clearPendingApproval(requestId);
        pendingApprovalIds.delete(requestId);
        void client
          .request("session.interrupt", { session_id: activeSessionId }, 5_000)
          .catch(() => undefined);
        finish(
          "Hermes requested approval, but no approval listener is available. The turn was stopped without approving.",
        );
      }
      return;
    }

    if (event.type === "clarify.request") {
      interactiveRequestSeen = true;
      const gatewayRequestId =
        typeof event.payload?.request_id === "string"
          ? event.payload.request_id
          : "";
      const serverRequestId =
        typeof event.payload?.server_request_id === "string"
          ? event.payload.server_request_id
          : null;
      const requestId = serverRequestId
        ? `clarify-${randomUUID()}`
        : gatewayRequestId;
      if (!gatewayRequestId) {
        // No id to answer — fall back to the legacy interrupt so the turn ends
        // cleanly rather than hanging on a question we can never resolve.
        void client
          .request("session.interrupt", { session_id: activeSessionId }, 5_000)
          .catch(() => undefined);
        finish(
          "Hermes requested clarify input, but the gateway provided no request_id to answer.",
        );
        return;
      }
      pendingClarifyId = requestId;
      // The resolver closes over the live gateway client; the renderer's answer
      // (via the clarify-respond IPC handler) forwards it to clarify.respond.
      registerPendingClarify(requestId, (answer: string) => {
        if (serverRequestId) {
          const request = interactiveServerRequests.get(serverRequestId);
          const result = request && gatewayClarifyResult(request, answer);
          if (!result || !client.respondServerRequest(serverRequestId, result))
            return false;
          interactiveCards.delete(serverRequestId);
          interactiveServerRequests.delete(serverRequestId);
          if (pendingClarifyId === requestId) pendingClarifyId = null;
          return true;
        }
        if (pendingClarifyId === requestId) pendingClarifyId = null;
        void client
          .request(
            "clarify.respond",
            { request_id: gatewayRequestId, answer },
            300_000,
          )
          .catch((error) => {
            const message =
              error instanceof Error ? error.message : String(error);
            if (!hasGatewayOutput) {
              startApiFallback(message);
              return;
            }
            finish(message);
          });
        return undefined;
      });
      if (serverRequestId)
        interactiveCards.set(serverRequestId, { requestId, kind: "clarify" });
      const payload = event.payload as
        | {
            question?: string;
            prompt?: string;
            choices?: unknown;
            questions?: GatewayClarifyQuestion[];
            answers?: Record<string, string | null>;
          }
        | undefined;
      cb.onClarify?.({
        requestId,
        question: String(payload?.question ?? payload?.prompt ?? ""),
        choices: Array.isArray(payload?.choices)
          ? payload.choices.map((c) => String(c))
          : [],
        ...(serverRequestId && payload?.questions
          ? { questions: payload.questions }
          : {}),
        ...(serverRequestId && payload?.answers
          ? { answers: payload.answers }
          : {}),
      });
      return;
    }

    if (event.type === "sudo.request" || event.type === "secret.request") {
      interactiveRequestSeen = true;
      const isSudo = event.type === "sudo.request";
      const requestId =
        typeof event.payload?.request_id === "string"
          ? event.payload.request_id
          : "";
      if (!requestId) {
        void client
          .request("session.interrupt", { session_id: activeSessionId }, 5_000)
          .catch(() => undefined);
        finish(
          `Hermes requested ${event.type.replace(".request", "")} input, but the gateway provided no request_id to answer.`,
        );
        return;
      }
      // A sudo password / secret value is sensitive — collect it in the
      // hardened askpass modal (never the chat transcript) and forward it to
      // the gateway. Cancel maps to "" (a safe skip the gateway handles).
      //
      // For secret.request: try the configured security provider first. If the
      // vault already holds the key, answer silently without prompting the user.
      const payload = event.payload as
        | { prompt?: string; env_var?: string }
        | undefined;
      const envVar = String(payload?.env_var ?? "");

      // Vault-first resolution for secret.request: attempt a provider lookup
      // before falling back to the interactive modal. sudo.request always needs
      // an interactive password — no vault lookup applies.
      const vaultValue = !isSudo && envVar ? getSecret(envVar, profile) : null;

      const collect: Promise<string> =
        vaultValue != null
          ? Promise.resolve(vaultValue)
          : isSudo
            ? promptSudoPassword()
            : promptSecretValue(envVar, String(payload?.prompt ?? ""));

      void collect
        .then((answer) => {
          if (finished) return; // turn was cancelled while modal was open
          const method = isSudo ? "sudo.respond" : "secret.respond";
          const params = isSudo
            ? { request_id: requestId, password: answer }
            : { request_id: requestId, value: answer };
          return client.request(method, params, 300_000);
        })
        .catch((error) => {
          const message =
            error instanceof Error ? error.message : String(error);
          if (!hasGatewayOutput) {
            startApiFallback(message);
            return;
          }
          finish(message);
        });
      return;
    }
  };

  const unsubscribeEvents = client.onEvent(handleGatewayEvent);
  const unsubscribeRequests = client.onServerRequest((request) => {
    if (finished || fallbackStarted) return false;
    if (!activeSessionId) return "defer";
    if (request.sessionId !== activeSessionId) return false;
    if (request.method === "clarify" && !cb.onClarify) return false;
    interactiveRequestSeen = true;
    interactiveServerRequests.set(request.id, request);
    if (
      ["sudo", "secret", "vault.unlock_prompt", "vault.code"].includes(
        request.method,
      )
    ) {
      const controller = new AbortController();
      sensitiveRequests.set(request.id, controller);
      const envVar =
        request.method === "secret" &&
        typeof request.params.env_var === "string"
          ? request.params.env_var
          : "";
      const localValue = envVar ? getSecret(envVar, profile) : null;
      const collect =
        localValue !== null
          ? Promise.resolve({ value: localValue })
          : collectGatewayRequestValue(request, controller.signal);
      void collect
        .then((result) => {
          if (finished || controller.signal.aborted) return;
          if (result) client.respondServerRequest(request.id, result);
          else
            client.rejectServerRequest(
              request.id,
              -32601,
              "This sensitive interaction is not supported.",
            );
        })
        .catch(() => {
          client.rejectServerRequest(
            request.id,
            -32603,
            "The sensitive interaction could not be completed.",
          );
        })
        .finally(() => {
          if (sensitiveRequests.get(request.id) === controller)
            sensitiveRequests.delete(request.id);
          interactiveServerRequests.delete(request.id);
        });
      return true;
    }
    const event = normalizeGatewayServerRequestEvent(request);
    if (!event) {
      interactiveServerRequests.delete(request.id);
      return false;
    }
    handleGatewayEvent(event);
    return true;
  });
  cleanup = (): void => {
    unsubscribeEvents();
    unsubscribeRequests();
  };

  try {
    if (resumeSessionId) {
      const resumed = await client.request<{
        info?: unknown;
        resumed?: string;
        session_id?: string;
      }>("session.resume", {
        cols: 96,
        session_id: resumeSessionId,
      });
      activeSessionId = String(resumed.session_id || "");
      storedSessionId = String(resumed.resumed || resumeSessionId);
      hasSessionInfo = !!resumed.info;
      if (connectionId) {
        recordAgentRuntimeInfo(resumed.info, profile, connectionId);
      }
      client.activateServerRequests();
      client.restoreServerRequests(resumed);
    } else {
      const created = await client.request<{
        info?: unknown;
        session_id?: string;
        stored_session_id?: string;
      }>("session.create", {
        cols: 96,
        ...(contextFolder ? { cwd: contextFolder } : {}),
        ...(history?.length ? { messages: apiHistory(history) } : {}),
      });
      activeSessionId = String(created.session_id || "");
      storedSessionId = String(created.stored_session_id || activeSessionId);
      hasSessionInfo = !!created.info;
      if (connectionId) {
        recordAgentRuntimeInfo(created.info, profile, connectionId);
      }
      client.activateServerRequests();
    }

    if (!activeSessionId) {
      throw new Error("Hermes gateway did not return a session id");
    }

    if (!hasSessionInfo) {
      await waitForGatewayEvent(
        client,
        (event) =>
          event.type === "session.info" && event.session_id === activeSessionId,
        120_000,
      );
    }

    promptSubmitted = true;
    await client.request("prompt.submit", {
      session_id: activeSessionId,
      text: message,
    });
  } catch (error) {
    if (approvalInteraction || interactiveRequestSeen) {
      void client
        .request("session.interrupt", { session_id: activeSessionId }, 5_000)
        .catch(() => undefined);
      finish(
        "The gateway lost the prompt acknowledgment after requesting user input. The prompt was not replayed.",
      );
    } else {
      cleanup();
      if (!promptSubmitted) client.stop();
      throw error;
    }
  }

  return {
    abort: () => {
      if (finished) return;
      if (fallbackStarted) {
        fallbackAborted = true;
        fallbackHandle?.abort();
        cancel();
        return;
      }
      void client
        .request("session.interrupt", { session_id: activeSessionId }, 5_000)
        .catch(() => undefined);
      cancel();
    },
  };
}

// ────────────────────────────────────────────────────
//  CLI fallback (slow path — spawns process)
// ────────────────────────────────────────────────────

const NOISE_PATTERNS = [/^[╭╰│╮╯─┌┐└┘┤├┬┴┼]/, /⚕\s*Hermes/];
const CLI_COMPAT_PROVIDER_OVERRIDE: Record<string, string> = {
  aimlapi: "custom",
};

type ModelConfig = ReturnType<typeof getModelConfig>;

/**
 * Overlay a session-scoped model override on top of the persisted config.yaml
 * model config. Non-empty override fields win; empty/absent fields fall back to
 * the persisted value. The result drives request routing for a single turn
 * without ever touching config.yaml (the global default is preserved — #688).
 */
function effectiveModelConfig(
  profile: string | undefined,
  override?: SessionModelOverride,
): ModelConfig {
  const mc = getModelConfig(profile);
  if (!override) return mc;
  return {
    provider: override.provider || mc.provider,
    model: override.model || mc.model,
    // baseUrl is intentionally taken verbatim from the override (including an
    // empty string) so a switch to a built-in provider clears a stale custom
    // URL; only fall back to the persisted value when the override omits it.
    baseUrl: override.baseUrl !== undefined ? override.baseUrl : mc.baseUrl,
  };
}

function hasAttachments(attachments?: Attachment[]): boolean {
  return (attachments?.length ?? 0) > 0;
}

/**
 * Legacy CLI is only a safe session-override escape hatch for text-only turns.
 * Upstream desktop applies `/model <model> --provider <provider>` on the active
 * gateway session, then attaches media and submits through that same session.
 * If we force an attachment turn through the CLI, images/path refs are silently
 * dropped by `sendMessageViaCli`, so leave attachment turns on the gateway/API
 * path whenever it is available.
 */
export function shouldForceCliForSessionOverride(
  persisted: ModelConfig,
  effective: ModelConfig,
  override: SessionModelOverride | undefined,
  attachments?: Attachment[],
): boolean {
  if (hasAttachments(attachments)) return false;
  const overrideChangesRouting =
    !!override &&
    (effective.provider !== persisted.provider ||
      effective.baseUrl !== persisted.baseUrl);
  return (
    !!CLI_COMPAT_PROVIDER_OVERRIDE[effective.provider] || overrideChangesRouting
  );
}

function sendMessageViaCli(
  message: string,
  cb: ChatCallbacks,
  profile?: string,
  resumeSessionId?: string,
  attachments?: Attachment[],
  override?: SessionModelOverride,
): ChatHandle {
  // CLI fallback can't pipe multimodal content; inline text-file attachments
  // and ignore images.  The gateway is the supported attachment path; this
  // is only hit when the API server isn't reachable.
  if (attachments && attachments.length > 0) {
    const textFiles = attachments.filter(
      (a) => a.kind === "text-file" && typeof a.text === "string",
    );
    if (textFiles.length > 0) {
      const wrapped = textFiles
        .map(
          (f) =>
            `<file name="${escapeXmlAttr(f.name)}" mime="${escapeXmlAttr(f.mime || "text/plain")}">\n${f.text}\n</file>`,
        )
        .join("\n\n");
      message = message.trim() ? `${message}\n\n${wrapped}` : wrapped;
    }
  }
  // Effective config = persisted config.yaml overlaid with the session
  // override. Everything downstream (provider routing, base_url env, key
  // resolution, apiMode lookup) reads from `mc`, so the override drives the
  // whole CLI invocation without touching config.yaml.
  const mc = effectiveModelConfig(profile, override);
  const baseMc = getModelConfig(profile);
  const overrideChangesRouting =
    !!override &&
    (mc.provider !== baseMc.provider || mc.baseUrl !== baseMc.baseUrl);
  const profileEnv = readEnv(profile);

  const args = hermesCliArgs();
  if (profile && profile !== "default") {
    args.push("-p", profile);
  }
  args.push("chat", "-q", message, "-Q", "--source", "desktop");

  if (resumeSessionId) {
    args.push("--resume", resumeSessionId);
  }

  if (mc.model) {
    args.push("-m", mc.model);
  }

  const cliProvider = CLI_COMPAT_PROVIDER_OVERRIDE[mc.provider];
  if (cliProvider) {
    args.push("--provider", cliProvider);
  } else if (overrideChangesRouting && mc.provider && mc.provider !== "auto") {
    // A session override that switches to a named provider (e.g. gemini) must
    // select it explicitly — otherwise the CLI would infer the provider from
    // the now-stale config/env and route to the wrong host.
    args.push("--provider", mc.provider);
  }

  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    PATH: getEnhancedPath(),
    HOME: homedir(),
    HERMES_HOME: HERMES_HOME,
    PYTHONUNBUFFERED: "1",
  };

  // Inject all API keys from the profile .env so the CLI can access them.
  // The built-in remote OpenAI-compatible providers (DeepSeek, Together,
  // Fireworks, Cerebras, Mistral) are listed here too — without them the
  // agent has no way to see the user-configured key when the user picked
  // the built-in provider entry rather than a `custom` entry, and the
  // upstream fallback chain then misroutes the request (see #260 / the
  // `pickAutoApiKeyForCustomProvider` workaround in config.ts).
  const KNOWN_API_KEYS = [
    "OPENROUTER_API_KEY",
    "OPENAI_API_KEY",
    "OLLAMA_API_KEY",
    "AIMLAPI_API_KEY",
    "ANTHROPIC_API_KEY",
    "GROQ_API_KEY",
    "DEEPSEEK_API_KEY",
    "TOGETHER_API_KEY",
    "FIREWORKS_API_KEY",
    "CEREBRAS_API_KEY",
    "MISTRAL_API_KEY",
    "PERPLEXITY_API_KEY",
    "XIAOMI_API_KEY",
    "GLM_API_KEY",
    "KIMI_API_KEY",
    "MINIMAX_API_KEY",
    "MINIMAX_CN_API_KEY",
    "HF_TOKEN",
    "EXA_API_KEY",
    "PARALLEL_API_KEY",
    "TAVILY_API_KEY",
    "FIRECRAWL_API_KEY",
    "FAL_KEY",
    "HONCHO_API_KEY",
    "BROWSERBASE_API_KEY",
    "BROWSERBASE_PROJECT_ID",
    "VOICE_TOOLS_OPENAI_KEY",
    "TINKER_API_KEY",
    "WANDB_API_KEY",
  ];
  // Resolve the configured secrets provider's enumerable secrets ONCE (not
  // per-key): a `command` backend would otherwise spawn the helper ~30 times
  // synchronously here, freezing the main process if the helper blocks on an
  // unlock prompt. list() runs the helper at most once. A bare-value helper that
  // can't enumerate returns {} — those users resolve a key via the targeted
  // getSecret() path elsewhere, never this broadcast loop (which would otherwise
  // spray one secret across every vendor key name).
  const providerSecrets = providerListSafe(profile);
  for (const key of KNOWN_API_KEYS) {
    if (env[key]) continue; // already present (e.g. from process.env spread)
    // Prefer the .env file value, then the provider's enumerated secrets, so a
    // vault-resolved key reaches the agent without being written to plaintext.
    const value = profileEnv[key] || providerSecrets[key];
    if (value) env[key] = value;
  }

  const isCustomEndpoint = OPENAI_COMPAT_PROVIDERS.has(mc.provider);
  if (isCustomEndpoint && mc.baseUrl) {
    // Check if this model has an explicit apiMode from custom_providers
    let modelApiMode: string | null = null;
    try {
      const modelEntry = readModels().find(
        (m) =>
          normalizeModelEndpointUrl(m.baseUrl) ===
            normalizeModelEndpointUrl(mc.baseUrl) && m.model === mc.model,
      );
      if (modelEntry) modelApiMode = modelEntry.apiMode || null;
    } catch {
      /* ignore */
    }
    const isAnthropicProtocol = modelApiMode === "anthropic_messages";
    if (isAnthropicProtocol) {
      env.HERMES_INFERENCE_PROVIDER = "anthropic";
      env.ANTHROPIC_BASE_URL = mc.baseUrl.replace(/\/+$/, "");
    } else {
      env.HERMES_INFERENCE_PROVIDER = "custom";
      env.OPENAI_BASE_URL = mc.baseUrl.replace(/\/+$/, "");
      if (cliProvider === "custom") {
        env.CUSTOM_BASE_URL = mc.baseUrl.replace(/\/+$/, "");
      }
    }

    // Find the host-derived env-var name (if any). Used both for resolving
    // the key here, AND for writing it back into the child env below so
    // both old and new engines locate the same value:
    //
    //  - Old engine (≤ v0.14.0) routes via OPENAI_API_KEY + OPENAI_BASE_URL.
    //  - Current upstream main refuses to forward OPENAI_API_KEY to a
    //    non-openai host and instead derives <VENDOR>_API_KEY from the
    //    URL host (see hermes_cli/runtime_provider.py::_host_derived_api_key).
    //    Without the host-derived var in the child env, chat against a
    //    custom provider on api.deepseek.com / api.groq.com / etc. falls
    //    through to "no-key-required" and 401s.
    //
    // Writing both env-var forms is the additive compat strategy — each
    // engine reads the form it knows; the unused one is dead weight.
    const hostDerivedEnvKey = hostDerivedEnvKeyForUrl(mc.baseUrl);

    // Resolve the right API key: host-derived first, then custom provider
    // entry from models.json, then CUSTOM_API_KEY / OPENAI_API_KEY fallback.
    let resolvedKey = "";
    if (hostDerivedEnvKey) {
      resolvedKey =
        profileEnv[hostDerivedEnvKey] ||
        env[hostDerivedEnvKey] ||
        providerSecrets[hostDerivedEnvKey] ||
        "";
    }
    if (!resolvedKey) {
      // Try custom provider auto-generated key from models.json
      try {
        const endpoint = normalizeModelEndpointUrl(mc.baseUrl);
        for (const matching of readModels()) {
          if (
            matching.provider !== "custom" ||
            normalizeModelEndpointUrl(matching.baseUrl) !== endpoint
          )
            continue;
          const label = matching.providerLabel || matching.name;
          if (!label) continue;
          const envKey2 = customProviderEnvKey(label);
          resolvedKey =
            profileEnv[envKey2] ||
            env[envKey2] ||
            providerSecrets[envKey2] ||
            "";
          if (resolvedKey) break;
        }
      } catch {
        /* ignore */
      }
      if (!resolvedKey) {
        resolvedKey =
          profileEnv.CUSTOM_API_KEY ||
          env.CUSTOM_API_KEY ||
          profileEnv.OPENAI_API_KEY ||
          env.OPENAI_API_KEY ||
          "";
      }
    }
    // Local servers (localhost/127.0.0.1) don't need a real key
    if (!resolvedKey && /localhost|127\.0\.0\.1/i.test(mc.baseUrl)) {
      resolvedKey = "no-key-required";
    }
    if (isAnthropicProtocol) {
      env.ANTHROPIC_API_KEY = resolvedKey || "no-key-required";
    } else {
      env.OPENAI_API_KEY = resolvedKey || "no-key-required";
    }

    // Forward-compat with upstream main: also write the host-derived
    // env var so `_host_derived_api_key` finds it. Only when the URL
    // matches a known vendor (NOT for generic local LLMs), and only
    // when we have a real key — never propagate "no-key-required" to
    // a vendor-scoped slot, and never overwrite OPENAI_API_KEY /
    // ANTHROPIC_API_KEY through this path (they're handled above).
    if (
      hostDerivedEnvKey &&
      hostDerivedEnvKey !== "OPENAI_API_KEY" &&
      hostDerivedEnvKey !== "ANTHROPIC_API_KEY" &&
      resolvedKey &&
      resolvedKey !== "no-key-required"
    ) {
      env[hostDerivedEnvKey] = resolvedKey;
    }

    if (shouldPruneOpenRouterApiKey(hostDerivedEnvKey)) {
      delete env.OPENROUTER_API_KEY;
    }
    delete env.ANTHROPIC_TOKEN;
    delete env.OPENROUTER_BASE_URL;
  }

  const proc = spawn(HERMES_PYTHON, args, {
    cwd: HERMES_REPO,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    ...HIDDEN_SUBPROCESS_OPTIONS,
  });

  let hasOutput = false;
  let capturedSessionId = "";
  let outputBuffer = "";

  function captureSessionId(text: string): void {
    const sidMatch = text.match(/session_id:\s*(\S+)/);
    if (sidMatch) capturedSessionId = sidMatch[1];
  }

  function processOutput(raw: Buffer): void {
    const text = stripAnsi(raw.toString());
    outputBuffer += text;

    captureSessionId(outputBuffer);

    const cleaned = text.replace(/session_id:\s*\S+\n?/g, "");
    const lines = cleaned.split("\n");
    const result: string[] = [];
    for (const line of lines) {
      const t = line.trim();
      if (t && NOISE_PATTERNS.some((p) => p.test(t))) continue;
      result.push(line);
    }

    const output = result.join("\n");
    if (output) {
      hasOutput = true;
      cb.onChunk(output);
    }
  }

  proc.stdout?.on("data", processOutput);

  let stderrBuffer = "";
  proc.stderr?.on("data", (data: Buffer) => {
    const text = stripAnsi(data.toString());
    captureSessionId(text);
    if (
      !text.trim() ||
      text.includes("UserWarning") ||
      text.includes("FutureWarning")
    ) {
      return;
    }
    // Forward errors visibly to the chat
    if (
      /❌|⚠️|Error|Traceback|error|failed|denied|unauthorized|invalid/i.test(
        text,
      )
    ) {
      hasOutput = true;
      cb.onChunk(text);
    } else {
      // Buffer other stderr for reporting on non-zero exit
      stderrBuffer += text;
    }
  });

  proc.on("close", (code) => {
    if (code === 0 || hasOutput) {
      cb.onDone(capturedSessionId || undefined);
    } else {
      const detail = stderrBuffer.trim();
      cb.onError(
        detail
          ? `Hermes exited with code ${code}: ${detail}`
          : `Hermes exited with code ${code}. Check your model configuration and API key.`,
      );
    }
  });

  proc.on("error", (err) => {
    cb.onError(err.message);
  });

  return {
    abort: () => {
      proc.kill("SIGTERM");
      setTimeout(() => {
        if (!proc.killed) proc.kill("SIGKILL");
      }, 3000);
    },
  };
}

// ────────────────────────────────────────────────────
//  Public API: auto-routes to HTTP API or CLI fallback
// ────────────────────────────────────────────────────

let apiServerAvailable: boolean | null = null; // cached after first check

function setApiCacheFor(
  profile: string | undefined,
  value: boolean | null,
): void {
  if (profileKey(profile) === profileKey(undefined)) {
    apiServerAvailable = value;
  }
}

function isLocalApiTransportError(error: string): boolean {
  return /^API request failed:.*(?:\b(?:ECONNREFUSED|ECONNRESET|ETIMEDOUT|EPIPE)\b|socket hang up)/i.test(
    error,
  );
}

async function sendMessageViaNonGatewayApi(
  message: string,
  cb: ChatCallbacks,
  profile?: string,
  resumeSessionId?: string,
  history?: Array<{ role: string; content: string }>,
  attachments?: Attachment[],
  contextFolder?: string,
  override?: SessionModelOverride,
  conn: ConnectionConfig = getConnectionConfig(),
): Promise<ChatHandle> {
  const approvalCommand = /^\/(?:approve|deny)\b/i.test(message.trim());
  if (!attachments?.length && !approvalCommand) {
    const capabilities = await getApiCapabilities(profile, conn);
    if (supportsHermesRunsTransport(capabilities)) {
      return sendMessageViaRuns(
        message,
        cb,
        profile,
        resumeSessionId,
        history,
        attachments,
        contextFolder,
        override,
        conn,
      );
    }
  }

  return sendMessageViaApi(
    message,
    cb,
    profile,
    resumeSessionId,
    history,
    attachments,
    contextFolder,
    override,
    conn,
  );
}

async function sendMessageViaBestApi(
  message: string,
  cb: ChatCallbacks,
  profile?: string,
  resumeSessionId?: string,
  history?: Array<{ role: string; content: string }>,
  attachments?: Attachment[],
  contextFolder?: string,
  override?: SessionModelOverride,
  conn: ConnectionConfig = getConnectionConfig(),
  connectionId?: string,
): Promise<ChatHandle> {
  const approvalCommand = /^\/(?:approve|deny)\b/i.test(message.trim());
  // Skip the TUI gateway when a session-scoped model override is active — the
  // TUI gateway reads its model from config.yaml and has no per-request
  // override mechanism. The API path below already honours the override.
  if (
    shouldUseTuiGatewayClient() &&
    !isRemoteMode(conn) &&
    !attachments?.length &&
    !approvalCommand &&
    !override
  ) {
    try {
      return await sendMessageViaTuiGateway(
        message,
        cb,
        profile,
        resumeSessionId,
        history,
        contextFolder,
        conn,
        connectionId,
      );
    } catch (error) {
      console.warn(
        "[chat] Hermes gateway stream unavailable; falling back to API stream:",
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  return sendMessageViaNonGatewayApi(
    message,
    cb,
    profile,
    resumeSessionId,
    history,
    attachments,
    contextFolder,
    override,
    conn,
  );
}

async function sendMessageViaBestApiWithLocalRecovery(
  message: string,
  cb: ChatCallbacks,
  profile?: string,
  resumeSessionId?: string,
  history?: Array<{ role: string; content: string }>,
  attachments?: Attachment[],
  contextFolder?: string,
  override?: SessionModelOverride,
  conn: ConnectionConfig = getConnectionConfig(),
  connectionId?: string,
): Promise<ChatHandle> {
  let aborted = false;
  let retrying = false;
  let sawOutput = false;
  let settled = false;
  let activeHandle: ChatHandle | null = null;

  const recoverAfterPartialOutput = (error: string): void => {
    if (aborted || retrying || settled) return;

    retrying = true;
    activeHandle?.abort();
    setApiCacheFor(profile, false);
    settled = true;
    cb.onError(error);

    void startGatewayWithRecovery(profile)
      .then((recovered) => {
        setApiCacheFor(profile, recovered);
      })
      .catch(() => {
        setApiCacheFor(profile, false);
      });
  };

  const recoverAndRetry = async (): Promise<void> => {
    if (aborted || retrying || settled) return;

    retrying = true;
    activeHandle?.abort();
    setApiCacheFor(profile, false);
    const recovered = await startGatewayWithRecovery(profile);
    if (aborted) return;

    if (recovered) {
      setApiCacheFor(profile, true);
      activeHandle = await sendMessageViaBestApi(
        message,
        cb,
        profile,
        resumeSessionId,
        history,
        attachments,
        contextFolder,
        override,
        conn,
        connectionId,
      );
      return;
    }

    activeHandle = await sendMessageViaCli(
      message,
      cb,
      profile,
      resumeSessionId,
      attachments,
      override,
    );
  };

  const recoverAndFail = async (error: string): Promise<void> => {
    if (aborted || retrying || settled) return;

    retrying = true;
    activeHandle?.abort();
    setApiCacheFor(profile, false);
    const recovered = await startGatewayWithRecovery(profile);
    if (aborted) return;

    setApiCacheFor(profile, recovered);
    settled = true;
    cb.onError(error);
  };

  const handle: ChatHandle = {
    abort: () => {
      aborted = true;
      activeHandle?.abort();
    },
  };

  const callbacks: ChatCallbacks = {
    ...cb,
    onChunk: (text) => {
      sawOutput = true;
      cb.onChunk(text);
    },
    onReasoningChunk: cb.onReasoningChunk
      ? (text) => {
          sawOutput = true;
          cb.onReasoningChunk?.(text);
        }
      : undefined,
    onToolProgress: cb.onToolProgress
      ? (tool) => {
          sawOutput = true;
          cb.onToolProgress?.(tool);
        }
      : undefined,
    onToolEvent: cb.onToolEvent
      ? (event) => {
          sawOutput = true;
          cb.onToolEvent?.(event);
        }
      : undefined,
    onUsage: cb.onUsage,
    onSessionStarted: cb.onSessionStarted,
    onDone: (sessionId) => {
      settled = true;
      cb.onDone(sessionId);
    },
    onError: (error) => {
      if (error.startsWith("Approval flow failed:")) {
        settled = true;
        cb.onError(error);
        return;
      }
      if (sawOutput) {
        recoverAfterPartialOutput(error);
        return;
      }

      if (isLocalApiTransportError(error)) {
        void recoverAndRetry();
        return;
      }

      void recoverAndFail(error);
    },
  };

  activeHandle = await sendMessageViaBestApi(
    message,
    callbacks,
    profile,
    resumeSessionId,
    history,
    attachments,
    contextFolder,
    override,
    conn,
    connectionId,
  );

  return handle;
}

// @lat: [[connections#Session locations#Connection-explicit legacy transport]]
export async function sendMessage(
  message: string,
  cb: ChatCallbacks,
  profile?: string,
  resumeSessionId?: string,
  history?: Array<{ role: string; content: string }>,
  attachments?: Attachment[],
  contextFolder?: string,
  override?: SessionModelOverride,
  conn: ConnectionConfig = getConnectionConfig(),
  connectionId?: string,
): Promise<ChatHandle> {
  ensureInitialized();

  // Remote mode: always use API, no CLI fallback. Cross-provider session
  // overrides are limited to the model string here (no CLI transport remotely).
  if (isRemoteMode(conn)) {
    return sendMessageViaBestApi(
      message,
      cb,
      profile,
      resumeSessionId,
      history,
      attachments,
      contextFolder,
      override,
      conn,
      connectionId,
    );
  }

  const mc = getModelConfig(profile);
  const eff = effectiveModelConfig(profile, override);
  // Official upstream desktop hot-swaps the active gateway session with
  // `/model ... --provider ...` before attaching media and submitting. Our
  // renderer dashboard transport follows that path. The legacy CLI fallback is
  // kept only for text-only turns; it cannot preserve image/path attachments.
  if (shouldForceCliForSessionOverride(mc, eff, override, attachments)) {
    return sendMessageViaCli(
      message,
      cb,
      profile,
      resumeSessionId,
      attachments,
      override,
    );
  }

  // Check API server availability when the cache is cold or known-bad. Once
  // the API is known healthy, keep the normal send path fast and let the API
  // transport error wrapper handle a stale cache caused by external lifecycle
  // events such as `hermes update` or Windows sleep/resume.
  if (apiServerAvailable === null || apiServerAvailable === false) {
    apiServerAvailable = await isApiServerReady(profile, conn);
    if (!apiServerAvailable) {
      apiServerAvailable = await startGatewayWithRecovery(profile);
    }
  }

  if (apiServerAvailable) {
    return sendMessageViaBestApiWithLocalRecovery(
      message,
      cb,
      profile,
      resumeSessionId,
      history,
      attachments,
      contextFolder,
      override,
      conn,
      connectionId,
    );
  }

  // Fallback to CLI
  return sendMessageViaCli(
    message,
    cb,
    profile,
    resumeSessionId,
    attachments,
    override,
  );
}

// Lazy init — called on first sendMessage or gateway start
let _initialized = false;
let _healthCheckInterval: ReturnType<typeof setInterval> | null = null;

function ensureInitialized(): void {
  if (_initialized) return;
  _initialized = true;
  // Note: api_server config is written per-profile by startGateway() now
  // (each profile needs its own port), so ensureInitialized only owns the
  // shared health poller.
  startHealthPolling();
  warmTuiGatewayClient();
}

function startHealthPolling(): void {
  if (_healthCheckInterval) return;
  _healthCheckInterval = setInterval(async () => {
    apiServerAvailable = await isApiServerReady();
    // Stop polling once API is confirmed available — only re-check on demand
    if (apiServerAvailable && _healthCheckInterval) {
      clearInterval(_healthCheckInterval);
      _healthCheckInterval = null;
    }
  }, 15000);
}

export function stopHealthPolling(): void {
  if (_healthCheckInterval) {
    clearInterval(_healthCheckInterval);
    _healthCheckInterval = null;
  }
}

// ────────────────────────────────────────────────────
//  Gateway management
// ────────────────────────────────────────────────────

// Profiles each own a gateway, keyed by profileKey() ("default" for the
// default profile, the profile name otherwise). Tracking them in maps —
// rather than a single global — lets several profiles' gateways run at once
// (e.g. each keeping its own Telegram bot online), which is the documented
// hermes model: one gateway per profile, bound to that profile's own port.
const gatewayProcesses = new Map<string, ChildProcess>();
const appStartedProfiles = new Set<string>();

export interface GatewayStartResult {
  success: boolean;
  running: boolean;
  alreadyRunning?: boolean;
  error?: string;
  logPath?: string;
}

/**
 * Clear the cached API-server-ready flag, but only when `profile` is the one
 * the desktop currently addresses (the active profile). A *background*
 * profile's gateway dying must not flip the active profile's chat into the
 * CLI-fallback path on its next message.
 */
function invalidateApiCacheFor(profile?: string): void {
  if (profileKey(profile) === profileKey(undefined)) {
    apiServerAvailable = false;
  }
}

function getGatewaySpawnError(): string | null {
  if (!existsSync(HERMES_PYTHON)) {
    return (
      `Cannot start the gateway because the Hermes Python interpreter was not found at ${HERMES_PYTHON}. ` +
      "Install or repair Hermes Agent, then try again."
    );
  }
  if (!existsSync(HERMES_REPO)) {
    return (
      `Cannot start the gateway because the hermes-agent repository was not found at ${HERMES_REPO}. ` +
      "Install or repair Hermes Agent, then try again."
    );
  }
  return null;
}

function canSpawnGateway(): boolean {
  const error = getGatewaySpawnError();
  if (error) {
    console.error(`[gateway] ${error}`);
    return false;
  }
  return true;
}

function gatewayLogPath(profile?: string): string {
  const logDir = profileHome(resolveProfile(profile));
  try {
    mkdirSync(logDir, { recursive: true });
  } catch {
    // ignore
  }
  return join(logDir, "gateway-stderr.log");
}

export function buildGatewayEnv(profile?: string): Record<string, string> {
  // Make sure this profile's config.yaml enables the api_server and binds the
  // profile's own port before we spawn.
  ensureApiServerConfig(profile);
  const port = getProfilePort(profile);

  const gatewayEnv: Record<string, string> = {
    ...(process.env as Record<string, string>),
    PATH: getEnhancedPath(),
    HOME: homedir(),
    HERMES_HOME: HERMES_HOME,
    API_SERVER_ENABLED: "true",
    // Bind to this profile's port. config.yaml's api_server.port wins when
    // present (getProfilePort keeps it collision-free); this env value covers
    // the case where the block exists but omits an explicit port.
    API_SERVER_PORT: String(port),
  };

  // Inject ALL profile API keys so the gateway can authenticate with any provider.
  const profileEnv = readEnv(profile);
  for (const [k, value] of Object.entries(profileEnv)) {
    if (value) {
      gatewayEnv[k] = value;
    }
  }

  // Overlay provider-enumerated secrets BENEATH the values above (fill only
  // keys still absent), so a `command`-provider user gets the same resolved
  // key set on the gateway-spawn path as on the CLI fallback path:
  // process.env > .env > provider.
  for (const [k, value] of Object.entries(providerListSafe(profile))) {
    if (value && !gatewayEnv[k]) {
      gatewayEnv[k] = value;
    }
  }

  // Inject the resolved API_SERVER_KEY into the gateway's env.
  //
  // The desktop's `getApiServerKey` reads the shared secret from six
  // sources: config.yaml top-level `API_SERVER_KEY:`, `.env`
  // `API_SERVER_KEY=`, and config.yaml `api_server.token:` (each per-profile
  // and default-profile). The upstream gateway's `APIServerAdapter` (see
  // `gateway/platforms/api_server.py:647`) only reads two of those:
  // `api_server.extra.key` from config.yaml, or `os.getenv("API_SERVER_KEY")`
  // at startup. Upstream `gateway/run.py:608-610` bridges *top-level*
  // config.yaml keys into env vars, so `API_SERVER_KEY:` at the top
  // level works — but the nested `api_server.token:` location does not
  // become an env var, and the gateway never reads it directly.
  //
  // The result is a divergence: the desktop happily sends
  // `Authorization: Bearer <key>` + `X-Hermes-Session-Id` for users
  // whose key lives in `api_server.token`, while the gateway's
  // `self._api_key` is empty and returns 403 with
  //   "Session continuation requires API key authentication.
  //    Configure API_SERVER_KEY to enable this feature."
  // (api_server.py:1097-1109). This is what users on Telegram, Reddit,
  // and several open issues have been hitting since v0.5.1 — PR #357
  // started sending the session header on every fresh chat, which made
  // the latent divergence user-visible on every send.
  //
  // Bridging the desktop's resolved value into the spawn env makes the
  // gateway's `os.getenv("API_SERVER_KEY")` fallback see whatever the
  // desktop sees, regardless of source. This is the canonical fix until
  // upstream learns to read `api_server.token` directly.
  const resolvedApiServerKey = getApiServerKey(profile);
  if (resolvedApiServerKey) {
    gatewayEnv.API_SERVER_KEY = resolvedApiServerKey;
  }

  return gatewayEnv;
}

function gatewayCliCommandArgs(
  profile: string | undefined,
  command: string[],
): string[] {
  const resolved = resolveProfile(profile);
  return resolved ? ["--profile", resolved, ...command] : command;
}

export function startGatewayDetailed(profile?: string): GatewayStartResult {
  // Defensive: the local gateway is never the right thing to spawn in
  // remote/SSH mode — the user is pointing at an off-machine server.
  // Callers should already gate, but several IPC handlers historically
  // forgot to (issue #266), and reaching `spawn(HERMES_PYTHON, …)` when
  // there's no local hermes-agent install produces an uncaught ENOENT
  // that pops a generic error dialog.  Refuse cleanly here.
  if (isRemoteMode()) {
    const error =
      "The local gateway can only be started in local mode. Switch to local mode, or start the gateway on the remote Hermes host.";
    console.warn(
      "[gateway] startGateway() called in remote/SSH mode — refusing local spawn",
    );
    return { success: false, running: false, error };
  }
  ensureInitialized();
  if (isGatewayRunning(profile)) {
    return { success: true, running: true, alreadyRunning: true };
  }

  // Pre-flight: verify the Python interpreter exists before attempting to
  // spawn. Without this check, spawn() fails with ENOENT and the error is
  // completely silent (stdio:"ignore", no error handler).
  const spawnError = getGatewaySpawnError();
  if (spawnError) {
    console.error(`[gateway] ${spawnError}`);
    return { success: false, running: false, error: spawnError };
  }

  const key = profileKey(profile);
  const gatewayEnv = buildGatewayEnv(profile);

  // Route stderr to a log file so startup errors are visible for debugging.
  // Per-profile log dir so a named profile's failures (e.g. a duplicate bot
  // token, which the gateway refuses to start with) don't get mixed into the
  // default profile's log. stdout is ignored (the gateway daemonizes and
  // writes its own logs).
  const logPath = gatewayLogPath(profile);
  // Open the log synchronously and hand spawn a real fd. A createWriteStream
  // opens its fd asynchronously, so passing the stream to stdio races: when
  // the fd hasn't resolved yet (fd: null) Electron's Node rejects it with
  // ERR_INVALID_ARG_VALUE. An integer fd sidesteps the race entirely.
  let stderrFd: number;
  try {
    stderrFd = openSync(logPath, "a");
  } catch {
    // If the log file can't be opened (e.g. permissions), fall back to
    // discarding stderr rather than failing the whole gateway start.
    stderrFd = -1;
  }

  // Target the specific profile via `--profile <name>` (placed before the
  // subcommand, as the CLI requires). The flag makes the CLI repoint
  // HERMES_HOME at the profile's dir internally; the shared repo/venv stay
  // put. The default profile takes no flag.
  const cliArgs = gatewayCliCommandArgs(profile, ["gateway"]);
  let proc: ChildProcess;
  try {
    proc = spawn(HERMES_PYTHON, hermesCliArgs(cliArgs), {
      cwd: HERMES_REPO,
      env: gatewayEnv,
      stdio: ["ignore", "ignore", stderrFd >= 0 ? stderrFd : "ignore"],
      detached: true,
      ...HIDDEN_SUBPROCESS_OPTIONS,
    });
  } catch (err) {
    if (stderrFd >= 0) {
      try {
        closeSync(stderrFd);
      } catch {
        // best-effort
      }
    }
    const message = err instanceof Error ? err.message : String(err);
    const error = `Failed to start the gateway process: ${message}`;
    console.error(`[gateway:${key}] ${error}`);
    return { success: false, running: false, error, logPath };
  }
  // The child has inherited (dup'd) the fd; close our copy so we don't leak a
  // descriptor on every gateway (re)start.
  if (stderrFd >= 0) {
    try {
      closeSync(stderrFd);
    } catch {
      // best-effort
    }
  }

  proc.on("error", (err) => {
    console.error(
      `[gateway:${key}] Failed to spawn gateway process:`,
      err.message,
    );
    if (gatewayProcesses.get(key) === proc) gatewayProcesses.delete(key);
    appStartedProfiles.delete(key);
    invalidateApiCacheFor(profile);
  });

  proc.on("close", (code, signal) => {
    if (code !== null && code !== 0) {
      console.error(
        `[gateway:${key}] Process exited with code ${code}${signal ? ` (signal: ${signal})` : ""}. ` +
          `Check ${logPath} for details.`,
      );
    }
    if (gatewayProcesses.get(key) === proc) gatewayProcesses.delete(key);
    appStartedProfiles.delete(key);
    invalidateApiCacheFor(profile);
    // Restart health polling to detect if gateway comes back
    startHealthPolling();
  });

  proc.unref();
  gatewayProcesses.set(key, proc);
  appStartedProfiles.add(key);
  warmTuiGatewayClient(profile);

  // Wait a bit then check if API server came up (only meaningful for the
  // active profile, whose URL getApiUrl() resolves to).
  setTimeout(async () => {
    if (profileKey(profile) === profileKey(undefined)) {
      apiServerAvailable = await isApiServerReady(profile);
    }
  }, 3000);

  return { success: true, running: true, logPath };
}

export function startGateway(profile?: string): boolean {
  const result = startGatewayDetailed(profile);
  return result.success && !result.alreadyRunning;
}

function parsePidFromFile(pidFile: string): number | null {
  if (!existsSync(pidFile)) return null;
  try {
    const raw = readFileSync(pidFile, "utf-8").trim();
    // PID file can be JSON ({"pid": 1234, ...}) or plain integer
    const parsed = raw.startsWith("{")
      ? JSON.parse(raw).pid
      : parseInt(raw, 10);
    return typeof parsed === "number" && !isNaN(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * The gateway.pid path for a profile. The hermes CLI writes it into the
 * profile's home directory (~/.hermes/gateway.pid for default,
 * ~/.hermes/profiles/<name>/gateway.pid for a named profile), so each
 * profile's gateway has its own PID file — that's what lets them coexist.
 */
function gatewayPidPath(profile?: string): string {
  return join(profileHome(resolveProfile(profile)), "gateway.pid");
}

function readPidFile(profile?: string): number | null {
  return readPidFileEntry(profile)?.pid ?? null;
}

function readPidFileEntry(
  profile?: string,
): { path: string; pid: number } | null {
  const pidFile = gatewayPidPath(profile);
  const pid = parsePidFromFile(pidFile);
  return pid === null ? null : { path: pidFile, pid };
}

/**
 * Stop a single profile's gateway. Defaults to the active profile. By design
 * this only touches the named profile — switching profiles, app exit, etc.
 * must never take down a *different* profile's gateway (and its bots).
 */
export function stopGateway(
  profileOrForce?: string | boolean,
  force = false,
): boolean {
  const profile =
    typeof profileOrForce === "boolean" ? undefined : profileOrForce;
  const shouldForce =
    typeof profileOrForce === "boolean" ? profileOrForce : force;
  const key = profileKey(profile);
  if (!shouldForce && !appStartedProfiles.has(key)) return false;
  if (isExternallyManagedMultiplexGateway(profile)) return false;

  const proc = gatewayProcesses.get(key);
  if (proc && isChildProcessAlive(proc)) {
    proc.kill("SIGTERM");
  }
  gatewayProcesses.delete(key);

  const pid = readPidFile(profile);
  if (pid) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // already dead
    }
  }
  // Always clear the PID file once we've signalled it. Leaving a stale PID
  // around means the next isGatewayRunning() / stopGateway() call can hit
  // an unrelated process that the OS has since assigned the same PID.
  const pidFile = gatewayPidPath(profile);
  if (existsSync(pidFile)) {
    try {
      unlinkSync(pidFile);
    } catch {
      // best-effort; will be overwritten on next gateway start
    }
  }
  appStartedProfiles.delete(key);
  invalidateApiCacheFor(profile);
  stopTuiGatewayClient(profile);
  return true;
}

// Python image prefixes covering both native Windows (pythonw.exe / python.exe)
// and POSIX (python, python3, pythonw). Used to verify the PID we read from
// gateway.pid actually belongs to a python process before reporting alive.
const GATEWAY_IMAGE_PREFIXES = ["python", "pythonw"];

function isChildProcessAlive(proc: ChildProcess): boolean {
  if (proc.exitCode !== null || proc.signalCode !== null) {
    return false;
  }
  if (typeof proc.pid !== "number") return !proc.killed;
  try {
    process.kill(proc.pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function isExternallyManagedMultiplexGateway(profile?: string): boolean {
  const targetProfile = profileKey(profile);
  return (
    !appStartedProfiles.has(targetProfile) &&
    isMultiplexGatewayRunning(profileHome(), targetProfile, (pid) =>
      pidIsAliveAs(pid, GATEWAY_IMAGE_PREFIXES),
    )
  );
}

export function assertLocalGatewayKeyMutationAllowed(
  key: string,
  profile?: string,
): void {
  if (
    (key === "API_SERVER_KEY" ||
      key === "api_server.token" ||
      key === "api_server.extra.key" ||
      key === "platforms.api_server.extra.key") &&
    isExternallyManagedMultiplexGateway(profile ?? "default")
  ) {
    throw new Error(
      "The API key belongs to a gateway managed outside Hermes One. Change it through that gateway's service manager.",
    );
  }
}

export function isGatewayRunning(profile?: string): boolean {
  const targetProfile = profileKey(profile);
  const proc = gatewayProcesses.get(targetProfile);
  if (proc && isChildProcessAlive(proc)) return true;
  const pid = readPidFile(profile);
  if (pid && pidIsAliveAs(pid, GATEWAY_IMAGE_PREFIXES)) return true;

  // Managed multiplex gateways publish one state file in the default home,
  // not a gateway.pid in every profile they serve.
  return isMultiplexGatewayRunning(profileHome(), targetProfile, (pid) =>
    pidIsAliveAs(pid, GATEWAY_IMAGE_PREFIXES),
  );
}

export function isApiReady(): boolean {
  return apiServerAvailable === true;
}

export function isGatewayHealthy(
  profile?: string,
  conn: ConnectionConfig = getConnectionConfig(),
): Promise<boolean> {
  return isApiServerReady(profile, conn);
}

export function testRemoteConnection(
  url: string,
  apiKey?: string,
): Promise<boolean> {
  const conn = getConnectionConfig();
  const normalized = normaliseRemoteUrl(url);
  const configuredOAuth =
    apiKey === undefined &&
    conn.mode === "remote" &&
    conn.remoteAuthMode === "oauth" &&
    normaliseRemoteUrl(conn.remoteUrl) === normalized;
  const prefersDashboard =
    conn.mode === "remote" &&
    conn.remoteChatTransport !== "legacy" &&
    normaliseRemoteUrl(conn.remoteUrl) === normalized;

  const headers: Record<string, string> = {};
  const resolvedApiKey = resolveRemoteApiKey(url, apiKey);
  if (resolvedApiKey) headers.Authorization = `Bearer ${resolvedApiKey}`;

  // Both the gateway /health and the dashboard /api/status answer JSON. The
  // dashboard SPA answers every unknown path with HTML 200, so an HTML reply is
  // never a healthy Hermes endpoint, whichever path was asked.
  const probeResponse = (
    path: string,
    probeHeaders = headers,
    requireJson = false,
  ): Promise<{
    ok: boolean;
    statusCode: number | undefined;
    looksLikeHtml: boolean;
    validJson?: boolean;
  }> =>
    new Promise((resolve) => {
      const failed = (): void =>
        resolve({ ok: false, statusCode: undefined, looksLikeHtml: false });
      const target = `${normalized}${path}`;
      const mod = target.startsWith("https") ? https : http;
      const req = mod.request(
        target,
        { method: "GET", timeout: 5000, headers: probeHeaders },
        (res) => {
          const contentType = String(res.headers?.["content-type"] || "");
          const looksLikeHtml = contentType.toLowerCase().includes("text/html");
          if (!requireJson) {
            resolve({
              ok: res.statusCode === 200 && !looksLikeHtml,
              statusCode: res.statusCode,
              looksLikeHtml,
            });
            res.resume();
            return;
          }
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("error", failed);
          res.on("aborted", failed);
          res.on("close", () => {
            if (!res.complete) failed();
          });
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            const html = looksLikeHtml || /^\s*</.test(text);
            let validJson = false;
            try {
              JSON.parse(text);
              validJson = true;
            } catch {
              // A header-only success cannot prove protected JSON access.
            }
            resolve({
              ok: res.statusCode === 200 && !html && validJson,
              statusCode: res.statusCode,
              looksLikeHtml: html,
              validJson,
            });
          });
        },
      );
      req.on("error", failed);
      req.on("timeout", () => {
        req.destroy();
        failed();
      });
      req.end();
    });
  const probe = async (
    path: string,
    probeHeaders = headers,
  ): Promise<boolean> => (await probeResponse(path, probeHeaders)).ok;

  // Try both: the saved connection says which to prefer, but a candidate URL
  // (Welcome / Settings test a NEW url before it is saved) may be either a
  // dashboard or a gateway, so the other probe is always the fallback.
  const order =
    configuredOAuth || prefersDashboard
      ? ["/api/status", "/health"]
      : ["/health", "/api/status"];
  return order.reduce<Promise<boolean>>(
    (acc, path) =>
      acc.then(async (ok) => {
        if (ok) return true;
        if (!(await probe(path))) return false;
        if (path === "/health") return probe("/v1/models");
        if (configuredOAuth) return true;
        // Dashboard status is public, even when a supplied token is invalid.
        // Verify candidate token access before saving a successful connection.
        const dashboardHeaders = {
          ...headers,
          ...(resolvedApiKey
            ? { "X-Hermes-Session-Token": resolvedApiKey }
            : {}),
        };
        const sessions = await probeResponse(
          "/api/sessions?limit=1",
          dashboardHeaders,
          true,
        );
        if (sessions.ok) return true;
        // A fresh Agent may not have state.db until its first session is
        // created. Only that service-unavailable response permits a second,
        // read-only protected endpoint to verify the same candidate token.
        if (
          sessions.statusCode !== 503 ||
          sessions.looksLikeHtml ||
          !sessions.validJson
        )
          return false;
        return (await probeResponse("/api/profiles", dashboardHeaders, true))
          .ok;
      }),
    Promise.resolve(false),
  );
}

async function waitForApiServerStopped(
  profile?: string,
  timeoutMs = 5000,
  pollMs = 250,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await isApiServerReady(profile))) return true;
    await delay(pollMs);
  }
  return false;
}

function gatewayRestartProfileKey(profile?: string): string {
  return profileKey(profile);
}

let gatewayRestartQueueTail: Promise<unknown> = Promise.resolve();
const gatewayRestartByProfile = new Map<string, Promise<boolean>>();

function markGatewayRestartFailed(profile?: string): void {
  const key = profileKey(profile);
  gatewayProcesses.delete(key);
  appStartedProfiles.delete(key);
  invalidateApiCacheFor(profile);
  startHealthPolling();
}

function restoreGatewayAfterRestartFailure(
  profile: string | undefined,
  previousProcess: ChildProcess | null,
  previousStartedByApp: boolean,
  previousPidEntry: { path: string; pid: number } | null = null,
): void {
  const key = profileKey(profile);
  if (previousProcess && isChildProcessAlive(previousProcess)) {
    gatewayProcesses.set(key, previousProcess);
    if (previousStartedByApp) {
      appStartedProfiles.add(key);
    } else {
      appStartedProfiles.delete(key);
    }
    invalidateApiCacheFor(profile);
    startHealthPolling();
    return;
  }
  if (
    previousPidEntry &&
    pidIsAliveAs(previousPidEntry.pid, GATEWAY_IMAGE_PREFIXES)
  ) {
    try {
      writeFileSync(
        previousPidEntry.path,
        String(previousPidEntry.pid),
        "utf-8",
      );
    } catch {
      // best-effort; health polling will still recover API readiness.
    }
    gatewayProcesses.delete(key);
    if (previousStartedByApp) {
      appStartedProfiles.add(key);
    } else {
      appStartedProfiles.delete(key);
    }
    invalidateApiCacheFor(profile);
    startHealthPolling();
    return;
  }
  markGatewayRestartFailed(profile);
}

async function restartGatewayLocallyOnce(
  profile?: string,
  healthTimeoutMs = 30000,
  healthPollMs = 250,
  stopTimeoutMs = 5000,
): Promise<boolean> {
  try {
    if (isRemoteMode()) return false;
    ensureInitialized();
    if (!canSpawnGateway()) return false;

    const key = profileKey(profile);
    const previousProcess = gatewayProcesses.get(key) ?? null;
    const previousStartedByApp = appStartedProfiles.has(key);
    const previousPidEntry = readPidFileEntry(profile);
    if (!stopGateway(profile, true)) return false;
    const stopped = await waitForApiServerStopped(
      profile,
      stopTimeoutMs,
      healthPollMs,
    );
    if (!stopped) {
      console.error(
        `[gateway:${key}] Native restart failed: gateway did not stop before restart`,
      );
      restoreGatewayAfterRestartFailure(
        profile,
        previousProcess,
        previousStartedByApp,
        previousPidEntry,
      );
      return false;
    }

    const startResult = startGatewayDetailed(profile);
    if (!startResult.success && !startResult.alreadyRunning) {
      setApiCacheFor(profile, false);
      markGatewayRestartFailed(profile);
      return false;
    }

    const ready = await waitForApiServerReady(
      healthTimeoutMs,
      profile,
      healthPollMs,
    );
    setApiCacheFor(profile, ready);
    if (!ready) {
      markGatewayRestartFailed(profile);
    }
    return ready;
  } catch (err) {
    console.error("[gateway] Native restart failed:", (err as Error).message);
    markGatewayRestartFailed(profile);
    return false;
  }
}

export function restartGateway(
  profile?: string,
  healthTimeoutMs = 30000,
  healthPollMs = 250,
  stopTimeoutMs = 5000,
): Promise<boolean> {
  // Same defensive gate as startGateway — the local gateway has no role
  // in remote/SSH mode. Cheap to check; catches IPC paths that don't
  // wrap their restart calls in an isRemoteMode() check.
  if (isRemoteMode()) return Promise.resolve(false);
  if (isExternallyManagedMultiplexGateway(profile))
    return Promise.resolve(false);

  const key = gatewayRestartProfileKey(profile);
  const existing = gatewayRestartByProfile.get(key);
  if (existing) {
    return existing;
  }

  const queued = gatewayRestartQueueTail.then(
    () =>
      restartGatewayLocallyOnce(
        profile,
        healthTimeoutMs,
        healthPollMs,
        stopTimeoutMs,
      ),
    () =>
      restartGatewayLocallyOnce(
        profile,
        healthTimeoutMs,
        healthPollMs,
        stopTimeoutMs,
      ),
  );

  const promise = queued.finally(() => {
    if (gatewayRestartByProfile.get(key) === promise) {
      gatewayRestartByProfile.delete(key);
    }
  });

  gatewayRestartByProfile.set(key, promise);
  gatewayRestartQueueTail = promise.catch(() => undefined);
  return promise;
}

export async function startGatewayWithRecovery(
  profile?: string,
  healthTimeoutMs = 8000,
  healthPollMs = 250,
  restartCommandTimeoutMs = 15000,
  restartHealthTimeoutMs = 30000,
  restartStopTimeoutMs = 5000,
): Promise<boolean> {
  // Fourth argument kept for call-site compatibility with the earlier CLI
  // restart implementation.
  void restartCommandTimeoutMs;

  if (isRemoteMode()) return false;

  if (isGatewayRunning(profile)) {
    return (
      (await isGatewayHealthy(profile)) ||
      restartGateway(
        profile,
        restartHealthTimeoutMs,
        healthPollMs,
        restartStopTimeoutMs,
      )
    );
  }

  const startResult = startGatewayDetailed(profile);
  if (!startResult.success && !startResult.alreadyRunning) return false;

  const ready = await waitForApiServerReady(
    healthTimeoutMs,
    profile,
    healthPollMs,
  );
  if (ready) {
    setApiCacheFor(profile, true);
    return true;
  }

  return restartGateway(
    profile,
    restartHealthTimeoutMs,
    healthPollMs,
    restartStopTimeoutMs,
  );
}

export function restartGatewayViaCli(
  profile?: string,
  healthTimeoutMs = 30000,
  healthPollMs = 250,
): Promise<boolean> {
  if (isRemoteMode()) return Promise.resolve(false);
  const key = gatewayRestartProfileKey(profile);

  const existing = gatewayRestartByProfile.get(key);
  if (existing) {
    return existing;
  }

  const queued = gatewayRestartQueueTail.then(
    () => restartGatewayViaCliOnce(profile, healthTimeoutMs, healthPollMs),
    () => restartGatewayViaCliOnce(profile, healthTimeoutMs, healthPollMs),
  );

  const promise = queued.finally(() => {
    if (gatewayRestartByProfile.get(key) === promise) {
      gatewayRestartByProfile.delete(key);
    }
  });

  gatewayRestartByProfile.set(key, promise);
  gatewayRestartQueueTail = promise.catch(() => undefined);
  return promise;
}

async function restartGatewayViaCliOnce(
  profile?: string,
  healthTimeoutMs = 30000,
  healthPollMs = 250,
): Promise<boolean> {
  try {
    if (isRemoteMode()) return false;
    ensureInitialized();
    if (!canSpawnGateway()) return false;

    const key = profileKey(profile);
    const previousProcess = gatewayProcesses.get(key) ?? null;
    const previousStartedByApp = appStartedProfiles.has(key);
    const previousPidEntry = readPidFileEntry(profile);
    const logPath = gatewayLogPath(profile);
    const wasHealthyBeforeRestart = await isApiServerReady(profile);
    appendFileSync(
      logPath,
      `\n[gateway:${key}] Desktop requested hermes gateway restart at ${new Date().toISOString()}\n`,
    );

    return await new Promise<boolean>((resolve) => {
      let proc: ChildProcess | null = null;
      let stderrFd = -1;
      try {
        stderrFd = openSync(logPath, "a");
        proc = spawn(
          HERMES_PYTHON,
          hermesCliArgs(gatewayCliCommandArgs(profile, ["gateway", "restart"])),
          {
            cwd: HERMES_REPO,
            env: buildGatewayEnv(profile),
            stdio: ["ignore", "ignore", stderrFd >= 0 ? stderrFd : "ignore"],
            detached: true,
            ...HIDDEN_SUBPROCESS_OPTIONS,
          },
        );
        proc.unref();
      } catch (err) {
        console.error(
          `[gateway:${key}] Failed to launch restart command:`,
          (err as Error).message,
        );
        if (stderrFd >= 0) {
          try {
            closeSync(stderrFd);
          } catch {
            // ignore
          }
        }
        restoreGatewayAfterRestartFailure(
          profile,
          previousProcess,
          previousStartedByApp,
          previousPidEntry,
        );
        resolve(false);
        return;
      }

      if (stderrFd >= 0) {
        try {
          closeSync(stderrFd);
        } catch {
          // best-effort
        }
      }

      let settled = false;
      let exitedSuccessfully = false;

      const finish = (ok: boolean): void => {
        if (settled) return;
        settled = true;
        if (ok && proc && isChildProcessAlive(proc)) {
          gatewayProcesses.set(key, proc);
          appStartedProfiles.add(key);
        } else if (!ok) {
          restoreGatewayAfterRestartFailure(
            profile,
            previousProcess,
            previousStartedByApp,
            previousPidEntry,
          );
        }
        setApiCacheFor(profile, ok);
        resolve(ok);
      };

      proc.on("error", (err) => {
        console.error(
          `[gateway:${key}] Failed to restart gateway:`,
          err.message,
        );
        finish(false);
      });

      proc.on("close", (code, signal) => {
        if (settled) return;
        if (code !== 0) {
          console.error(
            `[gateway:${key}] Restart exited with code ${code}${signal ? ` (signal: ${signal})` : ""}. ` +
              `Check ${logPath} for details.`,
          );
          finish(false);
          return;
        }
        exitedSuccessfully = true;
      });

      void (async () => {
        const deadline = Date.now() + healthTimeoutMs;
        let sawUnhealthy = !wasHealthyBeforeRestart;

        while (!settled && Date.now() < deadline) {
          const ready = await isApiServerReady(profile);
          if (!ready) sawUnhealthy = true;
          if (ready && (sawUnhealthy || exitedSuccessfully)) {
            finish(true);
            return;
          }
          await delay(healthPollMs);
        }

        if (!settled) {
          console.error(
            `[gateway:${key}] Restart command did not make /health ready within ${healthTimeoutMs}ms. ` +
              `Check ${logPath} for details.`,
          );
          try {
            proc?.kill("SIGTERM");
          } catch {
            // already gone
          }
          finish(false);
        }
      })().catch((err) => {
        console.error(
          `[gateway:${key}] Failed while waiting for restart health:`,
          (err as Error).message,
        );
        try {
          proc?.kill("SIGTERM");
        } catch {
          // already gone
        }
        finish(false);
      });
    });
  } catch (err) {
    console.error(
      "[gateway] Restart failed before the command could complete:",
      (err as Error).message,
    );
    return false;
  }
}

/**
 * Hook for the profile-switch handler: drop the cached ready flag so the next
 * health check probes the newly active profile's port instead of trusting a
 * value sampled against the previous profile's gateway.
 */
export function notifyProfileSwitched(): void {
  apiServerAvailable = null;
  warmTuiGatewayClient();
}
