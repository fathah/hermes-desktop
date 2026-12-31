import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";
import { randomBytes } from "crypto";
import { dirname, join } from "path";
import { load as loadYaml } from "js-yaml";
import type { SpeechConfigSetting } from "../shared/minimax-speech";
import { HERMES_HOME, expectedEnvKeyForModel } from "./installer";
import {
  escapeRegex,
  getActiveProfileNameSync,
  profileHome,
  profilePaths,
  safeWriteFile,
} from "./utils";
import { getYamlPath } from "./yaml-path";
import { splitSingleYamlDocument } from "./yaml-document";
// NOTE: ./secrets imports back into this module (getConfigValue / readEnv), so
// this is a static import that closes a cycle (config -> secrets ->
// commandProvider -> config). It is safe ONLY because BOTH sides defer all work
// to call time: config.ts calls the three fns below inside function bodies, and
// secrets/index.ts constructs its providers LAZILY (no `new` at module-init).
// If you make secrets/index.ts construct a provider at module scope again, this
// static import will throw "X is not a constructor" on load-order-dependent
// paths. Keep provider construction lazy there, or make this import lazy here.
import {
  getSecretsProvider,
  providerListSafe,
  invalidateProviderListCache,
} from "./secrets";
import { canonicalProviderBaseUrl } from "./provider-registry";
import {
  customProviderEnvKey,
  expectedEnvKeyForUrl,
  OPENAI_COMPAT_PROVIDERS,
} from "../shared/url-key-map";
import { readModelsRaw } from "./models";
import { normalizeModelEndpointUrl } from "../shared/model-endpoint";

// ── Connection Config (local / remote / ssh) ─────────────

export interface SshConnectionConfig {
  host: string;
  port: number;
  username: string;
  keyPath: string;
  remotePort: number;
  localPort: number;
  // Docker container on the SSH host that runs Hermes (issue #432). Used by
  // the Settings/Welcome target inspection UI; the runtime itself routes
  // through the provisioned remote launcher hook, not this name.
  dockerContainerName?: string;
}

export type RemoteChatTransport = "auto" | "dashboard" | "legacy";
export type RemoteAuthMode = "auto" | "token" | "oauth";

export interface ConnectionConfig {
  mode: "local" | "remote" | "ssh";
  remoteUrl: string;
  apiKey: string;
  remoteAuthMode: RemoteAuthMode;
  remoteChatTransport: RemoteChatTransport;
  sshChatTransport: RemoteChatTransport;
  ssh: SshConnectionConfig;
}

export const CONNECTION_REGISTRY_VERSION = 1 as const;

export interface ConnectionRecord {
  connectionId: string;
  name: string;
  config: ConnectionConfig;
}

export interface ConnectionRegistry {
  version: typeof CONNECTION_REGISTRY_VERSION;
  activeConnectionId: string;
  connections: ConnectionRecord[];
}

export interface PublicConnectionConfig {
  connectionId: string;
  name: string;
  mode: "local" | "remote" | "ssh";
  remoteUrl: string;
  remoteAuthMode: RemoteAuthMode;
  remoteChatTransport: RemoteChatTransport;
  sshChatTransport: RemoteChatTransport;
  hasApiKey: boolean;
  // Length of the stored API key, exposed so the renderer can show a
  // mask that matches the real value's width. The secret itself never
  // leaves the main process. 0 when no key is set.
  apiKeyLength: number;
  ssh: SshConnectionConfig;
}

export interface PublicConnectionRegistry {
  version: typeof CONNECTION_REGISTRY_VERSION;
  activeConnectionId: string;
  connections: PublicConnectionConfig[];
}

// Lazy getter — avoids circular dependency with installer.ts
// (HERMES_HOME may not be assigned yet when this module first loads)
function desktopConfigFile(): string {
  return join(HERMES_HOME, "desktop.json");
}

export function normalizeRemoteChatTransport(
  value: unknown,
): RemoteChatTransport {
  return value === "dashboard" || value === "legacy" ? value : "auto";
}

export function normalizeRemoteAuthMode(value: unknown): RemoteAuthMode {
  return value === "token" || value === "oauth" ? value : "auto";
}

export function readDesktopConfig(): Record<string, unknown> {
  try {
    const f = desktopConfigFile();
    if (!existsSync(f)) return {};
    return JSON.parse(readFileSync(f, "utf-8").replace(/^\uFEFF/, ""));
  } catch {
    return {};
  }
}

function readConnectionDesktopConfig(): Record<string, unknown> {
  const file = desktopConfigFile();
  if (!existsSync(file)) return {};
  try {
    const parsed: unknown = JSON.parse(
      readFileSync(file, "utf-8").replace(/^\uFEFF/, ""),
    );
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("invalid root");
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new Error(
      "Hermes Desktop could not read desktop.json; the existing file was left unchanged.",
    );
  }
}

export function writeDesktopConfig(data: Record<string, unknown>): void {
  // Refuse to replace an unreadable existing document. Callers often perform
  // read-modify-write updates, and the tolerant read API returns {} on parse
  // failure for legacy display paths.
  readConnectionDesktopConfig();
  safeWriteFile(desktopConfigFile(), JSON.stringify(data, null, 2));
}

function normalizeConnectionConfig(
  value: Partial<ConnectionConfig>,
): ConnectionConfig {
  const ssh: Partial<SshConnectionConfig> = value.ssh ?? {};
  return {
    mode:
      value.mode === "remote" || value.mode === "ssh" ? value.mode : "local",
    remoteUrl: typeof value.remoteUrl === "string" ? value.remoteUrl : "",
    apiKey: typeof value.apiKey === "string" ? value.apiKey : "",
    remoteAuthMode: normalizeRemoteAuthMode(value.remoteAuthMode),
    remoteChatTransport: normalizeRemoteChatTransport(
      value.remoteChatTransport,
    ),
    sshChatTransport: normalizeRemoteChatTransport(value.sshChatTransport),
    ssh: {
      host: typeof ssh.host === "string" ? ssh.host : "",
      port: typeof ssh.port === "number" ? ssh.port : 22,
      username: typeof ssh.username === "string" ? ssh.username : "",
      keyPath: typeof ssh.keyPath === "string" ? ssh.keyPath : "",
      remotePort: typeof ssh.remotePort === "number" ? ssh.remotePort : 8642,
      localPort: typeof ssh.localPort === "number" ? ssh.localPort : 18642,
      dockerContainerName:
        typeof ssh.dockerContainerName === "string"
          ? ssh.dockerContainerName
          : "",
    },
  };
}

function legacyConnectionConfig(
  data: Record<string, unknown>,
): ConnectionConfig {
  return normalizeConnectionConfig({
    mode: data.connectionMode as ConnectionConfig["mode"],
    remoteUrl: data.remoteUrl as string,
    apiKey: data.remoteApiKey as string,
    remoteAuthMode: data.remoteAuthMode as RemoteAuthMode,
    remoteChatTransport: data.remoteChatTransport as RemoteChatTransport,
    sshChatTransport: data.sshChatTransport as RemoteChatTransport,
    ssh: data.sshConfig as SshConnectionConfig,
  });
}

function migratedConnectionName(config: ConnectionConfig): string {
  if (config.mode === "remote") return "Remote";
  if (config.mode === "ssh") return "SSH";
  return "Local";
}

function parseConnectionRegistry(value: unknown): ConnectionRegistry | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<ConnectionRegistry>;
  if (
    candidate.version !== CONNECTION_REGISTRY_VERSION ||
    !Array.isArray(candidate.connections) ||
    candidate.connections.length === 0
  ) {
    return null;
  }

  const connectionIds = new Set<string>();
  const connections = candidate.connections.flatMap((record) => {
    if (
      !record ||
      typeof record.connectionId !== "string" ||
      !/^connection-[0-9a-f]{24}$/.test(record.connectionId) ||
      connectionIds.has(record.connectionId) ||
      typeof record.name !== "string" ||
      !record.name ||
      !record.config ||
      typeof record.config !== "object" ||
      Array.isArray(record.config)
    ) {
      return [];
    }
    connectionIds.add(record.connectionId);
    return [
      {
        connectionId: record.connectionId,
        name: record.name,
        config: normalizeConnectionConfig(record.config ?? {}),
      },
    ];
  });
  if (connections.length !== candidate.connections.length) return null;

  if (
    typeof candidate.activeConnectionId !== "string" ||
    !connections.some(
      ({ connectionId }) => connectionId === candidate.activeConnectionId,
    )
  ) {
    return null;
  }
  return {
    version: CONNECTION_REGISTRY_VERSION,
    activeConnectionId: candidate.activeConnectionId,
    connections,
  };
}

function deleteLegacyConnectionFields(data: Record<string, unknown>): void {
  delete data.connectionMode;
  delete data.remoteUrl;
  delete data.remoteApiKey;
  delete data.remoteAuthMode;
  delete data.remoteChatTransport;
  delete data.sshChatTransport;
  delete data.sshConfig;
}

function connectionRegistryFromDesktopConfig(data: Record<string, unknown>): {
  registry: ConnectionRegistry;
  migrated: boolean;
} {
  const existing = parseConnectionRegistry(data.connectionRegistry);
  if (existing) return { registry: existing, migrated: false };
  if ("connectionRegistry" in data) {
    throw new Error(
      "Hermes Desktop found an unsupported or invalid connection registry; the existing file was left unchanged.",
    );
  }

  const config = legacyConnectionConfig(data);
  const connectionId = `connection-${randomBytes(12).toString("hex")}`;
  return {
    registry: {
      version: CONNECTION_REGISTRY_VERSION,
      activeConnectionId: connectionId,
      connections: [
        { connectionId, name: migratedConnectionName(config), config },
      ],
    },
    migrated: true,
  };
}

function saveConnectionRegistry(
  data: Record<string, unknown>,
  registry: ConnectionRegistry,
): void {
  data.connectionRegistry = registry;
  deleteLegacyConnectionFields(data);
  writeDesktopConfig(data);
}

// @lat: [[connections#Versioned registry]]
export function getConnectionRegistry(): ConnectionRegistry {
  const data = readConnectionDesktopConfig();
  const { registry, migrated } = connectionRegistryFromDesktopConfig(data);
  if (migrated) {
    saveConnectionRegistry(data, registry);
  }
  return registry;
}

function getConnection(connectionId?: unknown): ConnectionRecord {
  const registry = getConnectionRegistry();
  if (
    connectionId !== undefined &&
    (typeof connectionId !== "string" || !connectionId)
  ) {
    throw new Error("Connection not found.");
  }
  const targetConnectionId = connectionId ?? registry.activeConnectionId;
  const connection = registry.connections.find(
    (candidate) => candidate.connectionId === targetConnectionId,
  );
  if (!connection) {
    throw new Error(`Unknown connection: ${targetConnectionId}`);
  }
  return connection;
}

export function getActiveConnection(): ConnectionRecord {
  return getConnection();
}

export function getConnectionConfig(connectionId?: unknown): ConnectionConfig {
  return getConnection(connectionId).config;
}

function publicConnectionConfig(
  connection: ConnectionRecord,
): PublicConnectionConfig {
  const config = connection.config;
  return {
    connectionId: connection.connectionId,
    name: connection.name,
    mode: config.mode,
    remoteUrl: config.remoteUrl,
    remoteAuthMode: config.remoteAuthMode,
    remoteChatTransport: config.remoteChatTransport,
    sshChatTransport: config.sshChatTransport,
    hasApiKey: config.apiKey.length > 0,
    apiKeyLength: config.apiKey.length,
    ssh: config.ssh,
  };
}

export function getPublicConnectionConfig(
  connectionId?: unknown,
): PublicConnectionConfig {
  return publicConnectionConfig(getConnection(connectionId));
}

export function getPublicConnectionRegistry(): PublicConnectionRegistry {
  const registry = getConnectionRegistry();
  return {
    version: registry.version,
    activeConnectionId: registry.activeConnectionId,
    connections: registry.connections.map(publicConnectionConfig),
  };
}

export function createConnection(): ConnectionRecord {
  const data = readConnectionDesktopConfig();
  const { registry } = connectionRegistryFromDesktopConfig(data);
  const connection: ConnectionRecord = {
    connectionId: `connection-${randomBytes(12).toString("hex")}`,
    name: `New connection ${registry.connections.length + 1}`,
    config: normalizeConnectionConfig({}),
  };
  registry.connections.push(connection);
  registry.activeConnectionId = connection.connectionId;
  saveConnectionRegistry(data, registry);
  return connection;
}

export function renameConnection(connectionId: unknown, name: unknown): void {
  const nextName = typeof name === "string" ? name.trim() : "";
  if (!nextName || nextName.length > 80) {
    throw new Error("Connection names must be between 1 and 80 characters.");
  }
  if (typeof connectionId !== "string") {
    throw new Error("Connection not found.");
  }
  const data = readConnectionDesktopConfig();
  const { registry } = connectionRegistryFromDesktopConfig(data);
  const connection = registry.connections.find(
    (candidate) => candidate.connectionId === connectionId,
  );
  if (!connection) throw new Error("Connection not found.");
  connection.name = nextName;
  saveConnectionRegistry(data, registry);
}

export function selectConnection(connectionId: unknown): void {
  if (typeof connectionId !== "string") {
    throw new Error("Connection not found.");
  }
  const data = readConnectionDesktopConfig();
  const { registry } = connectionRegistryFromDesktopConfig(data);
  if (
    !registry.connections.some(
      (connection) => connection.connectionId === connectionId,
    )
  ) {
    throw new Error("Connection not found.");
  }
  registry.activeConnectionId = connectionId;
  saveConnectionRegistry(data, registry);
}

export function removeConnection(connectionId: unknown): void {
  if (typeof connectionId !== "string") {
    throw new Error("Connection not found.");
  }
  const data = readConnectionDesktopConfig();
  const { registry } = connectionRegistryFromDesktopConfig(data);
  if (registry.connections.length === 1) {
    throw new Error("The last connection cannot be removed.");
  }
  const index = registry.connections.findIndex(
    (connection) => connection.connectionId === connectionId,
  );
  if (index === -1) throw new Error("Connection not found.");
  registry.connections.splice(index, 1);
  if (registry.activeConnectionId === connectionId) {
    registry.activeConnectionId = registry.connections[0].connectionId;
  }
  saveConnectionRegistry(data, registry);
}

export function setConnectionConfig(config: ConnectionConfig): void {
  const data = readConnectionDesktopConfig();
  const { registry } = connectionRegistryFromDesktopConfig(data);
  const activeIndex = registry.connections.findIndex(
    ({ connectionId }) => connectionId === registry.activeConnectionId,
  );
  const active = registry.connections[activeIndex];
  const previousDefaultName = migratedConnectionName(active.config);
  const nextConfig = normalizeConnectionConfig({
    ...config,
    remoteUrl:
      config.mode === "remote" || config.remoteUrl.trim()
        ? config.remoteUrl
        : active.config.remoteUrl,
    apiKey:
      config.mode === "remote" || config.apiKey.trim()
        ? config.apiKey
        : active.config.apiKey,
    ssh: config.mode === "ssh" ? config.ssh : active.config.ssh,
  });
  active.config = nextConfig;
  if (active.name === previousDefaultName) {
    active.name = migratedConnectionName(nextConfig);
  }
  registry.connections[activeIndex] = active;
  saveConnectionRegistry(data, registry);
}

export function resolveConnectionApiKeyUpdate(
  existing: ConnectionConfig,
  _mode: "local" | "remote" | "ssh",
  remoteUrl: string,
  apiKey?: string,
): string {
  if (apiKey !== undefined) return apiKey;
  if (remoteUrl.trim() && existing.remoteUrl === remoteUrl) {
    return existing.apiKey;
  }
  return "";
}

// ── In-memory cache with TTL ─────────────────────────────
const CACHE_TTL = 5000; // 5 seconds
const _cache = new Map<string, { data: unknown; ts: number }>();
const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function getCached<T>(key: string): T | undefined {
  const entry = _cache.get(key);
  if (!entry) return undefined;
  if (Date.now() - entry.ts > CACHE_TTL) {
    _cache.delete(key);
    return undefined;
  }
  return entry.data as T;
}

function setCache(key: string, data: unknown): void {
  _cache.set(key, { data, ts: Date.now() });
}

function invalidateCache(prefix: string): void {
  for (const key of _cache.keys()) {
    if (key.startsWith(prefix)) _cache.delete(key);
  }
}

/**
 * Drop all secrets-related cache entries (the parsed `env:*` views and the
 * resolved `apiServerKey:*` values, every profile). Call after a vault
 * rotation / secrets-add / secrets-inject so the next `getSecret` /
 * `getApiServerKey` lookup re-resolves through the live provider instead of
 * serving a value cached up to 5s ago (which can 401 against a rotated key).
 * Does NOT spawn the provider — it only clears cached values.
 */
export function invalidateSecretsCache(): void {
  invalidateCache("env:");
  invalidateCache("apiServerKey:");
  // Also drop the secrets-layer list() cache so a vault rotation is visible
  // on the next provider read (S1: that cache is the helper-spawn rate floor,
  // explicit invalidation is the one sanctioned way to bust it early).
  invalidateProviderListCache();
}

export function readEnv(profile?: string): Record<string, string> {
  const cacheKey = `env:${profile || "default"}`;
  const cached = getCached<Record<string, string>>(cacheKey);
  if (cached) return cached;

  const { envFile } = profilePaths(profile);
  if (!existsSync(envFile)) return {};

  const content = readFileSync(envFile, "utf-8");
  const result: Record<string, string> = {};

  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith("#") || !trimmed.includes("=")) continue;

    const eqIndex = trimmed.indexOf("=");
    const key = trimmed.substring(0, eqIndex).trim();
    let value = trimmed.substring(eqIndex + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    result[key] = value;
  }

  setCache(cacheKey, result);
  return result;
}

export function setEnvValue(
  key: string,
  value: string,
  profile?: string,
): void {
  validateEnvEntry(key, value);

  const { envFile } = profilePaths(profile);
  invalidateCache(`env:${profile || "default"}`);
  if (key === "API_SERVER_KEY") invalidateCache("apiServerKey:");

  if (!existsSync(envFile)) {
    safeWriteFile(envFile, `${key}=${value}\n`);
    return;
  }

  const content = readFileSync(envFile, "utf-8");
  const lines = content.split("\n");
  let found = false;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.match(new RegExp(`^#?\\s*${escapeRegex(key)}\\s*=`))) {
      lines[i] = `${key}=${value}`;
      found = true;
      break;
    }
  }

  if (!found) {
    lines.push(`${key}=${value}`);
  }

  safeWriteFile(envFile, lines.join("\n"));
}

export function validateEnvEntry(key: string, value: string): void {
  if (!ENV_KEY_RE.test(key)) {
    throw new Error(
      "Invalid environment variable name. Use letters, numbers, and underscores, and do not start with a number.",
    );
  }

  if (/[\0\r\n]/.test(value)) {
    throw new Error("Environment variable values must be single-line strings.");
  }
}

function stripYamlQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

function quoteYamlScalar(value: string): string {
  return JSON.stringify(value);
}

function appendDirectNestedYamlValue(
  content: string,
  segments: string[],
  value: string,
): string | null {
  if (segments.length !== 2) return null;
  const [parent, child] = segments;
  if (!parent || !child) return null;

  // The source layout decides where to splice, but only YAML semantics can
  // distinguish direct keys from grandchildren or text in multiline scalars.
  const document: unknown = loadYaml(content);
  if (
    document != null &&
    (typeof document !== "object" || Array.isArray(document))
  )
    throw new Error("Cannot edit config.yaml: use a block mapping.");
  const hasParent =
    document != null && Object.prototype.hasOwnProperty.call(document, parent);
  const parentValue = hasParent
    ? (document as Record<string, unknown>)[parent]
    : undefined;
  if (
    parentValue != null &&
    (typeof parentValue !== "object" || Array.isArray(parentValue))
  )
    throw new Error(
      `Cannot edit ${parent}: use a block mapping in config.yaml.`,
    );
  if (
    parentValue != null &&
    Object.prototype.hasOwnProperty.call(parentValue, child)
  )
    throw new Error(
      `Cannot edit quoted ${child}: use a plain key in config.yaml.`,
    );

  const newline = content.includes("\r\n") ? "\r\n" : "\n";
  const quotedValue = quoteYamlScalar(value);
  // Expand an empty flow map before locating the insertion point.
  const emptyParent = new RegExp(
    `^${escapeRegex(parent)}:[ \\t]*\\{[ \\t]*\\}([ \\t]*(?:#[^\\r\\n]*)?)(\\r?\\n|$)`,
    "m",
  );
  content = content.replace(
    emptyParent,
    (_match, suffix: string, ending: string) =>
      `${parent}:${suffix.startsWith("#") ? " " : ""}${suffix}${ending}`,
  );

  const parentRe = new RegExp(
    `^${escapeRegex(parent)}:[ \\t]*(#.*)?(?:\\r?\\n|$)`,
    "m",
  );
  const parentMatch = parentRe.exec(content);

  if (!parentMatch || parentMatch.index === undefined) {
    if (hasParent)
      throw new Error(
        `Cannot edit ${parent}: use a block mapping in config.yaml.`,
      );
    const bounds = splitSingleYamlDocument(content);
    if (!bounds)
      throw new Error("Cannot edit config.yaml: use one block document.");
    const before = bounds.prefix + bounds.body;
    const sep = before === "" || before.endsWith("\n") ? "" : newline;
    return `${before}${sep}${parent}:${newline}  ${child}: ${quotedValue}${newline}${bounds.suffix}`;
  }

  const blockStart = parentMatch.index + parentMatch[0].length;
  let blockEnd = blockStart;
  let cursor = blockStart;
  let childIndent: number | null = null;

  while (cursor < content.length) {
    const lineEnd = content.indexOf("\n", cursor);
    const lineEndExclusive = lineEnd === -1 ? content.length : lineEnd;
    const next = lineEnd === -1 ? content.length : lineEnd + 1;
    const line = content.slice(cursor, lineEndExclusive);
    const trimmed = line.trimStart();
    const indented = /^[ \t]/.test(line);

    if (trimmed && !trimmed.startsWith("#")) {
      if (!indented) break;
      if (childIndent === null) {
        if (
          !/^(?:[a-zA-Z_][a-zA-Z0-9_-]*|"(?:\\.|[^"\\])*"|'(?:''|[^'])*')[ \t]*:/.test(
            trimmed,
          )
        )
          throw new Error(
            `Cannot edit ${parent}: use a block mapping in config.yaml.`,
          );
        childIndent = line.length - trimmed.length;
      }
      blockEnd = next;
    } else if (cursor === blockEnd && (indented || !trimmed)) {
      // Keep unattached top-level comments with the next key unless an
      // indented sibling shows that the mapping continues past them.
      blockEnd = next;
    }
    cursor = next;
  }

  const separator =
    blockEnd > 0 && !content.slice(0, blockEnd).endsWith("\n") ? newline : "";
  const insertion = `${separator}${" ".repeat(childIndent ?? 2)}${child}: ${quotedValue}${newline}`;
  return `${content.slice(0, blockEnd)}${insertion}${content.slice(blockEnd)}`;
}

/**
 * Locate a dotted YAML path in `content` (e.g. "agent.service_tier" finds
 * the `service_tier` field nested under top-level `agent:`). Returns the
 * value plus the substring offsets a writer can splice over, or null
 * when any segment of the path is missing.
 *
 * Why this exists: the renderer passes dotted paths like
 * `agent.service_tier`, `memory.provider`, `network.force_ipv4` through
 * `getConfig`/`setConfig`. The old implementation used the key string as
 * a literal regex fragment, so it looked for a flat line spelled exactly
 * `agent.service_tier:` — which never exists in real YAML and silently
 * returned null. Flat keys also leaked across blocks (a `service_tier`
 * under `telegram:` could shadow `agent.service_tier`). See issue #247.
 *
 * Each segment must appear at strictly-greater indent than its parent's
 * line. Segments without dots are treated as 1-segment paths and pinned
 * to the top level (column-0 keys only) — so a flat `provider` no longer
 * matches `model.provider` or `auxiliary.vision.provider` by accident.
 *
 * Returns the first match in document order at each level; later
 * duplicates at the same level are ignored, matching YAML semantics for
 * mappings.
 */
interface YamlPathHit {
  value: string;
  /** Absolute offset where the writer should splice the new value. */
  valueStart: number;
  /** Absolute offset just past the substring the writer should replace.
   *  Excludes any trailing comment so we don't clobber `# notes`. */
  valueEnd: number;
}

function findYamlPath(content: string, dottedPath: string): YamlPathHit | null {
  const segments = dottedPath.split(".").filter(Boolean);
  if (segments.length === 0) return null;

  let cursor = 0;
  let parentIndent = -1;

  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    const isLast = i === segments.length - 1;
    const found = findSegmentInBlock(content, cursor, parentIndent, segment);
    if (!found) return null;

    if (isLast) {
      return {
        value: stripYamlQuotes(found.rawValue),
        valueStart: found.valueStart,
        valueEnd: found.valueEnd,
      };
    }

    // Descend: subsequent search continues after the segment's header
    // line, bounded by indent > parentIndent.
    cursor = found.afterLine;
    parentIndent = found.indent;
  }

  return null;
}

interface SegmentMatch {
  /** Indent length of the matched line. */
  indent: number;
  /** Raw value substring (between the colon's gap and any trailing comment). */
  rawValue: string;
  valueStart: number;
  valueEnd: number;
  /** Absolute offset of the byte just past the matched line's newline. */
  afterLine: number;
}

/** End of an inline value, excluding only a real YAML comment and padding. */
function inlineYamlValueLength(value: string): number {
  let cursor = 0;
  const quote = value[0];
  if (quote === '"' || quote === "'") {
    cursor = 1;
    while (cursor < value.length) {
      if (quote === '"' && value[cursor] === "\\") {
        cursor += 2;
        continue;
      }
      if (value[cursor] === quote) {
        if (quote === "'" && value[cursor + 1] === "'") {
          cursor += 2;
          continue;
        }
        ++cursor;
        break;
      }
      ++cursor;
    }
  }
  for (; cursor < value.length; ++cursor) {
    if (value[cursor] === "#" && (cursor === 0 || /\s/.test(value[cursor - 1])))
      return value.slice(0, cursor).trimEnd().length;
  }
  return value.trimEnd().length;
}

function findSegmentInBlock(
  content: string,
  startAt: number,
  parentIndent: number,
  segment: string,
  stripCarriageReturn = false,
): SegmentMatch | null {
  // Walk lines from startAt until we leave the parent's block (a line
  // with indent <= parentIndent). Within the block, return the first
  // line whose key matches `segment` at the *minimum* indent > parent's
  // — which is the depth of direct children.
  const escapedSegment = escapeRegex(segment);
  let directChildIndent: number | null = null;
  let cursor = startAt;

  while (cursor < content.length) {
    const lineEnd = content.indexOf("\n", cursor);
    const lineEndExclusive = lineEnd === -1 ? content.length : lineEnd;
    const rawLine = content.slice(cursor, lineEndExclusive);
    const line = stripCarriageReturn ? rawLine.replace(/\r$/, "") : rawLine;
    const trimmed = line.trim();

    if (trimmed === "" || trimmed.startsWith("#")) {
      cursor =
        lineEndExclusive === content.length
          ? content.length
          : lineEndExclusive + 1;
      continue;
    }

    const indent = line.length - line.trimStart().length;

    // Block boundary: a non-blank line at or shallower than the parent
    // closes the parent's block.
    if (indent <= parentIndent) return null;

    // First non-blank child sets the canonical "direct child" indent for
    // this block. Deeper-nested lines (grandchildren) are walked past
    // without being treated as siblings of `segment`.
    if (directChildIndent === null) directChildIndent = indent;

    if (indent === directChildIndent) {
      // `[ \t]*` (zero-or-more) so this works at column 0 too — the
      // first segment of a dotted path is a top-level key with no
      // leading whitespace. The `indent === directChildIndent` gate
      // above already enforces depth.
      const m = line.match(
        new RegExp(`^([ \\t]*)(${escapedSegment}):([ \\t]*)([^\\n]*)$`),
      );
      if (m) {
        const indentStr = m[1];
        const gapBeforeValue = m[3];
        const rawValue = m[4].slice(0, inlineYamlValueLength(m[4]));
        const keyEnd = cursor + indentStr.length + segment.length + 1; // past `:`
        const valueStart = keyEnd + gapBeforeValue.length;
        const valueEnd = valueStart + rawValue.length;
        return {
          indent: indentStr.length,
          rawValue,
          valueStart,
          valueEnd,
          afterLine:
            lineEndExclusive === content.length
              ? content.length
              : lineEndExclusive + 1,
        };
      }
    }

    cursor =
      lineEndExclusive === content.length
        ? content.length
        : lineEndExclusive + 1;
  }

  return null;
}

/**
 * Read a top-level key at column 0 (no indent). Used when a caller
 * passes a single-segment "path" — we don't want it to silently match
 * a nested occurrence with the same name.
 */
function findTopLevelKey(content: string, key: string): YamlPathHit | null {
  const re = new RegExp(`^${escapeRegex(key)}:([ \\t]*)([^\\n]*)$`, "m");
  const m = content.match(re);
  if (!m || m.index === undefined) return null;
  const rawValue = m[2].slice(0, inlineYamlValueLength(m[2]));
  const valueStart = m.index + key.length + 1 + m[1].length;
  return {
    value: stripYamlQuotes(rawValue),
    valueStart,
    valueEnd: valueStart + rawValue.length,
  };
}

export function getConfigValue(key: string, profile?: string): string | null {
  const { configFile } = profilePaths(profile);
  if (!existsSync(configFile)) return null;

  const content = readFileSync(configFile, "utf-8");
  // Use the indentation-aware reader so dotted keys like `memory.provider`,
  // `network.force_ipv4`, `agent.service_tier` resolve correctly. The old
  // regex matched only literal `dotted.key:` lines which don't exist in
  // YAML, so nested lookups silently returned null and the UI rendered
  // every memory provider as inactive, every nested toggle as default, etc.
  return getYamlPath(content, key);
}

export function setConfigValue(
  key: string,
  value: string,
  profile?: string,
): void {
  // Invalidate the apiServerKey cache when either of the two canonical
  // gateway-secret locations is written: the legacy top-level
  // `API_SERVER_KEY` *or* the hermes-agent canonical `api_server.token`
  // path. Without the second check, editing `api_server.token` via the
  // desktop would leave the cached value stale for up to the 5s TTL.
  if (
    key === "API_SERVER_KEY" ||
    key === "api_server.token" ||
    key.startsWith("api_server.")
  ) {
    invalidateCache("apiServerKey:");
  }
  const { configFile } = profilePaths(profile);
  if (!existsSync(configFile)) return;

  const original = readFileSync(configFile, "utf-8");
  const bom = original.startsWith("\uFEFF") ? "\uFEFF" : "";
  let content = original.slice(bom.length);
  const segments = key.split(".").filter(Boolean);
  if (segments.length === 0) return;

  const hit =
    segments.length === 1
      ? findTopLevelKey(content, segments[0])
      : findYamlPath(content, key);

  // Existing key → in-place replace, preserving surrounding whitespace
  // and any trailing comment.
  if (hit) {
    content =
      content.slice(0, hit.valueStart) +
      quoteYamlScalar(value) +
      (content[hit.valueEnd] === "#" ? " " : "") +
      content.slice(hit.valueEnd);
    safeWriteFile(configFile, bom + content);
    return;
  }

  // Key missing. Top-level single keys are safe to append. Direct
  // two-segment scalar paths are also safe to create/append and are used
  // by Settings fields such as `network.proxy`. Deeper paths remain a
  // no-op to avoid guessing inside complex user-edited YAML.
  if (segments.length === 1) {
    const sep = content.endsWith("\n") || content === "" ? "" : "\n";
    content = `${content}${sep}${key}: ${quoteYamlScalar(value)}\n`;
    safeWriteFile(configFile, bom + content);
    return;
  }

  const nextContent = appendDirectNestedYamlValue(content, segments, value);
  if (nextContent !== null) {
    safeWriteFile(configFile, bom + nextContent);
  }
}

// @lat: [[speech-playback#Single-document configuration boundary]]
function splitSpeechYamlDocument(
  content: string,
): ReturnType<typeof splitSingleYamlDocument> {
  return splitSingleYamlDocument(content);
}

/** Insert only the known speech leaf into plain, nested YAML mappings. */
function appendSpeechYamlValue(
  content: string,
  segments: readonly string[],
  value: string,
  newline = content.includes("\r\n") ? "\r\n" : "\n",
): string | null {
  let cursor = 0;
  let parentIndent = -1;
  for (let level = 0; level < segments.length; level++) {
    const found = findSegmentInBlock(
      content,
      cursor,
      parentIndent,
      segments[level],
      true,
    );
    if (found) {
      if (level === segments.length - 1) {
        // Replacing only the inline scalar must never strand a child mapping
        // or a plain scalar continuation below the new quoted value.
        let nextLine = found.afterLine;
        while (nextLine < content.length) {
          const end = content.indexOf("\n", nextLine);
          const next = end < 0 ? content.length : end + 1;
          const line = content.slice(nextLine, end < 0 ? next : end);
          const trimmed = line.trimStart();
          if (trimmed.trim() && !trimmed.startsWith("#")) {
            const indent = line.length - trimmed.length;
            if (indent > found.indent) return null;
            if (
              indent === found.indent &&
              !/^(?:[a-zA-Z_][a-zA-Z0-9_-]*|"(?:\\.|[^"\\])*"|'(?:''|[^'])*')[ \t]*:/.test(
                trimmed,
              )
            )
              return null;
            break;
          }
          nextLine = next;
        }
        const raw = found.rawValue.trim();
        if (
          ["|", ">", "&", "*", "[", "{"].includes(raw[0]) ||
          ((raw.startsWith('"') || raw.startsWith("'")) &&
            !raw.endsWith(raw[0]))
        )
          return null;
        // The shared line scanner may include a CRLF carriage return in the
        // scalar span. Preserve it as part of the original line ending.
        const valueEnd =
          content[found.valueEnd - 1] === "\r"
            ? found.valueEnd - 1
            : found.valueEnd;
        // For an empty scalar the shared scanner consumes the spaces before
        // its comment as the leading value gap. Keep explicit comment
        // separation when inserting a quoted speech value into that gap.
        const commentSeparator = content[valueEnd] === "#" ? " " : "";
        return (
          content.slice(0, found.valueStart) +
          quoteYamlScalar(value) +
          commentSeparator +
          content.slice(valueEnd)
        );
      }
      // Flow mappings, aliases and scalar parents need a full YAML editor.
      if (found.rawValue.trim()) return null;
      cursor = found.afterLine;
      parentIndent = found.indent;
      continue;
    }
    let blockEnd = cursor;
    let childIndent = parentIndent < 0 ? 0 : parentIndent + 2;
    let sawChild = false;
    while (blockEnd < content.length) {
      const end = content.indexOf("\n", blockEnd);
      const next = end < 0 ? content.length : end + 1;
      const line = content.slice(blockEnd, end < 0 ? next : end);
      if (line.trim() && !line.trimStart().startsWith("#")) {
        const indent = line.length - line.trimStart().length;
        if (indent <= parentIndent) break;
        if (!sawChild && !/^[ \t]*[a-zA-Z_][a-zA-Z0-9_-]*[ \t]*:/.test(line))
          return null;
        if (!sawChild && parentIndent >= 0) childIndent = indent;
        if (
          indent === childIndent &&
          new RegExp(
            `^[ \\t]*["']${escapeRegex(segments[level])}["'][ \\t]*:`,
          ).test(line)
        )
          return null;
        sawChild = true;
      }
      blockEnd = next;
    }
    const prefix =
      blockEnd > 0 && !content.slice(0, blockEnd).endsWith("\n") ? newline : "";
    const insertion = segments
      .slice(level)
      .map((segment, index, rest) => {
        const pad = " ".repeat(childIndent + index * 2);
        return `${pad}${segment}:${index === rest.length - 1 ? ` ${quoteYamlScalar(value)}` : ""}${newline}`;
      })
      .join("");
    return (
      content.slice(0, blockEnd) + prefix + insertion + content.slice(blockEnd)
    );
  }
  return null;
}

// @lat: [[speech-playback#Scoped speech settings]]
export function setMiniMaxSpeechConfigValue(
  setting: SpeechConfigSetting,
  value: string,
  profile: string,
): void {
  const { configFile } = profilePaths(profile);
  const content = existsSync(configFile)
    ? readFileSync(configFile, "utf-8")
    : "";
  const document = splitSpeechYamlDocument(content);
  if (!document)
    throw new Error(
      "Cannot update this YAML document; use a single plain mapping.",
    );
  const newline = content.includes("\r\n") ? "\r\n" : "\n";
  const next = appendSpeechYamlValue(
    document.body,
    ["tts", "minimax", setting],
    value,
    newline,
  );
  if (next === null)
    throw new Error(
      "Cannot update this YAML layout; use plain speech mappings.",
    );
  const complete = appendSpeechYamlValue(
    next,
    ["tts", "provider"],
    "minimax",
    newline,
  );
  if (complete === null)
    throw new Error(
      "Cannot update this YAML speech provider mapping; use a plain scalar.",
    );
  // Verify both serialized speech values before one atomic write. Unsupported
  // syntax must fail visibly rather than acknowledge a silent no-op.
  if (
    getYamlPath(complete, "tts.provider") !== "minimax" ||
    getYamlPath(complete, `tts.minimax.${setting}`) !== value
  ) {
    throw new Error("Could not persist the selected speech setting.");
  }
  mkdirSync(dirname(configFile), { recursive: true });
  const separator =
    document.prefix && !document.prefix.endsWith("\n") ? newline : "";
  safeWriteFile(
    configFile,
    document.prefix + separator + complete + document.suffix,
  );
}

/**
 * Locate the direct children of a top-level YAML block. Each child is
 * keyed by name and carries the substring offsets needed to read or
 * rewrite its value in-place.
 *
 * Why this exists: the model-field readers/writers used to run loose
 * regexes like `^\s*default:` against the whole file, which match any
 * `default:` at any indent — so a `personalities.default` description
 * would be picked up as the model name (issue #242), and toggling the
 * model in the UI would overwrite that personality string instead of
 * `model.default`. Scoping reads and writes to a named top-level block
 * fixes both directions.
 *
 * Direct (sibling) children only: keys nested deeper than one indent
 * under the block are ignored. The block ends at the first non-indented,
 * non-empty line — the next top-level key. Anchored block-header search
 * means a `model:` later in some other context (e.g. a YAML string
 * literal, or nested under another block) won't be mistaken for the
 * top-level `model:` we want.
 */
interface BlockChild {
  key: string;
  /** Parsed value, with surrounding single/double quotes stripped. */
  value: string;
  /** Indent string of this child's line (e.g. "  "). */
  indent: string;
  /** Absolute offset of the substring after `key: ` and any leading
   *  whitespace — where a writer should splice the new value. */
  valueStart: number;
  /** Absolute offset just past the substring the writer should replace
   *  (excludes any trailing comment so we don't clobber `# notes`). */
  valueEnd: number;
}

function readTopLevelBlock(
  content: string,
  blockName: string,
): {
  children: Map<string, BlockChild>;
  blockBodyStart: number | null;
  childIndent: string;
} {
  const startRe = new RegExp(`^${escapeRegex(blockName)}:[ \\t]*\\r?\\n`, "m");
  const start = content.match(startRe);
  if (!start || start.index === undefined) {
    return { children: new Map(), blockBodyStart: null, childIndent: "  " };
  }

  const blockBodyStart = start.index + start[0].length;
  const children = new Map<string, BlockChild>();
  let firstChildIndent: string | null = null;
  let cursor = blockBodyStart;

  while (cursor < content.length) {
    const lineEnd = content.indexOf("\n", cursor);
    const lineEndExclusive = lineEnd === -1 ? content.length : lineEnd;
    const rawLine = content.slice(cursor, lineEndExclusive);
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;

    // Stop at a non-indented, non-empty line (= next top-level key).
    if (line.trim() !== "" && !/^\s/.test(line)) break;

    const m = line.match(
      /^([ \t]+)([A-Za-z_][A-Za-z0-9_-]*):([ \t]*)([^\n#]*?)([ \t]*)(#.*)?$/,
    );
    if (m) {
      const indent = m[1];
      const key = m[2];
      const gapBeforeValue = m[3];
      const rawValue = m[4];
      const trailingWhitespace = m[5];
      void trailingWhitespace; // not used for replacement boundaries

      // First child encountered sets the canonical indent. Anything more
      // indented is a nested child (skip); anything less is malformed.
      if (firstChildIndent === null) firstChildIndent = indent;
      if (indent === firstChildIndent && !children.has(key)) {
        const keyEnd = cursor + indent.length + key.length + 1; // past `:`
        const valueStart = keyEnd + gapBeforeValue.length;
        const valueEnd = valueStart + rawValue.length;
        children.set(key, {
          key,
          value: stripYamlQuotes(rawValue),
          indent,
          valueStart,
          valueEnd,
        });
      }
    }

    cursor =
      lineEndExclusive === content.length
        ? content.length
        : lineEndExclusive + 1;
  }

  return {
    children,
    blockBodyStart,
    childIndent: firstChildIndent ?? "  ",
  };
}

export function getModelConfig(profile?: string): {
  provider: string;
  model: string;
  baseUrl: string;
} {
  const cacheKey = `mc:${profile || "default"}`;
  const cached = getCached<{
    provider: string;
    model: string;
    baseUrl: string;
  }>(cacheKey);
  if (cached) return cached;

  const { configFile } = profilePaths(profile);
  const defaults = { provider: "auto", model: "", baseUrl: "" };
  if (!existsSync(configFile)) return defaults;

  const content = readFileSync(configFile, "utf-8");
  const { children } = readTopLevelBlock(content, "model");

  const result = {
    provider: children.get("provider")?.value || defaults.provider,
    model: children.get("default")?.value || defaults.model,
    baseUrl: children.get("base_url")?.value || defaults.baseUrl,
  };

  setCache(cacheKey, result);
  return result;
}

/**
 * Read the active model's manual context-window override from config.yaml's
 * `model.context_length`, paired with the active `model.default` so callers can
 * confirm the override applies to the model they're asking about. Returns the
 * parsed positive token count, or null when unset/invalid. Drives the context
 * gauge ahead of provider `/models` detection (issue: 32k-instead-of-64k).
 */
export function getModelContextLengthOverride(
  profile?: string,
): { model: string; contextLength: number } | null {
  const { configFile } = profilePaths(profile);
  if (!existsSync(configFile)) return null;
  const content = readFileSync(configFile, "utf-8");
  const { children } = readTopLevelBlock(content, "model");
  const raw = children.get("context_length")?.value;
  if (!raw) return null;
  const n = parseInt(raw.trim(), 10);
  if (!Number.isFinite(n) || n <= 0) return null;
  return { model: children.get("default")?.value || "", contextLength: n };
}

/**
 * Mirror of the runtime key-resolution fallback for OpenAI-compatible /
 * custom endpoints (see `sendMessageViaCli` in hermes.ts): the gateway tries
 * the URL-specific key, then `CUSTOM_API_KEY`, then `OPENAI_API_KEY`. Returns
 * true when any link in that chain is populated for `profile`.
 *
 * Why it exists: the pre-send readiness check and the config-health audit
 * derive a single expected key from the base URL (e.g. a Groq URL →
 * `GROQ_API_KEY`). But a user on the "OpenAI Compatible" provider pointed at
 * Groq legitimately authenticates with `OPENAI_API_KEY` — the runtime falls
 * back to it — so demanding `GROQ_API_KEY` is a false positive (the chat
 * actually works). This lets those checks accept the same keys the gateway
 * does. Returns false for providers the runtime does NOT route through the
 * custom path, so their specific-key checks still apply.
 *
 * Named custom providers use the same endpoint identity and per-label keys
 * as the runtime, with the model name retained for older saved rows.
 */
export function customEndpointKeyResolvable(
  provider: string,
  baseUrl: string,
  profile?: string,
): boolean {
  const p = (provider || "").trim().toLowerCase();
  if (!baseUrl || !OPENAI_COMPAT_PROVIDERS.has(p)) return false;

  const env = readEnv(profile);
  const urlKey = expectedEnvKeyForUrl(baseUrl); // or CUSTOM_API_KEY
  const candidates = new Set<string>([urlKey]);
  // The runtime skips the shared fallbacks for AI API (aiapi.network).
  if (urlKey !== "AIAPI_API_KEY") {
    candidates.add("CUSTOM_API_KEY");
    candidates.add("OPENAI_API_KEY");
  }

  // Provider-owned models may store a per-label key like CUSTOM_PROVIDER_<NAME>_KEY.
  // Include those so the config-health audit does not flag a configured provider
  // whose key lives under its own env var.
  try {
    const modelRows = readModelsRaw();
    const endpoint = normalizeModelEndpointUrl(baseUrl);
    for (const row of modelRows) {
      const label = row.providerLabel || row.name;
      if (
        row.provider === "custom" &&
        label &&
        normalizeModelEndpointUrl(row.baseUrl) === endpoint
      ) {
        candidates.add(customProviderEnvKey(label));
      }
    }
  } catch {
    // models.json unreadable — the fallback chain above still applies
  }

  for (const k of candidates) {
    if ((env[k] ?? "").trim()) return true;
  }
  // A matching key configured in the vault satisfies the requirement too — don't
  // return false and trigger a cascade of "MODEL_KEY_MISSING" / "set up
  // provider" warnings for a vault-only user. NOTE: ./secrets is already
  // statically imported at the top of this file, so this lazy require does
  // NOT break a cycle (the cycle is already established and safe because
  // secrets constructs its providers lazily). It is required at call time
  // only so a test that resets modules re-binds the current ./secrets;
  // collapsing it to the top-level static import would work equally well.
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- call-time require (see note above); not a cycle-break — ./secrets is already statically imported at the top of this file.
    const secretsMod = require("./secrets") as typeof import("./secrets");
    const resolved = secretsMod.resolvedSecretMap(profile);
    for (const k of candidates) {
      if ((resolved[k] ?? "").trim()) return true;
    }
  } catch {
    // secrets module not loadable — env-only view is the best we can do
  }
  return false;
}

/**
 * Replace a direct child's value inside a top-level YAML block in-place,
 * preserving the key's surrounding whitespace and any trailing comment.
 * When the child doesn't exist, insert it as the first sibling at the
 * block's existing indent. When the block itself doesn't exist, append
 * one with the new key inside.
 */
export function upsertBlockChild(
  content: string,
  blockName: string,
  key: string,
  value: string,
  // Whether to wrap the value in double quotes. Default true (every existing
  // caller writes string scalars). Pass false for numeric/boolean scalars
  // like `model.context_length`, which must parse as a YAML number — not a
  // quoted string — for strict consumers.
  quote = true,
): string {
  const rendered = quote ? `"${value}"` : value;
  const { children, blockBodyStart, childIndent } = readTopLevelBlock(
    content,
    blockName,
  );

  const existing = children.get(key);
  if (existing) {
    return (
      content.slice(0, existing.valueStart) +
      rendered +
      content.slice(existing.valueEnd)
    );
  }

  if (blockBodyStart !== null) {
    const insertion = `${childIndent}${key}: ${rendered}\n`;
    return (
      content.slice(0, blockBodyStart) +
      insertion +
      content.slice(blockBodyStart)
    );
  }

  // No block at all → append one. Match the existing file's trailing
  // newline conventions; if the file is empty (e.g. setModelConfig is
  // bootstrapping a fresh config.yaml) skip the separator so we don't
  // leave a stray leading blank line.
  const sep = content === "" || content.endsWith("\n") ? "" : "\n";
  return `${content}${sep}${blockName}:\n  ${key}: ${rendered}\n`;
}

/**
 * Remove a direct child `key` from a top-level YAML block, if present. Returns
 * the content unchanged when the block or key is absent. Counterpart to
 * `upsertBlockChild` — used to clear an override (e.g. `model.context_length`)
 * so auto-detection resumes rather than leaving a stale value behind.
 */
export function removeBlockChild(
  content: string,
  blockName: string,
  key: string,
): string {
  const { children } = readTopLevelBlock(content, blockName);
  const existing = children.get(key);
  if (!existing) return content;
  // Derive the full `  key: value` line bounds from the value offsets the
  // reader records, then drop the whole line (including its trailing newline)
  // so the rest of the block stays intact.
  const lineStart = content.lastIndexOf("\n", existing.valueStart - 1) + 1;
  const nl = content.indexOf("\n", existing.valueEnd);
  const lineEnd = nl === -1 ? content.length : nl + 1;
  return content.slice(0, lineStart) + content.slice(lineEnd);
}

/**
 * Pick a value to write under model.api_key when the user configures a
 * provider="custom" entry pointing at a known commercial host (DeepSeek,
 * Groq, Mistral, etc.).
 *
 * Workaround for an upstream hermes-agent bug
 * (NousResearch/hermes-agent #?? — see fathah/hermes-desktop#260): the
 * gateway's ``_resolve_openrouter_runtime`` fallback chain reaches
 * ``OPENAI_API_KEY``/``OPENROUTER_API_KEY`` when a bare ``custom``
 * provider's credential pool is empty, which leaks unrelated keys to
 * non-OpenAI endpoints (manifesting as ``****ired`` / 401 from
 * api.deepseek.com).  Writing the matching env-var value to
 * ``model.api_key`` makes ``cfg_api_key`` win that chain before the
 * leak ever runs.
 *
 * Returns null when the provider/base_url combination doesn't match a
 * known commercial host or no env var is set — leaves the user's
 * config untouched for local LLMs (Ollama, vLLM, etc.).
 */
function pickAutoApiKeyForCustomProvider(
  provider: string,
  baseUrl: string,
  profile?: string,
): string | null {
  if (provider !== "custom" || !baseUrl) return null;
  const envKey = expectedEnvKeyForModel(provider, baseUrl);
  if (!envKey) return null;
  const env = readEnv(profile);
  const raw = env[envKey];
  if (!raw) return null;
  const trimmed = raw.trim().replace(/^["']|["']$/g, "");
  return trimmed || null;
}

/**
 * Locate the `model:` block in a YAML document and return the offsets that
 * bracket its body (children lines, not counting the `model:` header line).
 * Returns null when there's no `model:` block at all.
 *
 * The boundaries are needed to scope `api_key` add/update/remove operations
 * to the model block — every `auxiliary.*` subsection has its own
 * `api_key:` line, and a naive `/^api_key:/m` replace would clobber those
 * instead.
 */
function findModelBlockBody(
  content: string,
): { start: number; end: number } | null {
  const headerMatch = content.match(/^model:[^\S\r\n]*\r?\n/m);
  if (!headerMatch) return null;
  const start = headerMatch.index! + headerMatch[0].length;
  // The body runs until the next line that starts at column 0 (next
  // top-level key) or end of file.  Blank lines stay inside the block.
  const after = content.slice(start);
  const nextTopMatch = after.match(/^\S/m);
  const end = nextTopMatch ? start + nextTopMatch.index! : content.length;
  return { start, end };
}

// @lat: [[model-context#Model context window#Storage and propagation]]
export function setModelConfig(
  provider: string,
  model: string,
  baseUrl: string,
  profile?: string,
  // Optional context-window override (tokens) mirrored into
  // `model.context_length`. `undefined` leaves the key untouched (back-compat
  // for callers that don't manage it); a positive number sets it; `null` or a
  // non-positive number removes it (auto-detection / heuristic resumes).
  contextLength?: number | null,
  // Optional API-protocol override mirrored into `model.api_mode` (the agent's
  // runtime-provider resolver reads it to pick the transport for
  // custom/compatible endpoints). `undefined` leaves the key untouched
  // (back-compat); a non-empty string (e.g. `"anthropic_messages"`,
  // `"chat_completions"`) sets it; `null`/empty removes it so the agent
  // re-detects the transport from the base URL.
  apiMode?: string | null,
): void {
  invalidateCache(`mc:${profile || "default"}`);
  const { configFile } = profilePaths(profile);

  // Bootstrap an empty config.yaml when it's missing — previously this
  // function early-returned, so users on a custom HERMES_HOME where the
  // file hadn't been created (issue #228) had their model selection
  // silently dropped: the desktop appeared to save it but config.yaml
  // never got written, and the Python gateway saw an empty model and
  // returned 404s. `safeWriteFile` (used below) will create parent dirs
  // as needed; `upsertBlockChild` produces a valid minimal YAML doc
  // from an empty starting string.
  let content = existsSync(configFile) ? readFileSync(configFile, "utf-8") : "";

  content = upsertBlockChild(content, "model", "provider", provider);
  content = upsertBlockChild(content, "model", "default", model);

  // Pick the effective base_url to write.  Precedence:
  //   1. User-supplied `baseUrl` (the renderer passes this when the user
  //      typed an explicit value into the "Base URL (optional)" field).
  //   2. Otherwise, the canonical default for built-in providers
  //      (DeepSeek → api.deepseek.com, Groq → api.groq.com, etc. — see
  //      `provider-registry.ts`).
  //   3. Otherwise (custom / auto / unknown provider with no baseUrl),
  //      leave `base_url:` out of the model block entirely.
  //
  // Without (2), switching from a model with an explicit baseUrl (e.g.
  // a previous OAuth Codex selection at `chatgpt.com/backend-api/codex`)
  // to a built-in provider with no baseUrl in its library entry used to
  // leave the stale URL in `config.yaml`. Chat then routed to the wrong
  // host while still sending the new provider's key, producing a 401
  // from OpenAI carrying e.g. a DeepSeek key. See issue analysis in
  // PR description.
  const effectiveBaseUrl = baseUrl || canonicalProviderBaseUrl(provider) || "";
  if (effectiveBaseUrl) {
    content = upsertBlockChild(content, "model", "base_url", effectiveBaseUrl);
  }

  // Workaround for upstream gateway bug — see pickAutoApiKeyForCustomProvider.
  // Scope all api_key add/update/remove operations to the `model:` block —
  // `auxiliary.*` subsections each carry their own `api_key:` line and must
  // not be touched.
  const autoApiKey = pickAutoApiKeyForCustomProvider(
    provider,
    baseUrl,
    profile,
  );
  const body = findModelBlockBody(content);
  if (body) {
    const block = content.slice(body.start, body.end);
    const apiKeyInBlock = /^[ \t]+api_key:\s*.*\r?\n?/m;
    let newBlock = block;
    if (autoApiKey) {
      if (apiKeyInBlock.test(block)) {
        newBlock = block.replace(
          /^([ \t]+api_key:\s*).*$/m,
          `$1"${autoApiKey}"`,
        );
      } else {
        // Insert after base_url within the block, otherwise after provider.
        const eolMatch = block.match(/\r?\n/);
        const eol = eolMatch ? eolMatch[0] : "\n";
        const indentMatch = block.match(/^([ \t]+)\S/m);
        const indent = indentMatch ? indentMatch[1] : "  ";
        const apiKeyLine = `${indent}api_key: "${autoApiKey}"${eol}`;
        const afterBaseUrl = block.replace(
          /^([ \t]+base_url:\s*"[^"]*"\s*\r?\n)/m,
          `$1${apiKeyLine}`,
        );
        newBlock =
          afterBaseUrl !== block
            ? afterBaseUrl
            : block.replace(
                /^([ \t]+provider:\s*"[^"]*"\s*\r?\n)/m,
                `$1${apiKeyLine}`,
              );
        // Last-resort: if neither base_url nor provider lines were found
        // (config got hand-edited), prepend api_key to the block.
        if (newBlock === block) {
          newBlock = `${apiKeyLine}${block}`;
        }
      }
    } else if (apiKeyInBlock.test(block)) {
      newBlock = block.replace(apiKeyInBlock, "");
    }
    if (newBlock !== block) {
      content =
        content.slice(0, body.start) + newBlock + content.slice(body.end);
    }
  }

  // Disable smart_model_routing
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (
      /^\s*enabled:\s*(true|false)/.test(lines[i]) &&
      i > 0 &&
      /smart_model_routing/.test(lines[i - 1])
    ) {
      lines[i] = lines[i].replace(/(enabled:\s*)(true|false)/, "$1false");
    }
  }
  content = lines.join("\n");

  // Enable streaming
  const streamingRegex = /^(\s*streaming:\s*)(\S+)/m;
  if (streamingRegex.test(content)) {
    content = content.replace(streamingRegex, "$1true");
  }

  // Mirror the per-model context-window override into `model.context_length`,
  // which both the desktop context gauge and the agent's auto-compaction
  // threshold read. Skip entirely when `undefined` so existing callers that
  // don't track it leave any user-set value alone.
  if (contextLength !== undefined) {
    if (typeof contextLength === "number" && contextLength > 0) {
      content = upsertBlockChild(
        content,
        "model",
        "context_length",
        String(Math.floor(contextLength)),
        false, // numeric scalar — write unquoted so YAML parses it as a number
      );
    } else {
      content = removeBlockChild(content, "model", "context_length");
    }
  }

  // Mirror the activated model's API-protocol override into `model.api_mode`.
  // This MUST be rewritten on every switch: the gateway honors a persisted
  // `model.api_mode` for custom/compatible providers, so a value left behind
  // by a previously-active model would route the new endpoint over the wrong
  // protocol — e.g. switching from an Anthropic-compatible endpoint
  // (api_mode: anthropic_messages) to an OpenAI-compatible one would keep
  // hitting /v1/messages and 404 / drop the connection (fathah/hermes-desktop
  // — "connection lost switching OpenAI- and Anthropic-compatible models").
  // Skip when `undefined` so callers that don't track it leave any user-set
  // value alone; a non-empty string sets it; `null`/empty removes it so the
  // agent auto-detects the transport from `base_url` again.
  if (apiMode !== undefined) {
    const trimmedMode = (apiMode || "").trim();
    if (trimmedMode) {
      content = upsertBlockChild(content, "model", "api_mode", trimmedMode);
    } else {
      content = removeBlockChild(content, "model", "api_mode");
    }
  }

  safeWriteFile(configFile, content);
}

export function getHermesHome(profile?: string): string {
  return profilePaths(profile).home;
}

/**
 * `${providerId}:${profile}` pairs already warned about an unresolved
 * API_SERVER_KEY — one diagnostic line per pair for the whole session, not one
 * per chat message (getApiServerKey is a hot path).
 */
const warnedUnresolvedApiKey = new Set<string>();

/**
 * Resolve the API server's shared secret. Honoured by the local hermes
 * gateway (`api_server.token` in `config.yaml` / `API_SERVER_KEY` in
 * `.env`) when present; the desktop must include it as
 * `Authorization: Bearer …` on every chat request, otherwise the gateway
 * responds with "Invalid API key" / "Session continuation requires API
 * key authentication".
 *
 * Search order — explicit overrides first, canonical locations after:
 *
 *   1. Profile `config.yaml` top-level `API_SERVER_KEY` (legacy override)
 *   2. Default `config.yaml` top-level `API_SERVER_KEY` (legacy override)
 *   3. Profile `.env` `API_SERVER_KEY` (matches what the gateway reads)
 *   4. Default `.env` `API_SERVER_KEY`
 *   5. Profile `config.yaml` `api_server.token` (canonical hermes-agent
 *      gateway-secret location — issue #333)
 *   6. Default `config.yaml` `api_server.token`
 *
 * The `api_server.token` candidates are the bug fix for #333: users who
 * ran `hermes setup` (which writes `api_server.token` into `config.yaml`
 * but does not touch `.env`) would otherwise see chat fail on the
 * second message with *"Session continuation requires API key
 * authentication. Configure API_SERVER_KEY to enable this feature."*
 *
 * `.env` is checked **before** `api_server.token` so that the
 * documented manual workaround — add `API_SERVER_KEY=…` to `.env` to
 * unblock the second message — still takes precedence when a user has
 * set it explicitly.
 *
 * Returns "" when none of the six locations are configured.
 *
 * Hot path: called per chat message and per error-probe. Reuse the same
 * 5s TTL cache as `readEnv()` so we do not re-parse `config.yaml` +
 * `.env` every call. Invalidated by `setEnvValue` / `setConfigValue`
 * when the key being written is `API_SERVER_KEY` or any
 * `api_server.*` subkey.
 */
export function getApiServerKey(profile?: string): string {
  const cacheKey = `apiServerKey:${profile || "default"}`;
  const cached = getCached<string>(cacheKey);
  if (cached !== undefined) return cached;

  // Overlay the secrets provider's enumerable map BENEATH the `.env` file view,
  // mirroring the process.env > .env > provider resolution order used
  // everywhere else: a key is filled from the provider only when neither the
  // `.env` file nor process.env already has it. A no-op for the default env
  // provider (its list() IS the `.env` map); for a `command`-provider user this
  // is what lets a vault-stored API_SERVER_KEY reach the 6-source resolver (as
  // its canonical `envProfile` arm — deliberately NOT a 7th source, so the
  // env-provider resolve-precedence policy is unchanged). Copy before
  // overlaying: readEnv() returns a shared cached object that must not be
  // mutated with provider values.
  const envForProfile: Record<string, string> = { ...readEnv(profile) };
  let providerId = "env";
  try {
    providerId = getSecretsProvider(profile).id;
    let contributed = 0;
    for (const [k, v] of Object.entries(providerListSafe(profile))) {
      if (v && !envForProfile[k] && !(process.env[k] ?? "").trim()) {
        envForProfile[k] = v;
        contributed++;
      }
    }
    // Visible under --enable-logging so an overlay user can see it happening.
    console.debug(
      `[secrets] API_SERVER_KEY overlay: provider=${providerId}, contributed ${contributed} keys`,
    );
  } catch {
    // secrets module not available — fall through to the env-only view
  }
  const sources: ApiKeySources = {
    configTopLevelProfile: getConfigValue("API_SERVER_KEY", profile),
    configTopLevelDefault:
      profile && profile !== "default"
        ? getConfigValue("API_SERVER_KEY")
        : null,
    // Prefer the .env file value, then a runtime-injected one (e.g. a vault that
    // unseals API_SERVER_KEY into the process environment rather than writing it
    // to .env). This is the env arm of the secrets-provider resolution order.
    envProfile:
      envForProfile.API_SERVER_KEY ?? process.env.API_SERVER_KEY ?? null,
    envDefault:
      profile && profile !== "default"
        ? (readEnv().API_SERVER_KEY ?? null)
        : null,
    apiServerTokenProfile: getConfigValue("api_server.token", profile),
    apiServerTokenDefault:
      profile && profile !== "default"
        ? getConfigValue("api_server.token")
        : null,
  };
  const { value, source } = resolveApiServerKeyWithSource(sources);

  // Diagnostic for "why is the key missing": one line naming the active
  // provider, rate-limited per (provider, profile) so the hot path can't spam.
  if (!value) {
    const warnKey = `${providerId}:${profile || "default"}`;
    if (!warnedUnresolvedApiKey.has(warnKey)) {
      warnedUnresolvedApiKey.add(warnKey);
      console.warn(
        `[secrets] API_SERVER_KEY not resolved (provider=${providerId}, env=${profile || "default"})`,
      );
    }
  }

  // Migration on read — if we resolved the key from a non-canonical
  // location AND the canonical `.env` slot is empty for this profile,
  // copy the value into `.env`. Keeps the original copy alone (additive
  // only — never deletes), so a user who explicitly wrote to
  // `api_server.token:` can still see their original entry there.
  //
  // The point of the migration is to make the gateway's own
  // `os.getenv("API_SERVER_KEY")` lookup find the value: the gateway's
  // env hydration at spawn time also injects it (Piece 0), but a
  // user-edited `.env` is the canonical, file-of-record storage.
  //
  // Per-profile scope: cross-profile migration (e.g. copy default .env
  // value into a profile that has neither) is out of scope — a user
  // running multiple profiles may have intentionally per-profile keys.
  const isNamedProfile = Boolean(profile && profile !== "default");
  const sourceBelongsToProfile =
    !isNamedProfile ||
    source === "configTopLevelProfile" ||
    source === "apiServerTokenProfile";
  if (
    value &&
    source &&
    sourceBelongsToProfile &&
    !CANONICAL_API_KEY_SOURCES.has(source) &&
    !(envForProfile.API_SERVER_KEY ?? "").trim()
  ) {
    try {
      setEnvValue("API_SERVER_KEY", value, profile);
      appendConfigFixLog({
        ts: Date.now(),
        issueCode: "API_SERVER_KEY_NON_CANONICAL",
        action: "migrate",
        from: source,
        to:
          profile && profile !== "default"
            ? `~/.hermes/profiles/${profile}/.env`
            : "~/.hermes/.env",
        profile: profile || "default",
        valueMasked: maskKey(value),
      });
    } catch {
      // best-effort — don't block the read on a failed migration
    }
  }

  setCache(cacheKey, value);
  return value;
}

/**
 * Wire shape of the `get-api-server-key-status` IPC channel. `hasKey` is the
 * stable, required field existing renderer code relies on; `providerId` and
 * `checkedAt` are ADDITIVE optional extras so a follow-up Settings/Gateway UI
 * can distinguish "key resolved via vault" vs ".env" vs "missing".
 */
export interface ApiServerKeyStatus {
  hasKey: boolean;
  providerId?: string;
  checkedAt?: number;
}

export function getApiServerKeyStatus(profile?: string): ApiServerKeyStatus {
  const key = getApiServerKey(profile);
  const status: ApiServerKeyStatus = { hasKey: key.length > 0 };
  try {
    const providerId = getSecretsProvider(profile).id;
    if (providerId !== undefined) status.providerId = providerId;
  } catch {
    // secrets module unavailable — keep the legacy hasKey-only shape
  }
  status.checkedAt = Date.now();
  return status;
}

/**
 * Identifies which of the six candidate locations a resolved
 * `API_SERVER_KEY` was sourced from. Used by the migration-on-read
 * heuristic in `getApiServerKey` and by the config-health audit to
 * surface keys living outside the canonical `.env` location.
 */
export type ApiKeySource =
  | "configTopLevelProfile"
  | "configTopLevelDefault"
  | "envProfile"
  | "envDefault"
  | "apiServerTokenProfile"
  | "apiServerTokenDefault";

export interface ApiKeySources {
  configTopLevelProfile: string | null;
  configTopLevelDefault: string | null;
  envProfile: string | null;
  envDefault: string | null;
  apiServerTokenProfile: string | null;
  apiServerTokenDefault: string | null;
}

export interface ApiKeyResolution {
  value: string;
  source: ApiKeySource | null;
}

/**
 * Source-aware variant of `resolveApiServerKey`. Returns both the
 * resolved value and a tag indicating which candidate won, so callers
 * can decide whether the value lives in the canonical `.env` location
 * or somewhere that warrants a migration / health-audit warning.
 */
export function resolveApiServerKeyWithSource(
  sources: ApiKeySources,
): ApiKeyResolution {
  const order: Array<{ source: ApiKeySource; value: string | null }> = [
    { source: "configTopLevelProfile", value: sources.configTopLevelProfile },
    { source: "configTopLevelDefault", value: sources.configTopLevelDefault },
    { source: "envProfile", value: sources.envProfile },
    { source: "envDefault", value: sources.envDefault },
    { source: "apiServerTokenProfile", value: sources.apiServerTokenProfile },
    { source: "apiServerTokenDefault", value: sources.apiServerTokenDefault },
  ];
  for (const { source, value } of order) {
    const trimmed = String(value ?? "").trim();
    if (trimmed) return { value: trimmed, source };
  }
  return { value: "", source: null };
}

/**
 * Pure precedence-resolution for the API server's shared secret. Split
 * out from `getApiServerKey` so the candidate-ordering policy can be
 * unit-tested without filesystem fixtures (the I/O — `getConfigValue` /
 * `readEnv` — happens in the caller).
 *
 * Returns the first non-empty trimmed candidate, or "" when all six
 * sources are empty / null / whitespace.
 */
export function resolveApiServerKey(sources: ApiKeySources): string {
  return resolveApiServerKeyWithSource(sources).value;
}

/**
 * Sources that are considered the canonical location for
 * `API_SERVER_KEY`. Reads from anywhere else are still honoured but
 * trigger a migration write to `.env` (see Piece 1) so future reads —
 * and crucially the gateway's own `os.getenv("API_SERVER_KEY")` —
 * find the value in the canonical spot.
 */
export const CANONICAL_API_KEY_SOURCES: ReadonlySet<ApiKeySource> =
  new Set<ApiKeySource>(["envProfile", "envDefault"]);

/**
 * Mask a credential for safe logging: keep the first 4 and last 4
 * characters, replace the middle with a fixed-width ellipsis. Returns
 * "" for empty input and "***" for very short values where masking
 * would still expose most of the key.
 */
export function maskKey(value: string): string {
  if (!value) return "";
  if (value.length <= 8) return "***";
  return `${value.slice(0, 4)}…${value.slice(-4)}`;
}

/**
 * Append a JSONL entry to `~/.hermes/logs/config-fixes.log` recording
 * an automated or user-initiated config migration. Auto-truncates the
 * log to the most-recent 1000 entries on each write so it doesn't grow
 * unbounded. Best-effort — any I/O error is silently swallowed so a
 * broken log directory never blocks the migration itself.
 */
export interface ConfigFixLogEntry {
  ts: number;
  issueCode: string;
  action: "migrate" | "autofix" | "manual-fix";
  from?: string;
  to?: string;
  profile?: string;
  valueMasked?: string;
  detail?: string;
}

const CONFIG_FIX_LOG_MAX_LINES = 1000;

export function appendConfigFixLog(entry: ConfigFixLogEntry): void {
  try {
    const logDir = join(HERMES_HOME, "logs");
    if (!existsSync(logDir)) mkdirSync(logDir, { recursive: true });
    const logFile = join(logDir, "config-fixes.log");
    let existing = "";
    if (existsSync(logFile)) {
      existing = readFileSync(logFile, "utf-8");
      const lines = existing.split("\n").filter((l) => l.trim() !== "");
      if (lines.length >= CONFIG_FIX_LOG_MAX_LINES) {
        existing =
          lines.slice(lines.length - CONFIG_FIX_LOG_MAX_LINES + 1).join("\n") +
          "\n";
      } else if (existing && !existing.endsWith("\n")) {
        existing += "\n";
      }
    }
    const line = JSON.stringify(entry) + "\n";
    writeFileSync(logFile, existing + line, "utf-8");
  } catch {
    // intentionally silent — never let log I/O block a migration
  }
}

// ── Platform enabled/disabled ─────────────────────────────
//
// The Python hermes gateway (gateway/config.py) decides which messaging
// platforms to start from env vars in .env; it doesn't look at a fictional
// `platforms:` YAML section. config.yaml only carries an override-disable
// switch: `<platform>.enabled: false` at the top level. Earlier the desktop
// read and wrote a `platforms:\n  <name>:\n    enabled: …` block that the
// gateway never inspected, so the Gateway UI's toggles were cosmetic.
//
// `envCheck` returns true when the platform's required env vars are present
// (and, for whatsapp, set to a truthy literal). Add new platforms here as
// their Python-side activation rules are confirmed.
interface PlatformRule {
  envCheck: (env: Record<string, string>) => boolean;
  // YAML key for the override-disable lookup. Defaults to the platform key
  // itself; provide an explicit value when the desktop's display key
  // diverges from the Python CLI's config.yaml key (e.g. "home_assistant"
  // in the desktop vs "homeassistant" in the Python gateway).
  configKey?: string;
}

const TRUTHY_VALUES = new Set(["true", "1", "yes", "on"]);

const PLATFORM_RULES: Record<string, PlatformRule> = {
  telegram: { envCheck: (e) => !!e.TELEGRAM_BOT_TOKEN?.trim() },
  discord: { envCheck: (e) => !!e.DISCORD_BOT_TOKEN?.trim() },
  slack: {
    envCheck: (e) => !!e.SLACK_BOT_TOKEN?.trim() && !!e.SLACK_APP_TOKEN?.trim(),
  },
  whatsapp: {
    envCheck: (e) =>
      TRUTHY_VALUES.has((e.WHATSAPP_ENABLED || "").trim().toLowerCase()) ||
      (!!e.WHATSAPP_API_URL?.trim() && !!e.WHATSAPP_API_TOKEN?.trim()),
  },
  signal: {
    envCheck: (e) =>
      (!!e.SIGNAL_HTTP_URL?.trim() && !!e.SIGNAL_ACCOUNT?.trim()) ||
      !!e.SIGNAL_PHONE_NUMBER?.trim(),
  },
  matrix: {
    envCheck: (e) =>
      (!!e.MATRIX_HOMESERVER?.trim() &&
        !!e.MATRIX_ACCESS_TOKEN?.trim() &&
        !!e.MATRIX_USER_ID?.trim()) ||
      !!e.MATRIX_PASSWORD?.trim(),
  },
  mattermost: {
    envCheck: (e) => !!e.MATTERMOST_URL?.trim() && !!e.MATTERMOST_TOKEN?.trim(),
  },
  home_assistant: {
    envCheck: (e) => !!e.HASS_URL?.trim() && !!e.HASS_TOKEN?.trim(),
    configKey: "homeassistant",
  },
  homeassistant: {
    envCheck: (e) => !!e.HASS_URL?.trim() && !!e.HASS_TOKEN?.trim(),
    configKey: "homeassistant",
  },
  email: {
    envCheck: (e) =>
      !!e.EMAIL_ADDRESS?.trim() &&
      !!e.EMAIL_PASSWORD?.trim() &&
      (!!e.EMAIL_IMAP_HOST?.trim() || !!e.EMAIL_IMAP_SERVER?.trim()) &&
      (!!e.EMAIL_SMTP_HOST?.trim() || !!e.EMAIL_SMTP_SERVER?.trim()),
  },
  sms: {
    envCheck: (e) =>
      !!e.TWILIO_ACCOUNT_SID?.trim() && !!e.TWILIO_AUTH_TOKEN?.trim(),
  },
  bluebubbles: {
    envCheck: (e) =>
      (!!e.BLUEBUBBLES_SERVER_URL?.trim() || !!e.BLUEBUBBLES_URL?.trim()) &&
      !!e.BLUEBUBBLES_PASSWORD?.trim(),
  },
  dingtalk: {
    envCheck: (e) =>
      (!!e.DINGTALK_CLIENT_ID?.trim() && !!e.DINGTALK_CLIENT_SECRET?.trim()) ||
      (!!e.DINGTALK_APP_KEY?.trim() && !!e.DINGTALK_APP_SECRET?.trim()),
  },
  feishu: {
    envCheck: (e) => !!e.FEISHU_APP_ID?.trim() && !!e.FEISHU_APP_SECRET?.trim(),
  },
  wecom: {
    envCheck: (e) =>
      !!e.WECOM_BOT_ID?.trim() ||
      (!!e.WECOM_CORP_ID?.trim() &&
        !!e.WECOM_AGENT_ID?.trim() &&
        !!e.WECOM_SECRET?.trim()),
  },
  wecom_callback: {
    envCheck: (e) =>
      !!e.WECOM_CALLBACK_CORP_ID?.trim() &&
      !!e.WECOM_CALLBACK_CORP_SECRET?.trim() &&
      !!e.WECOM_CALLBACK_AGENT_ID?.trim(),
  },
  weixin: {
    envCheck: (e) =>
      (!!e.WEIXIN_ACCOUNT_ID?.trim() && !!e.WEIXIN_TOKEN?.trim()) ||
      !!e.WEIXIN_BOT_TOKEN?.trim(),
  },
  qqbot: {
    envCheck: (e) => !!e.QQ_APP_ID?.trim() && !!e.QQ_CLIENT_SECRET?.trim(),
  },
  yuanbao: { envCheck: () => false },
  api_server: {
    envCheck: (e) =>
      TRUTHY_VALUES.has((e.API_SERVER_ENABLED || "").trim().toLowerCase()) ||
      !!e.API_SERVER_KEY?.trim(),
  },
  webhook: {
    envCheck: (e) =>
      TRUTHY_VALUES.has((e.WEBHOOK_ENABLED || "").trim().toLowerCase()) ||
      !!e.WEBHOOK_SECRET?.trim(),
    configKey: "webhook",
  },
};

const SUPPORTED_PLATFORMS = Object.keys(PLATFORM_RULES);

/**
 * Match a top-level YAML block's `enabled: <bool>` field, e.g.:
 *
 *     telegram:
 *       reactions: false
 *       enabled: false      ← captured
 *       allowed_chats: ''
 *
 * Returns true/false if found, null if absent. The block must start at
 * column 0 and `enabled:` must be one of its direct children.
 */
function readPlatformOverride(
  content: string,
  platform: string,
): boolean | null {
  const value = readTopLevelBlock(content, platform).children.get(
    "enabled",
  )?.value;
  if (value === "true") return true;
  if (value === "false") return false;
  return null;
}

function configLineEnding(content: string): "\r\n" | "\n" {
  const firstNewline = content.indexOf("\n");
  return firstNewline > 0 && content[firstNewline - 1] === "\r" ? "\r\n" : "\n";
}

export function getPlatformEnabled(profile?: string): Record<string, boolean> {
  const env = readEnv(profile);
  const { configFile } = profilePaths(profile);
  const content = existsSync(configFile)
    ? readFileSync(configFile, "utf-8")
    : "";

  const result: Record<string, boolean> = {};
  for (const platform of SUPPORTED_PLATFORMS) {
    const rule = PLATFORM_RULES[platform];
    const envEnabled = rule.envCheck(env);
    const configKey = rule.configKey || platform;
    const override = content ? readPlatformOverride(content, configKey) : null;
    result[platform] = envEnabled && override !== false;
  }
  return result;
}

/**
 * Toggle a platform's force-disable override in config.yaml.
 *
 * The Python gateway activates a platform when its env vars are set;
 * config can force-disable with `<platform>.enabled: false` at the top
 * level. So toggling here writes/removes that single key:
 *
 *   - enabled=false → ensure `enabled: false` exists in the top-level
 *     `<platform>:` block (modify in place, append a child, or create
 *     the block).
 *   - enabled=true  → remove any existing `enabled: false` line.
 *
 * Filling in the platform's token env vars is what actually starts it;
 * this function only manages the disable override.
 */
export function setPlatformEnabled(
  platform: string,
  enabled: boolean,
  profile?: string,
): void {
  const rule = PLATFORM_RULES[platform];
  if (!rule) return;
  // Use the Python-side YAML key when writing the override, not the
  // desktop's display key (matters for home_assistant → homeassistant).
  const configKey = rule.configKey || platform;

  const { configFile } = profilePaths(profile);
  if (!existsSync(configFile)) {
    // Only need to write a file when we're recording a disable override;
    // enabling a platform that has no config is the default.
    if (enabled) return;
    safeWriteFile(configFile, `${configKey}:\n  enabled: false\n`);
    return;
  }

  let content = readFileSync(configFile, "utf-8");
  const originalContent = content;
  const lineEnding = configLineEnding(content);
  const flowStyleRe = new RegExp(
    `^${escapeRegex(configKey)}:[ \\t]*\\{\\s*\\}[ \\t]*(?=\\r?$)`,
    "m",
  );

  const isFlowEmpty = flowStyleRe.test(content);

  if (isFlowEmpty) {
    if (enabled) return;
    // Convert `<platform>: {}` to a block we can edit.
    content = content.replace(
      flowStyleRe,
      `${configKey}:${lineEnding}  enabled: false`,
    );
    safeWriteFile(configFile, content);
    return;
  }

  const { children, blockBodyStart, childIndent } = readTopLevelBlock(
    content,
    configKey,
  );
  const existing = children.get("enabled");

  if (blockBodyStart !== null) {
    if (existing && enabled) {
      content = removeBlockChild(content, configKey, "enabled");
    } else if (existing && !enabled && existing.value !== "false") {
      content =
        content.slice(0, existing.valueStart) +
        "false" +
        content.slice(existing.valueEnd);
    } else if (!existing && !enabled) {
      content =
        content.slice(0, blockBodyStart) +
        `${childIndent}enabled: false${lineEnding}` +
        content.slice(blockBodyStart);
    }

    if (content !== originalContent) safeWriteFile(configFile, content);
    return;
  }

  // No block at all — only need to materialize one when recording a disable.
  if (!enabled) {
    const separator =
      content === "" || content.endsWith("\n") ? "" : lineEnding;
    content += `${separator}${configKey}:${lineEnding}  enabled: false${lineEnding}`;
    safeWriteFile(configFile, content);
  }
}

// ── Credential Pool / OAuth store (auth.json) ─────────────────────────

function authFilePath(profile?: string): string {
  return join(profileHome(profile || getActiveProfileNameSync()), "auth.json");
}

/**
 * Shape of a credential-pool entry as the upstream gateway expects it.
 *
 * The engine's resolver (`hermes_cli/auth.py` and the credential-pool
 * entry parser) reads `access_token` (not `key`), needs an
 * `auth_type` to distinguish OAuth from API-key entries inside the
 * same pool, and uses `id` / `priority` / `source` for rotation and
 * telemetry. Issue #367 — pool entries written by the desktop with
 * just `{key, label}` were rejected at runtime ("Hermes is not
 * logged into Nous Portal") because none of the canonical fields
 * were present.
 *
 * `key` is retained for read-only compatibility — old auth.json files
 * that already contain `{key, label}` entries are still parsed
 * (otherwise a user's existing manual entries would vanish on first
 * read). New writes always use the full canonical shape.
 */
interface CredentialEntry {
  id?: string;
  label?: string;
  auth_type?: "api_key" | "oauth_device_code" | string;
  priority?: number;
  source?: string;
  access_token?: string;
  refresh_token?: string;
  api_key?: string;
  base_url?: string;
  request_count?: number;
  /** Legacy field — historical pool entries written with `{key, label}`. */
  key?: string;
}

function readAuthStore(profile?: string): Record<string, unknown> {
  try {
    const p = authFilePath(profile);
    if (!existsSync(p)) return {};
    return JSON.parse(readFileSync(p, "utf-8"));
  } catch {
    return {};
  }
}

function writeAuthStore(
  store: Record<string, unknown>,
  profile?: string,
): void {
  safeWriteFile(authFilePath(profile), JSON.stringify(store, null, 2));
}

export function getCredentialPool(
  profile?: string,
): Record<string, CredentialEntry[]> {
  const store = readAuthStore(profile);
  const pool = store.credential_pool;
  if (!pool || typeof pool !== "object") return {};
  return pool as Record<string, CredentialEntry[]>;
}

export function setCredentialPool(
  provider: string,
  entries: CredentialEntry[],
  profile?: string,
): void {
  const store = readAuthStore(profile);
  if (!store.credential_pool || typeof store.credential_pool !== "object") {
    store.credential_pool = {};
  }
  (store.credential_pool as Record<string, CredentialEntry[]>)[provider] =
    entries;
  writeAuthStore(store, profile);
}

/**
 * Build a credential-pool entry in the canonical engine shape from a
 * user-typed (key, label). Used by the Providers screen so the
 * renderer doesn't need to know the upstream schema — issue #367.
 *
 * The base URL for known providers comes from `canonicalProviderBaseUrl`;
 * unknown providers (`custom`, user-defined) get an empty `base_url`
 * and the engine falls back to its own registry.
 */
export function buildCredentialPoolEntry(
  provider: string,
  apiKey: string,
  label: string,
  existingEntries: CredentialEntry[] = [],
): CredentialEntry {
  const baseUrl = canonicalProviderBaseUrl(provider) || "";
  // Next priority — pool entries are sorted ascending, so a new entry
  // appended at the end gets the highest priority value.
  const nextPriority = existingEntries.reduce(
    (max, e) =>
      typeof e.priority === "number" ? Math.max(max, e.priority + 1) : max,
    0,
  );
  return {
    id: cryptoRandomId(),
    label: label.trim() || `Key ${existingEntries.length + 1}`,
    auth_type: "api_key",
    priority: nextPriority,
    source: "manual",
    access_token: apiKey.trim(),
    base_url: baseUrl,
    request_count: 0,
  };
}

function cryptoRandomId(): string {
  // 8-hex-char id — matches the existing pool entries' id length.
  // Uses `randomBytes(4)` so the name finally matches the impl: four
  // cryptographically-strong bytes → 8 hex chars. Post-#382 review
  // feedback flagged the previous `Math.random()` loop as both
  // misleadingly named and collision-prone at scale.
  return randomBytes(4).toString("hex");
}

/**
 * Append a manually-typed credential pool entry, constructing the
 * full canonical shape. Used by the renderer's "Add" button so the
 * shape stays consistent with what the engine's resolver expects.
 *
 * Returns the updated entries list for that provider.
 */
export function addCredentialPoolEntry(
  provider: string,
  apiKey: string,
  label: string,
  profile?: string,
): CredentialEntry[] {
  const existing = getCredentialPool(profile)[provider] || [];
  const entry = buildCredentialPoolEntry(provider, apiKey, label, existing);
  const next = [...existing, entry];
  setCredentialPool(provider, next, profile);
  return next;
}

/**
 * True iff the given provider has usable OAuth or stored-credential evidence
 * in auth.json. Recognized fields are `access_token`, `refresh_token`, and
 * `api_key`, looked up under both `providers[<name>]` and any entry in
 * `credential_pool[<name>]`. When a named profile is given without its own
 * auth.json, fall back to the default-profile store.
 *
 * Stricter than just "provider key exists in JSON" — an empty
 * `providers: { anthropic: {} }` or a bare `active_provider` no longer
 * counts as configured. The previous looser check masked real onboarding
 * errors where a credential record existed but contained no token.
 */
export function hasOAuthCredentials(
  provider: string,
  profile?: string,
): boolean {
  const cleanProvider = provider.trim();
  if (!cleanProvider) return false;

  const stores = [readAuthStore(profile)];
  if (profile && profile !== "default") {
    stores.push(readAuthStore());
  }

  for (const store of stores) {
    const providers = store.providers;
    if (providers && typeof providers === "object") {
      const entry = (providers as Record<string, CredentialEntry>)[
        cleanProvider
      ];
      if (
        entry &&
        (String(entry.access_token || "").trim() ||
          String(entry.refresh_token || "").trim() ||
          String(entry.api_key || "").trim())
      ) {
        return true;
      }
    }

    const pool = store.credential_pool;
    const entries =
      pool && typeof pool === "object"
        ? (pool as Record<string, CredentialEntry[]>)[cleanProvider]
        : undefined;
    if (
      Array.isArray(entries) &&
      entries.some(
        (entry) =>
          !!(
            entry &&
            (String(entry.api_key || "").trim() ||
              String(entry.access_token || "").trim() ||
              String(entry.refresh_token || "").trim())
          ),
      )
    ) {
      return true;
    }
  }

  return false;
}
