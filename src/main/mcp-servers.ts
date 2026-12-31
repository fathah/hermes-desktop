import type { ProfileEditorTarget } from "../shared/profile-editor-target";
import {
  captureProfileEditorTarget,
  resolveProfileEditorTarget,
} from "./profile-editor-target";
import { execFile } from "child_process";
import { load as loadYaml } from "js-yaml";
import { splitSingleYamlDocument } from "./yaml-document";
import { existsSync, readFileSync } from "fs";
import { profilePaths, safeWriteFile } from "./utils";
import { getApiUrl, getRemoteAuthHeader, isRemoteMode } from "./hermes";
import { getConnectionConfig, type ConnectionConfig } from "./config";
import { remoteDashboardRequestJson } from "./remote-api";
import { getApiServerKey } from "./config";
import { getEnhancedPath, HERMES_PYTHON, hermesCliArgs } from "./installer";

export type McpTransport = "http" | "stdio" | "unknown";

export interface McpServerInfo {
  name: string;
  type: McpTransport;
  transport: McpTransport;
  enabled: boolean;
  detail: string;
  url?: string;
  command?: string;
  args: string[];
  env: Record<string, string>;
  auth?: string;
  tools?: unknown;
  plugin?: string;
}

export interface McpServerInput {
  name: string;
  type: "http" | "stdio";
  url?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  auth?: string;
}

export interface McpCatalogEntry {
  name: string;
  description: string;
  source: string;
  transport: McpTransport;
  authType: string;
  requiredEnv: Array<{ name: string; prompt: string; required: boolean }>;
  needsInstall: boolean;
  installed: boolean;
  enabled: boolean;
}

export interface McpOperationResult {
  success: boolean;
  error?: string;
  background?: boolean;
  action?: string;
  tools?: Array<{ name: string; description: string }>;
}

interface McpBlock {
  startLine: number;
  endLine: number;
  lines: string[];
}

interface HermesCliResult {
  stdout: string;
  stderr: string;
}

const SERVER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function configFilePath(profile?: string): string {
  return profilePaths(profile).configFile;
}

function readConfig(profile?: string): string {
  const file = configFilePath(profile);
  if (!existsSync(file)) return "";
  return readFileSync(file, "utf-8");
}

function writeConfig(content: string, profile?: string): void {
  const file = configFilePath(profile);
  safeWriteFile(file, content.endsWith("\n") ? content : `${content}\n`);
}

function runHermesMcpCli(
  args: string[],
  profile?: string,
): Promise<HermesCliResult> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      HERMES_PYTHON,
      hermesCliArgs(["mcp", ...args]),
      {
        cwd: profilePaths(profile).home,
        env: {
          ...process.env,
          HERMES_HOME: profilePaths(profile).home,
          PATH: getEnhancedPath(),
        },
        timeout: 30000,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error) {
          const message =
            String(stderr || "").trim() ||
            String(stdout || "").trim() ||
            error.message;
          reject(new Error(message));
          return;
        }
        resolve({ stdout: String(stdout || ""), stderr: String(stderr || "") });
      },
    );
    child.stdin?.end();
  });
}

function quoteYamlScalar(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function parseYamlScalar(raw: string): string {
  let value = raw.trim();
  if (!value) return "";
  if (value.startsWith('"')) {
    let out = "";
    for (let i = 1; i < value.length; i++) {
      const ch = value[i];
      if (ch === "\\" && i + 1 < value.length) {
        out += value[i + 1];
        i += 1;
        continue;
      }
      if (ch === '"') return out;
      out += ch;
    }
    return out;
  }
  if (value.startsWith("'")) {
    const end = value.indexOf("'", 1);
    return end >= 0 ? value.slice(1, end) : value.slice(1);
  }
  const commentIdx = value.search(/\s+#/);
  if (commentIdx >= 0) value = value.slice(0, commentIdx);
  return value.trim();
}

function parseInlineList(raw: string): string[] {
  const value = raw.trim();
  if (!value.startsWith("[") || !value.endsWith("]")) return [];
  const body = value.slice(1, -1).trim();
  if (!body) return [];
  const items: string[] = [];
  let current = "";
  let quote = "";
  let escaped = false;
  for (const ch of body) {
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (quote && ch === "\\") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = "";
      else current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === ",") {
      items.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  items.push(current.trim());
  return items.filter(Boolean);
}

function findMcpBlock(content: string): McpBlock | null {
  const lines = content.split(/\r?\n/);
  const startLine = lines.findIndex((line) =>
    /^mcp_servers\s*:\s*(?:#.*)?$/.test(line.trimEnd()),
  );
  if (startLine < 0) return null;

  let endLine = lines.length;
  for (let i = startLine + 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    if (/^\S[^:]*:/.test(line)) {
      endLine = i;
      break;
    }
  }

  return {
    startLine,
    endLine,
    lines: lines.slice(startLine, endLine),
  };
}

function serverBlocks(lines: string[]): Array<{
  name: string;
  lines: string[];
  startOffset: number;
}> {
  const blocks: Array<{ name: string; lines: string[]; startOffset: number }> =
    [];
  let current: { name: string; lines: string[]; startOffset: number } | null =
    null;

  const pushCurrent = (): void => {
    if (!current) return;
    while (
      current.lines.length > 1 &&
      current.lines[current.lines.length - 1].trim() === ""
    ) {
      current.lines.pop();
    }
    blocks.push(current);
  };

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    const match = line.match(
      /^ {2}([A-Za-z0-9][A-Za-z0-9_-]*)\s*:\s*(?:#.*)?$/,
    );
    if (match) {
      pushCurrent();
      current = { name: match[1], lines: [line], startOffset: i };
      continue;
    }
    if (current) current.lines.push(line);
  }

  pushCurrent();
  return blocks;
}

export function parseMcpServersFromConfig(content: string): McpServerInfo[] {
  const block = findMcpBlock(content);
  if (!block) return [];

  return serverBlocks(block.lines).map(({ name, lines }) => {
    const cfg = parseServerBlock(lines);
    const type: McpTransport = cfg.url
      ? "http"
      : cfg.command
        ? "stdio"
        : "unknown";
    return {
      name,
      type,
      transport: type,
      enabled: cfg.enabled !== false,
      detail: cfg.url || cfg.command || "",
      url: cfg.url,
      command: cfg.command,
      args: cfg.args,
      env: cfg.env,
      auth: cfg.auth,
      tools: cfg.tools,
    };
  });
}

function parseServerBlock(lines: string[]): {
  url?: string;
  command?: string;
  args: string[];
  env: Record<string, string>;
  auth?: string;
  enabled?: boolean;
  tools?: unknown;
} {
  const result: {
    url?: string;
    command?: string;
    args: string[];
    env: Record<string, string>;
    auth?: string;
    enabled?: boolean;
    tools?: unknown;
  } = { args: [], env: {} };

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    const scalar = line.match(/^ {4}([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$/);
    if (!scalar) continue;
    const key = scalar[1];
    const raw = scalar[2] || "";

    if (key === "url") result.url = parseYamlScalar(raw);
    else if (key === "command") result.command = parseYamlScalar(raw);
    else if (key === "auth") result.auth = parseYamlScalar(raw);
    else if (key === "enabled") {
      result.enabled = raw.trim().toLowerCase() !== "false";
    } else if (key === "args") {
      if (raw.trim().startsWith("[")) {
        result.args = parseInlineList(raw);
      } else {
        const args: string[] = [];
        for (let j = i + 1; j < lines.length; j++) {
          const item = lines[j].match(/^ {6}-\s*(.*)$/);
          if (!item) break;
          args.push(parseYamlScalar(item[1]));
          i = j;
        }
        result.args = args;
      }
    } else if (key === "env" && !raw.trim()) {
      const env: Record<string, string> = {};
      for (let j = i + 1; j < lines.length; j++) {
        const item = lines[j].match(
          /^ {6}([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.*)$/,
        );
        if (!item) break;
        env[item[1]] = parseYamlScalar(item[2]);
        i = j;
      }
      result.env = env;
    } else if (key === "tools") {
      result.tools = raw.trim() ? parseYamlScalar(raw) : {};
    }
  }

  return result;
}

function validateServerInput(input: McpServerInput):
  | {
      ok: true;
      value: Required<Pick<McpServerInput, "name" | "type">> &
        Omit<McpServerInput, "name" | "type">;
    }
  | { ok: false; error: string } {
  const name = (input.name || "").trim();
  if (!SERVER_NAME_RE.test(name)) {
    return {
      ok: false,
      error:
        "Use a server name that starts with a letter or number and contains only letters, numbers, underscores, or hyphens.",
    };
  }

  if (input.type !== "http" && input.type !== "stdio") {
    return { ok: false, error: "Choose HTTP or stdio transport." };
  }

  if (input.type === "http") {
    const url = (input.url || "").trim();
    if (!/^https?:\/\//i.test(url)) {
      return {
        ok: false,
        error: "HTTP MCP servers need an http:// or https:// URL.",
      };
    }
    return {
      ok: true,
      value: { ...input, name, type: input.type, url, args: [], env: {} },
    };
  }

  const command = (input.command || "").trim();
  if (!command)
    return { ok: false, error: "stdio MCP servers need a command." };

  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(input.env || {})) {
    const trimmedKey = key.trim();
    if (!trimmedKey) continue;
    if (!ENV_NAME_RE.test(trimmedKey)) {
      return {
        ok: false,
        error: `Invalid env var name "${trimmedKey}".`,
      };
    }
    env[trimmedKey] = String(value ?? "");
  }

  return {
    ok: true,
    value: {
      ...input,
      name,
      type: input.type,
      command,
      args: (input.args || []).map((arg) => arg.trim()).filter(Boolean),
      env,
    },
  };
}

function renderServerBlock(input: McpServerInput): string[] {
  const lines = [`  ${input.name}:`];
  if (input.type === "http") {
    lines.push(`    url: ${quoteYamlScalar(input.url || "")}`);
    if (input.auth) lines.push(`    auth: ${quoteYamlScalar(input.auth)}`);
    return lines;
  }

  lines.push(`    command: ${quoteYamlScalar(input.command || "")}`);
  if (input.args?.length) {
    lines.push("    args:");
    for (const arg of input.args) lines.push(`      - ${quoteYamlScalar(arg)}`);
  }
  const envEntries = Object.entries(input.env || {}).filter(([key]) => key);
  if (envEntries.length) {
    lines.push("    env:");
    for (const [key, value] of envEntries) {
      lines.push(`      ${key}: ${quoteYamlScalar(value)}`);
    }
  }
  return lines;
}

export function upsertMcpServerInConfig(
  content: string,
  input: McpServerInput,
): string {
  const block = findMcpBlock(content);
  const rendered = renderServerBlock(input);
  const lines = content ? content.split(/\r?\n/) : [];

  if (!block) {
    const prefix =
      lines.length && lines[lines.length - 1] === ""
        ? lines.slice(0, -1)
        : lines;
    return [
      ...prefix,
      ...(prefix.length ? [""] : []),
      "mcp_servers:",
      ...rendered,
      "",
    ].join("\n");
  }

  const nextBlockLines = ["mcp_servers:"];
  let replaced = false;
  for (const existing of serverBlocks(block.lines)) {
    if (existing.name === input.name) {
      nextBlockLines.push(...rendered);
      replaced = true;
    } else {
      nextBlockLines.push(...existing.lines);
    }
  }
  if (!replaced) nextBlockLines.push(...rendered);
  if (block.endLine < lines.length && lines[block.endLine]?.trim() !== "") {
    nextBlockLines.push("");
  }

  lines.splice(
    block.startLine,
    block.endLine - block.startLine,
    ...nextBlockLines,
  );
  return lines.join("\n");
}

export function removeMcpServerFromConfig(
  content: string,
  name: string,
): string {
  const block = findMcpBlock(content);
  if (!block) return content;

  const remaining = serverBlocks(block.lines).filter(
    (server) => server.name !== name,
  );
  const lines = content.split(/\r?\n/);
  if (remaining.length === serverBlocks(block.lines).length) return content;

  if (remaining.length === 0) {
    lines.splice(block.startLine, block.endLine - block.startLine);
  } else {
    const nextBlockLines = [
      "mcp_servers:",
      ...remaining.flatMap((server) => server.lines),
    ];
    if (block.endLine < lines.length && lines[block.endLine]?.trim() !== "") {
      nextBlockLines.push("");
    }
    lines.splice(
      block.startLine,
      block.endLine - block.startLine,
      ...nextBlockLines,
    );
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n");
}

export function setMcpServerEnabledInConfig(
  content: string,
  name: string,
  enabled: boolean,
): string {
  const block = findMcpBlock(content);
  if (!block) return content;
  const lines = content.split(/\r?\n/);
  const servers = serverBlocks(block.lines);

  for (const server of servers) {
    const start = block.startLine + server.startOffset;
    const end = start + server.lines.length;
    if (server.name === name) {
      const enabledIdx = server.lines.findIndex((line) =>
        /^ {4}enabled\s*:/.test(line),
      );
      if (enabledIdx >= 0) {
        lines[start + enabledIdx] =
          `    enabled: ${enabled ? "true" : "false"}`;
      } else {
        lines.splice(end, 0, `    enabled: ${enabled ? "true" : "false"}`);
      }
      return lines.join("\n");
    }
  }
  return content;
}

function normalizeRemoteServer(raw: Record<string, unknown>): McpServerInfo {
  const transport =
    raw.transport === "http" || raw.type === "http"
      ? "http"
      : raw.transport === "stdio" || raw.type === "stdio"
        ? "stdio"
        : "unknown";
  const url = typeof raw.url === "string" ? raw.url : undefined;
  const command = typeof raw.command === "string" ? raw.command : undefined;
  return {
    name: String(raw.name || ""),
    type: transport,
    transport,
    enabled: raw.enabled !== false,
    detail: url || command || "",
    url,
    command,
    args: Array.isArray(raw.args) ? raw.args.map(String) : [],
    env:
      raw.env && typeof raw.env === "object" && !Array.isArray(raw.env)
        ? Object.fromEntries(
            Object.entries(raw.env as Record<string, unknown>).map(([k, v]) => [
              k,
              String(v ?? ""),
            ]),
          )
        : {},
    auth: typeof raw.auth === "string" ? raw.auth : undefined,
    tools: raw.tools,
    plugin: typeof raw.plugin === "string" ? raw.plugin : undefined,
  };
}

export function parseCatalogOutput(output: string): McpCatalogEntry[] {
  const entries: McpCatalogEntry[] = [];
  for (const line of output.split(/\r?\n/)) {
    const parts = line.trim().split(/\s{2,}/);
    if (parts.length < 3) continue;
    const [name, status, ...descriptionParts] = parts;
    if (
      !name ||
      name === "Name" ||
      /^-+$/.test(name) ||
      name.toLowerCase() === "install:"
    ) {
      continue;
    }
    const installed = /installed|configured|enabled/i.test(status);
    entries.push({
      name,
      description: descriptionParts.join(" "),
      source: "hermes-agent",
      transport: "unknown",
      authType: "",
      requiredEnv: [],
      needsInstall: !installed,
      installed,
      enabled: installed,
    });
  }
  return entries;
}

export function parseMcpTestTools(
  output: string,
): Array<{ name: string; description: string }> {
  const tools: Array<{ name: string; description: string }> = [];
  for (const line of output.split(/\r?\n/)) {
    const trimmed = line.trim();
    const match = trimmed.match(/^(?:[-*]\s*)?([A-Za-z_][\w.-]*)\s{2,}(.+)$/);
    if (match && !/^(name|tool)$/i.test(match[1])) {
      tools.push({ name: match[1], description: match[2].trim() });
    }
  }
  return tools;
}

async function mcpApi<T>(
  path: string,
  init: RequestInit = {},
  profile?: string,
  conn: ConnectionConfig = getConnectionConfig(),
): Promise<T> {
  if (
    conn.mode === "remote" &&
    !(conn.remoteAuthMode === "token" && !conn.apiKey.trim())
  ) {
    // Direct Remote: a bare fetch carries no OAuth cookie (401 Unauthorized).
    const method = (init.method || "GET").toUpperCase() as
      | "GET"
      | "POST"
      | "PUT"
      | "PATCH"
      | "DELETE";
    const body =
      typeof init.body === "string" && init.body
        ? JSON.parse(init.body)
        : undefined;
    try {
      const data = await remoteDashboardRequestJson<T>(
        conn,
        path,
        { method, body },
        profile,
      );
      return (data ?? {}) as T;
    } catch (err) {
      if (
        conn.remoteAuthMode === "auto" &&
        !conn.apiKey.trim() &&
        err instanceof Error &&
        err.message === "Remote Hermes dashboard token is not configured."
      ) {
        // The shared boundary resolved auto to token mode before rejecting
        // the absent key. Preserve anonymous access only for that outcome.
      } else {
        const statusCode = (err as { statusCode?: number }).statusCode;
        if (statusCode) Object.assign(err as object, { status: statusCode });
        throw err;
      }
    }
  }
  const headers: Record<string, string> = {
    ...getRemoteAuthHeader(conn),
    ...((init.headers as Record<string, string>) || {}),
  };
  if (!isRemoteMode(conn)) {
    const apiServerKey = getApiServerKey(profile);
    if (apiServerKey && !headers.Authorization) {
      headers.Authorization = `Bearer ${apiServerKey}`;
    }
  }
  if (init.body && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  const url = new URL(`${getApiUrl(profile, conn)}${path}`);
  // The shared SSH dashboard is machine-wide, even when chat is on a named profile.
  if (
    conn.mode === "ssh" ||
    (conn.mode === "remote" && profile && profile !== "default")
  ) {
    url.searchParams.set("profile", profile || "default");
  }
  const response = await fetch(url.toString(), {
    ...init,
    headers,
  });
  if (!response.ok) {
    let detail = response.statusText;
    try {
      const body = (await response.json()) as { detail?: string };
      detail = body.detail || detail;
    } catch {
      // leave status text
    }
    const err = new Error(detail || `HTTP ${response.status}`);
    Object.assign(err, { status: response.status });
    throw err;
  }
  const text = await response.text();
  if (!text.trim()) return {} as T;
  return JSON.parse(text) as T;
}

function isNotFoundError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "status" in err &&
    (err as { status?: unknown }).status === 404
  );
}

function unsupportedMcpApiMessage(
  feature: "catalog" | "install" | "test",
): string {
  if (feature === "catalog") {
    return "MCP catalog is not available from this Hermes Agent gateway yet. Add a custom MCP server manually.";
  }
  if (feature === "install") {
    return "MCP catalog install is not available from this Hermes Agent gateway yet. Add a custom MCP server manually.";
  }
  return "MCP server testing is not available from this Hermes Agent gateway yet.";
}

const dashboardMcpWrites = new Map<string, Promise<unknown>>();

async function withDashboardMcpWrite<T>(
  profile: string | undefined,
  write: (
    target: ProfileEditorTarget,
    connection: ConnectionConfig,
  ) => Promise<T>,
): Promise<T> {
  const target = captureProfileEditorTarget(profile);
  const key = JSON.stringify([target.connectionId, target.profile]);
  const pending = dashboardMcpWrites.get(key);
  const result = (async () => {
    await pending?.catch(() => undefined);
    const { connection } = resolveProfileEditorTarget(profile, target);
    return write(target, connection);
  })();
  dashboardMcpWrites.set(key, result);
  try {
    return await result;
  } finally {
    if (dashboardMcpWrites.get(key) === result) dashboardMcpWrites.delete(key);
  }
}

export async function listMcpServers(
  profile?: string,
): Promise<McpServerInfo[]> {
  if (isRemoteMode()) {
    const data = await mcpApi<{ servers?: Record<string, unknown>[] }>(
      "/api/mcp/servers",
      {},
      profile,
    );
    return (data.servers || []).map(normalizeRemoteServer);
  }
  return parseMcpServersFromConfig(readConfig(profile));
}

/** Preserve a captured profile's document and existing server blocks verbatim. */
// @lat: [[external-memory-providers#Captured MCP YAML safety]]
function appendCapturedMcpServer(
  content: string,
  input: McpServerInput,
): string {
  const document = splitSingleYamlDocument(content);
  if (!document)
    throw new Error("MCP registration requires one YAML document.");
  const parsed = loadYaml(content);
  const emptyDocument = document.body
    .split(/\r?\n/)
    .every((line) => !line.trim() || line.trimStart().startsWith("#"));
  if (
    parsed !== undefined &&
    !(parsed === null && emptyDocument) &&
    (parsed === null || typeof parsed !== "object" || Array.isArray(parsed))
  )
    throw new Error("MCP registration requires a YAML mapping.");
  const existing = (parsed as Record<string, unknown> | undefined)?.mcp_servers;
  const block = findMcpBlock(document.body);
  if (
    existing !== undefined &&
    !(existing === null && block) &&
    (existing === null ||
      typeof existing !== "object" ||
      Array.isArray(existing))
  )
    throw new Error("MCP servers must use a plain YAML mapping.");
  if (existing && Object.hasOwn(existing, input.name))
    throw new Error(`MCP server "${input.name}" already exists.`);
  // Quoted keys, aliases and flow maps need a YAML editor. Do not append a
  // duplicate root key or rewrite an unsupported existing block.
  if (existing !== undefined && !block)
    throw new Error("MCP servers must use a plain YAML mapping.");
  const newline = content.includes("\r\n") ? "\r\n" : "\n";
  let insertion = document.body.length;
  if (block) {
    insertion = 0;
    for (let i = 0; i < block.endLine; i++) {
      const end = document.body.indexOf("\n", insertion);
      insertion = end < 0 ? document.body.length : end + 1;
    }
  }
  const before = document.body.slice(0, insertion);
  const after = document.body.slice(insertion);
  const rendered = renderServerBlock(input).join(newline) + newline;
  const addition =
    (before && !before.endsWith("\n") ? newline : "") +
    (block ? "" : (before ? newline : "") + "mcp_servers:" + newline) +
    rendered;
  const body = before + addition + after;
  const separator =
    document.prefix && !document.prefix.endsWith("\n") ? newline : "";
  const result = document.prefix + separator + body + document.suffix;
  const saved = loadYaml(result) as { mcp_servers?: Record<string, unknown> };
  if (!saved?.mcp_servers || !Object.hasOwn(saved.mcp_servers, input.name))
    throw new Error("Could not register the MCP server in this YAML layout.");
  return result;
}

export async function addMcpServer(
  input: McpServerInput,
  profile?: string,
  target?: ProfileEditorTarget,
): Promise<McpOperationResult> {
  const validated = validateServerInput(input);
  if (!validated.ok) return { success: false, error: validated.error };

  try {
    if (target) {
      const captured = resolveProfileEditorTarget(profile, target);
      if (captured.connection.mode !== "local") {
        return {
          success: false,
          error:
            "Captured MCP installation is available only on this local machine.",
        };
      }
      profile = captured.profile;
    }
    if (!target && isRemoteMode()) {
      await withDashboardMcpWrite(profile, (selected, connection) =>
        mcpApi(
          "/api/mcp/servers",
          {
            method: "POST",
            body: JSON.stringify({
              name: validated.value.name,
              url:
                validated.value.type === "http"
                  ? validated.value.url
                  : undefined,
              command:
                validated.value.type === "stdio"
                  ? validated.value.command
                  : undefined,
              args: validated.value.args || [],
              env: validated.value.env || {},
              auth: validated.value.auth,
            }),
          },
          selected.profile,
          connection,
        ),
      );
      return { success: true };
    }

    if (target) {
      const content = appendCapturedMcpServer(
        readConfig(profile),
        validated.value,
      );
      safeWriteFile(configFilePath(profile), content);
      return { success: true };
    }

    const existing = parseMcpServersFromConfig(readConfig(profile));
    if (existing.some((server) => server.name === validated.value.name)) {
      return {
        success: false,
        error: `MCP server "${validated.value.name}" already exists.`,
      };
    }
    writeConfig(
      upsertMcpServerInConfig(readConfig(profile), validated.value),
      profile,
    );
    return { success: true };
  } catch (err) {
    return {
      success: false,
      error: (err as Error).message || "Failed to add MCP server.",
    };
  }
}

export async function updateMcpServer(
  originalName: string,
  input: McpServerInput,
  profile?: string,
): Promise<McpOperationResult> {
  const validated = validateServerInput(input);
  if (!validated.ok) return { success: false, error: validated.error };

  try {
    if (isRemoteMode()) {
      await withDashboardMcpWrite(profile, (target, connection) =>
        updateDashboardMcpServer(
          originalName,
          validated.value,
          target,
          connection,
        ),
      );
      return { success: true };
    }

    let config = readConfig(profile);
    const renamed = originalName !== validated.value.name;
    if (
      renamed &&
      parseMcpServersFromConfig(config).some(
        (server) => server.name === validated.value.name,
      )
    ) {
      return {
        success: false,
        error: `MCP server "${validated.value.name}" already exists.`,
      };
    }
    if (renamed) {
      config = removeMcpServerFromConfig(config, originalName);
    }
    // upsert overwrites the same-named entry in place — atomic, no delete gap.
    writeConfig(upsertMcpServerInConfig(config, validated.value), profile);
    return { success: true };
  } catch (err) {
    return {
      success: false,
      error: (err as Error).message || "Failed to update MCP server.",
    };
  }
}

function serverConfigRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

// @lat: [[mcp-servers#Dashboard MCP editing]]
async function updateDashboardMcpServer(
  originalName: string,
  input: McpServerInput,
  target: ProfileEditorTarget,
  connection: ConnectionConfig,
): Promise<void> {
  const [config, inventory] = await Promise.all([
    mcpApi<{ mcp_servers?: unknown }>(
      "/api/config?include_defaults=false",
      {},
      target.profile,
      connection,
    ),
    mcpApi<{ servers?: Record<string, unknown>[] }>(
      "/api/mcp/servers",
      {},
      target.profile,
      connection,
    ),
  ]);
  const servers = { ...serverConfigRecord(config.mcp_servers) };
  const listed = inventory.servers?.find(({ name }) => name === originalName);
  if (!Object.hasOwn(servers, originalName) || !listed || listed.plugin) {
    throw new Error(`MCP server "${originalName}" is no longer editable.`);
  }
  if (
    originalName !== input.name &&
    (Object.hasOwn(servers, input.name) ||
      inventory.servers?.some(({ name }) => name === input.name))
  ) {
    throw new Error(`MCP server "${input.name}" already exists.`);
  }

  const {
    url: _url,
    command: _command,
    args: _args,
    env,
    auth: _auth,
    headers,
    ...preserved
  } = serverConfigRecord(servers[originalName]);
  const existingEnv = serverConfigRecord(env);
  const visibleEnv = serverConfigRecord(listed.env);
  const authHeaders = Object.fromEntries(
    Object.entries(serverConfigRecord(headers)).filter(
      ([field]) =>
        input.auth === "header" || field.toLowerCase() !== "authorization",
    ),
  );
  if (
    input.type === "http" &&
    input.auth === "header" &&
    !Object.keys(authHeaders).some(
      (field) => field.toLowerCase() === "authorization",
    )
  ) {
    throw new Error(
      "Header authentication needs an existing Authorization header.",
    );
  }
  const updated =
    input.type === "http"
      ? {
          ...preserved,
          url: input.url,
          ...(Object.keys(authHeaders).length ? { headers: authHeaders } : {}),
          ...(input.auth && input.auth !== "header"
            ? { auth: input.auth }
            : {}),
        }
      : {
          ...preserved,
          command: input.command,
          args: input.args,
          env: Object.fromEntries(
            Object.entries(input.env || {}).map(([key, value]) => [
              key,
              Object.hasOwn(existingEnv, key) && visibleEnv[key] === value
                ? existingEnv[key]
                : value,
            ]),
          ),
        };
  delete servers[originalName];
  resolveProfileEditorTarget(target.profile, target);
  await mcpApi(
    "/api/mcp/servers",
    {
      method: "PUT",
      body: JSON.stringify({ servers: { ...servers, [input.name]: updated } }),
    },
    target.profile,
    connection,
  );
}

export async function removeMcpServer(
  name: string,
  profile?: string,
): Promise<McpOperationResult> {
  try {
    if (isRemoteMode()) {
      await withDashboardMcpWrite(profile, (target, connection) =>
        mcpApi(
          `/api/mcp/servers/${encodeURIComponent(name)}`,
          {
            method: "DELETE",
          },
          target.profile,
          connection,
        ),
      );
      return { success: true };
    }
    writeConfig(removeMcpServerFromConfig(readConfig(profile), name), profile);
    return { success: true };
  } catch (err) {
    return {
      success: false,
      error: (err as Error).message || "Failed to remove MCP server.",
    };
  }
}

export async function setMcpServerEnabled(
  name: string,
  enabled: boolean,
  profile?: string,
): Promise<McpOperationResult> {
  try {
    if (isRemoteMode()) {
      await withDashboardMcpWrite(profile, (target, connection) =>
        mcpApi(
          `/api/mcp/servers/${encodeURIComponent(name)}/enabled`,
          { method: "PUT", body: JSON.stringify({ enabled }) },
          target.profile,
          connection,
        ),
      );
      return { success: true };
    }
    writeConfig(
      setMcpServerEnabledInConfig(readConfig(profile), name, enabled),
      profile,
    );
    return { success: true };
  } catch (err) {
    return {
      success: false,
      error: (err as Error).message || "Failed to update MCP server.",
    };
  }
}

export async function testMcpServer(
  name: string,
  profile?: string,
): Promise<McpOperationResult> {
  try {
    if (!isRemoteMode()) {
      const result = await runHermesMcpCli(["test", name], profile);
      return {
        success: true,
        tools: parseMcpTestTools(result.stdout),
      };
    }

    const data = await mcpApi<{
      ok?: boolean;
      error?: string;
      tools?: Array<{ name: string; description: string }>;
    }>(
      `/api/mcp/servers/${encodeURIComponent(name)}/test`,
      { method: "POST" },
      profile,
    );
    return {
      success: data.ok !== false,
      error: data.error,
      tools: data.tools || [],
    };
  } catch (err) {
    if (isNotFoundError(err)) {
      return { success: false, error: unsupportedMcpApiMessage("test") };
    }
    return {
      success: false,
      error: (err as Error).message || "Failed to test MCP server.",
    };
  }
}

export async function listMcpCatalog(profile?: string): Promise<{
  entries: McpCatalogEntry[];
  diagnostics: unknown[];
  error?: string;
}> {
  try {
    if (!isRemoteMode()) {
      const result = await runHermesMcpCli(["catalog"], profile);
      return {
        entries: parseCatalogOutput(result.stdout),
        diagnostics: result.stderr.trim() ? [result.stderr.trim()] : [],
      };
    }

    const data = await mcpApi<{
      entries?: Array<Record<string, unknown>>;
      diagnostics?: unknown[];
    }>("/api/mcp/catalog", {}, profile);
    return {
      entries: (data.entries || []).map((entry) => ({
        name: String(entry.name || ""),
        description: String(entry.description || ""),
        source: String(entry.source || ""),
        transport:
          entry.transport === "stdio" || entry.transport === "http"
            ? entry.transport
            : "unknown",
        authType: String(entry.auth_type || "none"),
        requiredEnv: Array.isArray(entry.required_env)
          ? entry.required_env.map((env) => {
              const item = env as Record<string, unknown>;
              return {
                name: String(item.name || ""),
                prompt: String(item.prompt || ""),
                required: item.required !== false,
              };
            })
          : [],
        needsInstall: Boolean(entry.needs_install),
        installed: Boolean(entry.installed),
        enabled: Boolean(entry.enabled),
      })),
      diagnostics: data.diagnostics || [],
    };
  } catch (err) {
    if (isNotFoundError(err)) {
      return {
        entries: [],
        diagnostics: [],
        error: unsupportedMcpApiMessage("catalog"),
      };
    }
    return {
      entries: [],
      diagnostics: [],
      error: (err as Error).message || "MCP catalog is unavailable.",
    };
  }
}

export async function installMcpCatalogEntry(
  name: string,
  env: Record<string, string> = {},
  profile?: string,
): Promise<McpOperationResult> {
  try {
    if (!isRemoteMode()) {
      await runHermesMcpCli(["install", name], profile);
      return { success: true };
    }

    const data = await withDashboardMcpWrite(profile, (target, connection) =>
      mcpApi<{
        ok?: boolean;
        background?: boolean;
        action?: string;
      }>(
        "/api/mcp/catalog/install",
        {
          method: "POST",
          body: JSON.stringify({ name, env, enable: true }),
        },
        target.profile,
        connection,
      ),
    );
    return {
      success: data.ok !== false,
      background: Boolean(data.background),
      action: data.action,
    };
  } catch (err) {
    if (isNotFoundError(err)) {
      return { success: false, error: unsupportedMcpApiMessage("install") };
    }
    return {
      success: false,
      error: (err as Error).message || "Failed to install MCP server.",
    };
  }
}
