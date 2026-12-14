import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ConnectionConfig, ConnectionRecord } from "./config";
import { providerTargetRevision } from "./provider-request-target";
import type { SshConfig } from "./ssh-tunnel";

// Bind SSH sessions, credentials and command multiplexing to a single
// machine + identity. A key replaced at the same path invalidates the old
// transport without reading or hashing its contents.
export function sshMachineKey(config: SshConfig): string {
  const path = config.keyPath?.trim() || join(homedir(), ".ssh", "id_rsa");
  let identity: number[] | undefined;
  try {
    const file = statSync(path);
    identity = [file.dev, file.ino, file.size, file.mtimeMs, file.ctimeMs];
  } catch {
    // Readiness and admission report missing/unreadable keys.
  }
  return createHash("sha256")
    .update(
      JSON.stringify([
        config.host,
        config.port || 22,
        config.username,
        path,
        config.dockerContainerName || "",
        identity,
      ]),
    )
    .digest("hex");
}

/** Capture selection before preparing a gateway. Office and Agent updates also
 * pin the exact forward before they read a credential or attempt cleanup. */
export function captureSelectedSsh(
  config: ConnectionConfig,
  selected: () => Pick<ConnectionRecord, "connectionId" | "config">,
  generation: () => number,
): {
  connectionId: string;
  check: () => void;
  bindTunnel: () => void;
  ownsTunnel: () => boolean;
} {
  const { connectionId } = selected();
  const revision = providerTargetRevision(config);
  const identity = sshMachineKey(config.ssh);
  let bound: number | undefined;
  const ownsTunnel = (): boolean => !!bound && generation() === bound;
  const check = (): void => {
    const current = selected();
    if (
      current.connectionId !== connectionId ||
      current.config.mode !== "ssh" ||
      providerTargetRevision(current.config) !== revision ||
      sshMachineKey(current.config.ssh) !== identity ||
      (bound !== undefined && !ownsTunnel())
    )
      throw new Error("SSH connection changed. Reconnect this machine.");
  };
  check();
  return {
    connectionId,
    check,
    bindTunnel: () => {
      // A superseded launch must not claim the replacement for cleanup.
      check();
      bound = generation();
      check();
    },
    ownsTunnel,
  };
}
