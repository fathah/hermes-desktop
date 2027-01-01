import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { defaultLongMemoryDbPath, openLongMemory } from "./longmemory";

interface FakeHandle {
  ingest: ReturnType<typeof vi.fn>;
  recall: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
}

const requireFromHere = createRequire(import.meta.url);

function resolveInstalledLongMemory(): string | null {
  try {
    return requireFromHere.resolve("longmemory");
  } catch {
    return null;
  }
}

const installedLongMemory = resolveInstalledLongMemory();

function nativeSqliteAvailable(): boolean {
  if (!installedLongMemory) return false;
  try {
    const Database = createRequire(installedLongMemory)("better-sqlite3") as {
      new (path: string): { close(): void };
    };
    new Database(":memory:").close();
    return true;
  } catch {
    return false;
  }
}

const installedNativeSqlite = nativeSqliteAvailable();

async function loadInstalledLongMemory(): Promise<unknown> {
  if (!installedLongMemory) return null;
  return import(pathToFileURL(installedLongMemory).href);
}

function recalledText(result: unknown): string[] {
  const items = (
    result as { items?: Array<{ node?: { content?: { raw?: string } } }> }
  ).items;
  return (items ?? []).flatMap((item) => {
    const raw = item.node?.content?.raw;
    return raw ? [raw] : [];
  });
}

function fakeModule(): {
  module: { createMemory: ReturnType<typeof vi.fn> };
  handle: FakeHandle;
} {
  const handle: FakeHandle = {
    ingest: vi.fn().mockResolvedValue({ ok: true }),
    recall: vi.fn().mockResolvedValue({ results: [] }),
    close: vi.fn().mockResolvedValue(undefined),
  };
  const createMemory = vi.fn().mockResolvedValue(handle);
  return { module: { createMemory }, handle };
}

describe("openLongMemory", () => {
  it("validates input before touching the optional dependency", async () => {
    const loadModule = vi.fn();
    await expect(openLongMemory({ userId: "  ", loadModule })).rejects.toThrow(
      /userId/,
    );
    await expect(
      openLongMemory({ userId: "alice", store: "sqlite", loadModule }),
    ).rejects.toThrow(/dbPath/);
    await expect(
      openLongMemory({
        userId: "alice",
        store: "sqlite",
        dbPath: "/tmp/longmemory.db",
        loadModule,
      }),
    ).rejects.toThrow(/tenantId/);
    await expect(
      openLongMemory({ userId: "alice", timeoutMs: 0, loadModule }),
    ).rejects.toThrow(/timeoutMs/);
    await expect(
      openLongMemory({
        userId: "alice",
        store: "postgres" as never,
        loadModule,
      }),
    ).rejects.toThrow(/unsupported store/);
    expect(loadModule).not.toHaveBeenCalled();
  });

  it("treats an explicit in-memory store like the default", async () => {
    const { module } = fakeModule();
    await openLongMemory({
      userId: "alice",
      store: "memory",
      loadModule: async () => module,
    });

    expect(module.createMemory).toHaveBeenCalledWith();
  });

  it("opens the in-memory store with no options and scopes ingest/recall to the user", async () => {
    const { module, handle } = fakeModule();
    const client = await openLongMemory({
      userId: "alice",
      loadModule: async () => module,
    });

    expect(module.createMemory).toHaveBeenCalledWith();

    await client.ingest("I prefer TypeScript");
    expect(handle.ingest).toHaveBeenCalledWith({
      user_id: "alice",
      text: "I prefer TypeScript",
    });

    await client.recall("What language?");
    expect(handle.recall).toHaveBeenCalledWith({
      text: "What language?",
      mode: "strict",
    });

    await client.close();
    expect(handle.close).toHaveBeenCalledTimes(1);
  });

  it("passes the persistent sqlite options through", async () => {
    const { module } = fakeModule();
    await openLongMemory({
      userId: "alice",
      store: "sqlite",
      dbPath: "./longmemory.db",
      tenantId: "acme",
      loadModule: async () => module,
    });

    expect(module.createMemory).toHaveBeenCalledWith({
      store: "sqlite",
      db_path: "./longmemory.db",
      tenant_id: "acme",
      user_id: "alice",
    });
  });

  it("rejects blank ingest and recall text without calling the service", async () => {
    const { module, handle } = fakeModule();
    const client = await openLongMemory({
      userId: "alice",
      loadModule: async () => module,
    });

    await expect(client.ingest("   ")).rejects.toThrow(/text/);
    await expect(client.recall("")).rejects.toThrow(/text/);
    expect(handle.ingest).not.toHaveBeenCalled();
    expect(handle.recall).not.toHaveBeenCalled();
  });

  it("closes idempotently and refuses use after close", async () => {
    const { module, handle } = fakeModule();
    const client = await openLongMemory({
      userId: "alice",
      loadModule: async () => module,
    });

    await client.close();
    await client.close();
    expect(handle.close).toHaveBeenCalledTimes(1);
    await expect(client.recall("anything")).rejects.toThrow(/closed/);
  });

  it("propagates ingest failures from the service", async () => {
    const { module, handle } = fakeModule();
    handle.ingest.mockRejectedValue(new Error("store unavailable"));
    const client = await openLongMemory({
      userId: "alice",
      loadModule: async () => module,
    });

    await expect(client.ingest("note")).rejects.toThrow("store unavailable");
  });

  it("retries close after a failed close", async () => {
    const { module, handle } = fakeModule();
    handle.close.mockRejectedValueOnce(new Error("disk busy"));
    const client = await openLongMemory({
      userId: "alice",
      loadModule: async () => module,
    });

    await expect(client.close()).rejects.toThrow("disk busy");
    await client.close();
    expect(handle.close).toHaveBeenCalledTimes(2);
  });

  it("reports a timeout without hanging", async () => {
    const { module, handle } = fakeModule();
    handle.recall.mockImplementation(() => new Promise(() => {}));
    const client = await openLongMemory({
      userId: "alice",
      timeoutMs: 20,
      loadModule: async () => module,
    });

    await expect(client.recall("slow")).rejects.toThrow(/timed out after 20ms/);
  });

  it("closes a handle that arrives after the open timeout", async () => {
    const handle: FakeHandle = {
      ingest: vi.fn(),
      recall: vi.fn(),
      close: vi.fn().mockResolvedValue(undefined),
    };
    let finishOpen: ((value: FakeHandle) => void) | undefined;
    const createMemory = vi.fn(
      () =>
        new Promise<FakeHandle>((resolve) => {
          finishOpen = resolve;
        }),
    );

    await expect(
      openLongMemory({
        userId: "alice",
        timeoutMs: 20,
        loadModule: async () => ({ createMemory }),
      }),
    ).rejects.toThrow(/open timed out after 20ms/);

    finishOpen?.(handle);
    await vi.waitFor(() => expect(handle.close).toHaveBeenCalledTimes(1));
  });

  it("shares a pending close and stays closed after a close timeout", async () => {
    const { module, handle } = fakeModule();
    let finishClose: (() => void) | undefined;
    handle.close.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishClose = resolve;
        }),
    );
    const client = await openLongMemory({
      userId: "alice",
      timeoutMs: 20,
      loadModule: async () => module,
    });

    await expect(client.close()).rejects.toThrow(/close timed out after 20ms/);
    await expect(client.ingest("after timeout")).rejects.toThrow(/closed/);

    const secondClose = client.close();
    expect(handle.close).toHaveBeenCalledTimes(1);
    finishClose?.();
    await secondClose;
  });

  it("explains how to opt in when the optional package is missing", async () => {
    await expect(
      openLongMemory({
        userId: "alice",
        loadModule: async () => {
          throw new Error("Cannot find package 'longmemory'");
        },
      }),
    ).rejects.toThrow(/npm install longmemory/);
  });

  it("rejects a module that does not export createMemory", async () => {
    await expect(
      openLongMemory({ userId: "alice", loadModule: async () => ({}) }),
    ).rejects.toThrow(/createMemory/);
  });

  it("places the default database inside the profile's memories folder", () => {
    expect(defaultLongMemoryDbPath()).toMatch(/memories[\\/]longmemory\.db$/);
    expect(defaultLongMemoryDbPath("default")).toMatch(
      /memories[\\/]longmemory\.db$/,
    );
  });
});

describe("installed longmemory package", () => {
  it.skipIf(!installedLongMemory)(
    "writes and recalls a note through the real createMemory",
    async () => {
      const real = await loadInstalledLongMemory();
      const client = await openLongMemory({
        userId: "alice",
        loadModule: async () => real,
      });

      try {
        await client.ingest("I prefer TypeScript for backend services");
        const result = await client.recall("What language does Alice prefer?");
        expect(recalledText(result)).toContain(
          "I prefer TypeScript for backend services",
        );
      } finally {
        await client.close();
      }
    },
  );

  it.skipIf(!installedLongMemory || !installedNativeSqlite)(
    "persists sqlite notes across reopen and keeps users separate",
    async () => {
      const real = await loadInstalledLongMemory();
      const dir = mkdtempSync(join(tmpdir(), "hermes-longmemory-"));
      const dbPath = join(dir, "longmemory.db");
      const note = "I prefer TypeScript for backend services";

      try {
        const alice = await openLongMemory({
          userId: "alice",
          store: "sqlite",
          dbPath,
          tenantId: "acme",
          loadModule: async () => real,
        });
        await alice.ingest(note);
        await alice.close();

        const reopened = await openLongMemory({
          userId: "alice",
          store: "sqlite",
          dbPath,
          tenantId: "acme",
          loadModule: async () => real,
        });
        const persisted = await reopened.recall(
          "What language does Alice prefer?",
        );
        expect(recalledText(persisted)).toContain(note);
        await reopened.close();

        const bob = await openLongMemory({
          userId: "bob",
          store: "sqlite",
          dbPath,
          tenantId: "acme",
          loadModule: async () => real,
        });
        const bobResult = await bob.recall("What language does Alice prefer?");
        expect(recalledText(bobResult)).toHaveLength(0);
        await bob.close();
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
