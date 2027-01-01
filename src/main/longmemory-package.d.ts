// Ambient fallback for the optional `longmemory` dependency. Keeping a
// declaration here lets `import("longmemory")` typecheck even when optional
// installs are omitted; the runtime loader still validates the real module and
// reports a helpful error when the package is absent.
declare module "longmemory" {
  export interface LongMemoryCreateOptions {
    store?: "memory" | "sqlite";
    db_path?: string;
    tenant_id?: string;
    user_id?: string;
  }

  export function createMemory(options?: LongMemoryCreateOptions): unknown;
}
