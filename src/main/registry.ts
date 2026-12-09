import { existsSync, readFileSync, readdirSync } from "fs";
import { join } from "path";
import { profileHome, safeWriteFile } from "./utils";
import { installSkill, listInstalledSkills } from "./skills";
import { createProfile } from "./profiles";
import { writeSoul } from "./soul";
import { listMcpServers } from "./installer";
import { registrySnapshot, REGISTRY_COMMIT } from "./registry-integrity";
import {
  isLegacyMiniMaxTextModel,
  miniMaxRegistryModels,
} from "./minimax-models";
import { localizeDefinition } from "../shared/i18n/definitions";
import type {
  RegistryKind,
  RegistryItem,
  RegistryCatalog,
  InstalledRegistry,
  RegistryDetail,
  RegistryDetailRow,
  ModelRegistry,
} from "../shared/registry";

export type {
  RegistryKind,
  RegistryItem,
  RegistryCatalog,
} from "../shared/registry";

/**
 * The "Discover" marketplace reads its catalog from a public GitHub repo:
 *   https://github.com/hermesonehq/hermes-registry
 *
 * `index.json` is a flat list of entries, each with a `type`
 * (agent|mcp|skill|workflow) and a `path` to its folder in the repo. "Set up"
 * actions download the entry's files into the active profile.
 */
const REGISTRY_REPO = "fathah/hermes-registry";
const REGISTRY_BRANCH = REGISTRY_COMMIT;
const REGISTRY_REPO_BASE = `https://github.com/${REGISTRY_REPO}/tree/${REGISTRY_BRANCH}`;
// Icons are served by the registry web service (from its DB), not raw GitHub —
// e.g. https://registry.hermesone.org/registry-icon/mcp/aws/icon.svg.
const REGISTRY_ICON_BASE = "https://registry.hermesone.org/registry-icon";

/** index.json entry shape. */
interface IndexEntry {
  id: string;
  type: "agent" | "mcp" | "skill" | "workflow";
  category?: string;
  name: string;
  version?: string;
  description?: string;
  tags?: string[];
  author?: string | { name?: string };
  license?: string;
  platforms?: string[];
  path?: string;
  /** Repo-relative path to the entry's icon, e.g. "mcp/ableton/icon.svg". */
  icon?: string;
}

/** Per-entry manifest.json (mcp / agent / workflow). */
interface EntryManifest {
  description?: string;
  // Matches the engine's accepted transports. "sse" must be preserved in the
  // written config — the engine only selects its SSE client when it sees it.
  transport?: "stdio" | "http" | "sse";
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  permissions?: string[];
  entry?: string;
  requires?: string[];
  model?: string;
  tools?: string[];
  license?: string;
  compatibility?: { hermes?: string; desktop?: string } | null;
}

const TYPE_TO_KIND: Record<IndexEntry["type"], RegistryKind> = {
  skill: "skills",
  mcp: "mcps",
  agent: "agents",
  workflow: "workflows",
};

const EMPTY_CATALOG: RegistryCatalog = {
  skills: [],
  mcps: [],
  agents: [],
  workflows: [],
};

// Short-lived cache so flipping between Discover sub-tabs doesn't refetch.
// Covers the raw.githubusercontent fetches (index + models), which are
// CDN-backed and not subject to the api.github.com rate limit — so this stays
// short to keep the catalog/model list fresh. The rate-limited git-tree fetch
// caches separately for far longer (see TREE_CACHE_TTL_MS).
let cache: { at: number; data: RegistryCatalog } | null = null;
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 min

function authorName(author: IndexEntry["author"]): string | undefined {
  if (!author) return undefined;
  return typeof author === "string" ? author : author.name;
}

function toItem(e: IndexEntry): RegistryItem {
  return {
    id: e.id,
    name: e.name || e.id,
    description: e.description || "",
    author: authorName(e.author),
    category: e.category,
    tags: e.tags,
    version: e.version,
    license: e.license,
    platforms: e.platforms,
    path: e.path,
    homepage: e.path ? `${REGISTRY_REPO_BASE}/${e.path}` : undefined,
    // Resolve the repo-relative icon path to the registry service's icon URL,
    // loaded as an <img> on a white tile — see the registry web UI's EntryIcon.
    icon: e.icon ? `${REGISTRY_ICON_BASE}/${e.icon}` : undefined,
  };
}

/**
 * Fetch and normalise the community catalog. Network/parse failures resolve to
 * an empty catalog (with `error` set) rather than throwing, so the screen can
 * render an empty state instead of crashing.
 */
export async function fetchRegistry(
  force = false,
): Promise<RegistryCatalog & { error?: string }> {
  if (!force && cache && Date.now() - cache.at < CACHE_TTL_MS) {
    return cache.data;
  }
  try {
    const raw = JSON.parse(await registrySnapshot.readText("index.json")) as {
      entries?: IndexEntry[];
    };
    const data: RegistryCatalog = {
      skills: [],
      mcps: [],
      agents: [],
      workflows: [],
    };
    for (const entry of raw.entries ?? []) {
      const kind = TYPE_TO_KIND[entry.type];
      if (kind && entry.id) data[kind].push(toItem(entry));
    }
    cache = { at: Date.now(), data };
    return data;
  } catch (err) {
    return {
      ...EMPTY_CATALOG,
      error:
        err instanceof Error
          ? err.message
          : localizeDefinition("Failed to load registry"),
    };
  }
}

// Short-lived cache for the model catalog (models.json).
let modelCache: { at: number; data: ModelRegistry } | null = null;

/**
 * Fetch the curated model catalog (models.json) from the registry. Network /
 * parse failures resolve to an empty provider list (with `error` set) so the
 * Models screen can render a graceful empty state.
 */
export async function fetchModelRegistry(
  force = false,
): Promise<ModelRegistry> {
  if (!force && modelCache && Date.now() - modelCache.at < CACHE_TTL_MS) {
    return modelCache.data;
  }
  try {
    const raw = JSON.parse(
      await registrySnapshot.readText("models.json"),
    ) as ModelRegistry;
    const data: ModelRegistry = {
      schemaVersion: raw.schemaVersion,
      generated: raw.generated,
      providerCount: raw.providerCount,
      modelCount: raw.modelCount,
      // @lat: [[provider-setup#Provider setup#MiniMax text model choices]]
      // Refresh MiniMax's own choices after integrity verification. Other
      // providers' verified route entries remain intact.
      providers: (Array.isArray(raw.providers) ? raw.providers : []).map(
        (provider) => {
          if (
            !["minimax", "minimax-cn", "minimax-oauth"].includes(provider.id)
          ) {
            return provider;
          }
          const models = miniMaxRegistryModels(provider.id === "minimax-oauth");
          return {
            ...provider,
            models: [
              ...models,
              ...provider.models.filter(
                ({ name }) =>
                  !isLegacyMiniMaxTextModel(name) &&
                  !/^MiniMax-M3(?:\.1-Flash)?$/i.test(name) &&
                  !models.some(
                    (model) => model.name.toLowerCase() === name.toLowerCase(),
                  ),
              ),
            ],
          };
        },
      ),
    };
    data.modelCount = data.providers.reduce(
      (count, provider) => count + provider.models.length,
      0,
    );
    modelCache = { at: Date.now(), data };
    return data;
  } catch (err) {
    return {
      providers: [],
      error:
        err instanceof Error
          ? err.message
          : localizeDefinition("Failed to load models"),
    };
  }
}

/**
 * Names already present in the active profile, per kind, so the UI can mark
 * catalog items as "Installed".
 */
export function listInstalledRegistry(profile?: string): InstalledRegistry {
  let skills: string[] = [];
  let mcps: string[] = [];
  let workflows: string[] = [];
  try {
    skills = listInstalledSkills(profile).map((s) => s.name);
  } catch {
    /* ignore */
  }
  try {
    mcps = listMcpServers(profile).map((s) => s.name);
  } catch {
    /* ignore */
  }
  try {
    const dir = join(profileHome(profile), "workflows");
    if (existsSync(dir)) {
      // Workflows install as either <id>.<ext> files or <id>/ folders.
      workflows = readdirSync(dir).map((f) =>
        f.replace(/\.(js|mjs|ts|json)$/, ""),
      );
    }
  } catch {
    /* ignore */
  }
  return { skills, mcps, workflows };
}

export interface InstallResult {
  success: boolean;
  error?: string;
}

async function tryFetchText(path: string): Promise<string> {
  return (await registrySnapshot.readOptionalText(path)) || "";
}

/** Build a structured spec (lead + labeled rows) from an entry's manifest. */
function buildSpec(
  kind: RegistryKind,
  item: RegistryItem,
  m: EntryManifest | null,
): RegistryDetail {
  const rows: RegistryDetailRow[] = [];

  if (kind === "mcps" && m) {
    rows.push({
      label: localizeDefinition("Transport"),
      value: m.transport || (m.url ? "http" : "stdio"),
    });
    if (m.url) rows.push({ label: "URL", value: m.url, mono: true });
    if (m.command) {
      rows.push({
        label: localizeDefinition("Command"),
        value: [m.command, ...(m.args ?? [])].join(" "),
        mono: true,
      });
    }
    if (m.env && Object.keys(m.env).length) {
      rows.push({
        label: localizeDefinition("Environment"),
        chips: Object.keys(m.env),
      });
    }
    if (m.permissions?.length) {
      rows.push({
        label: localizeDefinition("Permissions"),
        chips: m.permissions,
      });
    }
  } else if (kind === "agents" && m) {
    if (m.model)
      rows.push({
        label: localizeDefinition("Model"),
        value: m.model,
        mono: true,
      });
    if (m.tools?.length)
      rows.push({ label: localizeDefinition("Tools"), chips: m.tools });
  } else if (kind === "workflows" && m) {
    if (m.entry)
      rows.push({
        label: localizeDefinition("Entry"),
        value: m.entry,
        mono: true,
      });
    if (m.requires?.length)
      rows.push({ label: localizeDefinition("Requires"), chips: m.requires });
  }

  if (item.category)
    rows.push({ label: localizeDefinition("Category"), value: item.category });
  if (item.platforms?.length) {
    rows.push({
      label: localizeDefinition("Platforms"),
      chips: item.platforms,
    });
  }
  if (item.tags?.length)
    rows.push({ label: localizeDefinition("Tags"), chips: item.tags });
  const license = m?.license || item.license;
  if (license)
    rows.push({ label: localizeDefinition("License"), value: license });
  if (item.author)
    rows.push({ label: localizeDefinition("Author"), value: item.author });
  if (item.version)
    rows.push({ label: localizeDefinition("Version"), value: item.version });
  const compat = m?.compatibility;
  if (compat?.hermes) {
    rows.push({
      label: localizeDefinition("Requires Hermes"),
      value: compat.hermes,
      mono: true,
    });
  }

  return { description: m?.description || item.description || "", rows };
}

/**
 * Detail for an item's modal. For skills, the prose doc (SKILL.md/README) is
 * the content. For mcp/agent/workflow we always build the structured spec from
 * the manifest and attach a prose doc (AGENT.md/README) as extra context when
 * present — so the modal is never just a one-line description.
 */
export async function fetchRegistryDetail(
  kind: RegistryKind,
  item: RegistryItem,
): Promise<RegistryDetail> {
  if (!item.path) return { description: item.description || "" };

  if (kind === "skills") {
    for (const file of ["SKILL.md", "README.md"]) {
      const text = await tryFetchText(`${item.path}/${file}`);
      if (text) return { markdown: text };
    }
    return { description: item.description || "" };
  }

  const m = await fetchManifest(item.path);
  const detail = buildSpec(kind, item, m);
  const docFile = kind === "agents" ? "AGENT.md" : "README.md";
  const doc = await tryFetchText(`${item.path}/${docFile}`);
  if (doc) detail.markdown = doc;
  return detail;
}

async function fetchManifest(path: string): Promise<EntryManifest | null> {
  const text = await registrySnapshot.readOptionalText(`${path}/manifest.json`);
  return text === null ? null : (JSON.parse(text) as EntryManifest);
}

/** Verify the complete download before writing any selected entry files. */
async function downloadFolder(
  repoFolder: string,
  destDir: string,
): Promise<InstallResult> {
  const files = await registrySnapshot.readFolder(repoFolder);
  if (!files.length)
    return {
      success: false,
      error: localizeDefinition("No files found for this entry"),
    };
  for (const file of files)
    safeWriteFile(join(destDir, file.relativePath), file.bytes);
  return { success: true };
}

/** Quote a string for single-line YAML if it needs it. */
function yamlScalar(value: string): string {
  return /[:#{}[\],&*?|<>=!%@`"']/.test(value) || value.trim() !== value
    ? JSON.stringify(value)
    : value;
}

/**
 * Render one MCP server (from its manifest) as an indented YAML block, in the
 * exact shape the engine's config loader expects (see hermes-agent
 * `tools/mcp_tool.py`): a remote server is keyed by `url` (+ optional
 * `transport: sse` and `headers`); a local server by `command` (+ `args`,
 * `env`). The engine discriminates purely on the presence of `url`.
 */
function renderMcpYaml(id: string, m: EntryManifest): string {
  const lines: string[] = [`  ${id}:`];
  // Remote when the manifest carries a URL or declares an http/sse transport;
  // otherwise it's a stdio (subprocess) server.
  const remote = !!m.url || m.transport === "http" || m.transport === "sse";
  if (remote) {
    if (m.url) lines.push(`    url: ${yamlScalar(m.url)}`);
    // The engine only uses its SSE client when transport is explicitly "sse";
    // streamable-HTTP is the default, so we omit transport otherwise.
    if (m.transport === "sse") lines.push(`    transport: sse`);
    if (m.headers && Object.keys(m.headers).length) {
      lines.push(`    headers:`);
      for (const [k, v] of Object.entries(m.headers)) {
        lines.push(`      ${k}: ${yamlScalar(String(v))}`);
      }
    }
  } else {
    if (m.command) lines.push(`    command: ${yamlScalar(m.command)}`);
    if (m.args?.length) {
      lines.push(`    args:`);
      for (const a of m.args) lines.push(`      - ${yamlScalar(String(a))}`);
    }
    if (m.env && Object.keys(m.env).length) {
      lines.push(`    env:`);
      for (const [k, v] of Object.entries(m.env)) {
        lines.push(`      ${k}: ${yamlScalar(String(v))}`);
      }
    }
  }
  lines.push(`    enabled: true`);
  return lines.join("\n") + "\n";
}

/**
 * Add an MCP server entry under `mcp_servers:` in the profile's config.yaml.
 * Mirrors the regex-based reader in installer.ts — no YAML lib is available,
 * so we splice text directly.
 */
async function installMcp(
  item: RegistryItem,
  profile?: string,
): Promise<InstallResult> {
  if (!item.path)
    return {
      success: false,
      error: localizeDefinition("MCP entry has no path"),
    };
  const m = await fetchManifest(item.path);
  if (!m || (!m.url && !m.command)) {
    return {
      success: false,
      error: localizeDefinition("MCP manifest has no connection config"),
    };
  }

  const configPath = join(profileHome(profile), "config.yaml");
  let content = existsSync(configPath) ? readFileSync(configPath, "utf-8") : "";
  const block = renderMcpYaml(item.id, m);
  const sectionRe = /^mcp_servers:\s*\n/m;

  if (sectionRe.test(content)) {
    if (new RegExp(`^[ ]{2}${item.id}:\\s*$`, "m").test(content)) {
      return {
        success: false,
        error: localizeDefinition("Already configured"),
      };
    }
    content = content.replace(sectionRe, (mm) => mm + block);
  } else {
    if (content.length && !content.endsWith("\n")) content += "\n";
    content += `mcp_servers:\n${block}`;
  }

  try {
    safeWriteFile(configPath, content);
    return { success: true };
  } catch (err) {
    return {
      success: false,
      error:
        err instanceof Error
          ? err.message
          : localizeDefinition("Failed to write config"),
    };
  }
}

/** Download a registry skill's folder into <profile>/skills/<category>/<id>/. */
async function installRegistrySkill(
  item: RegistryItem,
  profile?: string,
): Promise<InstallResult> {
  if (!item.path)
    return {
      success: false,
      error: localizeDefinition("Skill entry has no path"),
    };
  const category = item.category || "uncategorized";
  const dest = join(profileHome(profile), "skills", category, item.id);
  return downloadFolder(item.path, dest);
}

/** Download a workflow's folder into <profile>/workflows/<id>/. */
async function installWorkflow(
  item: RegistryItem,
  profile?: string,
): Promise<InstallResult> {
  if (!item.path)
    return {
      success: false,
      error: localizeDefinition("Workflow entry has no path"),
    };
  const dest = join(profileHome(profile), "workflows", item.id);
  return downloadFolder(item.path, dest);
}

/**
 * Install a registry agent as a new profile. Cloning alone copies the default
 * persona, so the imported agent looked identical to default — the bug. We
 * fetch the agent's entry markdown (AGENT.md per the manifest) from the
 * registry and write it as the new profile's SOUL.md so the persona reflects
 * the published agent.
 */
async function installAgent(item: RegistryItem): Promise<InstallResult> {
  if (!item.path)
    return {
      success: false,
      error: localizeDefinition("Agent entry has no path"),
    };
  const manifest = await fetchManifest(item.path);
  const markdown = await registrySnapshot.readText(
    `${item.path}/${manifest?.entry || "AGENT.md"}`,
  );
  if (!markdown.trim())
    return {
      success: false,
      error: localizeDefinition("Agent persona is empty"),
    };
  const created = createProfile(item.id, "default");
  if (!created.success) return created;
  return writeSoul(markdown, item.id)
    ? { success: true }
    : {
        success: false,
        error: localizeDefinition("Failed to write agent persona (SOUL.md)"),
      };
}

/**
 * Install/"set up" a catalog item into the active profile.
 *   - skill    → download the entry folder into <profile>/skills/<category>/<id>/
 *                (bundled skills, which carry `source` and no `path`, install
 *                via `hermes skills install <source>`)
 *   - mcp      → append the manifest's server to config.yaml `mcp_servers:`
 *   - agent    → clone a profile named after the agent and set its SOUL.md
 *                from the agent's AGENT.md
 *   - workflow → download the entry folder into <profile>/workflows/<id>/
 */
export async function installRegistryItem(
  kind: RegistryKind,
  item: RegistryItem,
  profile?: string,
): Promise<InstallResult> {
  try {
    switch (kind) {
      case "skills":
        return item.path
          ? await installRegistrySkill(item, profile)
          : installSkill(item.source || item.id, profile);
      case "mcps":
        return await installMcp(item, profile);
      case "agents":
        return await installAgent(item);
      case "workflows":
        return await installWorkflow(item, profile);
      default:
        return {
          success: false,
          error: localizeDefinition("Unknown item kind"),
        };
    }
  } catch (err) {
    return {
      success: false,
      error:
        err instanceof Error
          ? err.message
          : localizeDefinition("Install failed"),
    };
  }
}
