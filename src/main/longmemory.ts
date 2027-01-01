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
  if (!trimmed)
    throw new Error(`LongMemory: ${label} must be a non-empty string`);
  return trimmed;
}

function isLongMemoryModule(value: unknown): value is LongMemoryModule {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { createMemory?: unknown }).createMemory === "function"
  );
}

async function loadLongMemory(
  loader?: ModuleLoader,
): Promise<LongMemoryModule> {
  let loaded: unknown;
  try {
    loaded = await (loader ? loader() : import("longmemory"));
  } catch (err) {
    throw new Error(
      `LongMemory is an optional integration and could not be loaded (${(err as Error).message}). It is only imported when a caller opts in; install it explicitly with "npm install longmemory" if your install omitted optional dependencies.`,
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
          () =>
            reject(
              new Error(`LongMemory ${label} timed out after ${timeoutMs}ms`),
            ),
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
 * Open a LongMemory client. The optional `longmemory` package may be present
 * as an optional dependency, but none of it is imported or used until a caller
 * opts in here.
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
    throw new Error(
      "LongMemory: timeoutMs must be a positive number of milliseconds",
    );
  }

  const mod = await loadLongMemory(options.loadModule);
  const opening = Promise.resolve().then(() =>
    createOptions ? mod.createMemory(createOptions) : mod.createMemory(),
  );
  let handle: LongMemoryHandle;
  try {
    handle = await withTimeout("open", timeoutMs, () => opening);
  } catch (err) {
    // Promise.race does not cancel the open. If it finishes after the timeout,
    // close the late handle so a slow open never leaves an unowned store.
    void opening.then((late) => late.close()).catch(() => {});
    throw err;
  }

  let closed = false;
  let closePromise: Promise<void> | undefined;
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
      closed = true;
      if (!closePromise) {
        closePromise = (async () => {
          try {
            await handle.close();
          } catch (err) {
            // A failed close leaves the handle open; let the next call retry.
            closePromise = undefined;
            throw err;
          }
        })();
      }
      // Share the pending close even when this particular wait times out. The
      // client stays closed and a later close() still awaits the same work.
      const pending = closePromise;
      await withTimeout("close", timeoutMs, () => pending);
    },
  };
}
