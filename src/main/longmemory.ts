import { join } from "path";
import { profileHome } from "./utils";

const DEFAULT_TIMEOUT_MS = 30_000;

export type LongMemoryStore = "memory" | "sqlite";

/** The only `createMemory` option keys verified against longmemory@2.1.6. */
interface SqliteCreateOptions {
  store: "sqlite";
  db_path: string;
  tenant_id: string;
  user_id: string;
}

interface LongMemoryHandle {
  ingest(input: { user_id: string; text: string }): Promise<unknown>;
  recall(input: { text: string; mode: "strict" }): Promise<unknown>;
  close(): Promise<unknown>;
}

interface LongMemoryModule {
  createMemory(options?: SqliteCreateOptions): Promise<LongMemoryHandle>;
}

/** Test seam: production callers omit this so the optional package loads lazily. */
type ModuleLoader = () => Promise<unknown>;

export interface LongMemoryClient {
  ingest(text: string): Promise<unknown>;
  recall(text: string): Promise<unknown>;
  close(): Promise<void>;
}

export interface LongMemoryOpenOptions {
  /** Memory owner; every ingest/recall is scoped to this user. */
  userId: string;
  /** Defaults to the in-memory store, which is discarded when the client closes. */
  store?: LongMemoryStore;
  /** Required for `sqlite`; ignored for the in-memory store. */
  dbPath?: string;
  /** Required for `sqlite`; ignored for the in-memory store. */
  tenantId?: string;
  timeoutMs?: number;
  loadModule?: ModuleLoader;
}

function requireNonEmpty(label: string, value: string | undefined): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed) throw new Error(`LongMemory: ${label} must be a non-empty string`);
  return trimmed;
}

function isLongMemoryModule(value: unknown): value is LongMemoryModule {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { createMemory?: unknown }).createMemory === "function"
  );
}

async function loadLongMemory(loader?: ModuleLoader): Promise<LongMemoryModule> {
  let loaded: unknown;
  try {
    loaded = await (loader ? loader() : import("longmemory"));
  } catch (err) {
    throw new Error(
      `LongMemory is an optional integration and could not be loaded (${(err as Error).message}). Install it explicitly with "npm install longmemory"; Hermes Desktop never installs it for you.`,
    );
  }
  if (!isLongMemoryModule(loaded)) {
    throw new Error(
      "Installed longmemory package does not export createMemory; upgrade it to a verified release (longmemory@2.1.6).",
    );
  }
  return loaded;
}

async function withTimeout<T>(
  label: string,
  timeoutMs: number,
  run: () => Promise<T>,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      run(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`LongMemory ${label} timed out after ${timeoutMs}ms`)),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** Default place for an opt-in persistent store inside the selected profile. */
export function defaultLongMemoryDbPath(profile?: string): string {
  return join(profileHome(profile), "memories", "longmemory.db");
}

/**
 * Open a LongMemory client. Nothing from the optional `longmemory` package is
 * loaded until a caller opts in here.
 *
 * @lat: [[external-memory-providers#External memory providers]]
 */
export async function openLongMemory(
  options: LongMemoryOpenOptions,
): Promise<LongMemoryClient> {
  const userId = requireNonEmpty("userId", options.userId);
  if (
    options.store !== undefined &&
    options.store !== "memory" &&
    options.store !== "sqlite"
  ) {
    // Never silently fall back to the in-memory store when persistence was asked for.
    throw new Error(`LongMemory: unsupported store "${String(options.store)}"`);
  }
  let createOptions: SqliteCreateOptions | undefined;
  if (options.store === "sqlite") {
    createOptions = {
      store: "sqlite",
      db_path: requireNonEmpty("dbPath", options.dbPath),
      tenant_id: requireNonEmpty("tenantId", options.tenantId),
      user_id: userId,
    };
  }
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error("LongMemory: timeoutMs must be a positive number of milliseconds");
  }

  const mod = await loadLongMemory(options.loadModule);
  const handle = await withTimeout("open", timeoutMs, () =>
    createOptions ? mod.createMemory(createOptions) : mod.createMemory(),
  );

  let closed = false;
  const ensureOpen = (): void => {
    if (closed) throw new Error("LongMemory client is closed");
  };

  return {
    async ingest(text) {
      ensureOpen();
      const value = requireNonEmpty("text", text);
      return withTimeout("ingest", timeoutMs, () =>
        handle.ingest({ user_id: userId, text: value }),
      );
    },
    async recall(text) {
      ensureOpen();
      const value = requireNonEmpty("text", text);
      return withTimeout("recall", timeoutMs, () =>
        handle.recall({ text: value, mode: "strict" }),
      );
    },
    async close() {
      if (closed) return;
      closed = true;
      try {
        await withTimeout("close", timeoutMs, () => handle.close());
      } catch (err) {
        // Let the caller retry a failed close instead of leaking the handle.
        closed = false;
        throw err;
      }
    },
  };
}
