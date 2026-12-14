import { ChildProcess, spawn } from "child_process";
import { homedir } from "os";
import { join } from "path";
import { existsSync } from "fs";
import net from "net";
import http from "http";
import { sshMachineKey } from "./ssh-identity";
import { buildSshControlOptions } from "./ssh-options";
import { stopDashboardProcess } from "./dashboard-process-stop";
import { HIDDEN_SUBPROCESS_OPTIONS } from "./process-options";

export interface SshConfig {
  host: string;
  port: number;
  username: string;
  keyPath: string;
  remotePort: number;
  localPort: number;
  dockerContainerName?: string;
}

// Named dashboards each own an independent foreground forward. The unnamed
// slot is reserved for selected-only gateway/Office compatibility callers.
interface TunnelSlot {
  generation: number;
  child?: ChildProcess;
  target: string;
  machine: string;
  port?: number;
  pending?: { key: string; promise: Promise<void> };
}
const slots = new Map<string, TunnelSlot>();
const stopping = new Set<Promise<boolean>>();
const temporary = new Set<ChildProcess>();
const reservedPorts = new Set<number>();
let nextGeneration = 0;
let shutdownStarted = false;

function stopOwnedChild(child: ChildProcess): Promise<boolean> {
  const pending = stopDashboardProcess(child).finally(() =>
    stopping.delete(pending),
  );
  stopping.add(pending);
  return pending;
}

/** Quit closes tunnel admission; an ordinary stop still permits a restart. */
export function beginSshTunnelShutdown(): void {
  shutdownStarted = true;
  for (const id of slots.keys()) stopSshTunnel(id);
  for (const child of temporary) stopOwnedChild(child);
  temporary.clear();
}

export async function drainSshTunnelShutdown(): Promise<void> {
  beginSshTunnelShutdown();
  const results = await Promise.all(stopping);
  if (results.includes(false))
    console.warn("[SHUTDOWN] SSH tunnel did not confirm termination.");
}

function assertTunnelAdmission(): void {
  if (shutdownStarted) throw new Error("Hermes Desktop is shutting down.");
}

function assertCurrent(owner: string, slot: TunnelSlot): void {
  assertTunnelAdmission();
  if (slots.get(owner) !== slot)
    throw new Error("SSH tunnel start was superseded by another target.");
}

export function getSshTunnelUrl(
  owner = "",
  expected?: SshConfig,
): string | null {
  const slot = slots.get(owner);
  if (!slot || (expected && slot.machine !== sshMachineKey(expected)))
    return null;
  const port = slot.port;
  return port ? `http://127.0.0.1:${port}` : null;
}

export function getSshTunnelGeneration(owner = ""): number {
  return slots.get(owner)?.generation ?? 0;
}

export function isSshTunnelActive(owner = ""): boolean {
  return !!slots.get(owner)?.port;
}

function checkHttpPath(
  port: number,
  path: "/health" | "/api/status",
  timeoutMs = 3000,
): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.request(
      `http://127.0.0.1:${port}${path}`,
      { method: "GET", timeout: timeoutMs },
      (res) => {
        const healthy = res.statusCode === 200;
        res.resume();
        resolve(healthy);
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

async function checkTunnelHealth(
  port: number,
  timeoutMs = 3000,
): Promise<boolean> {
  if (await checkHttpPath(port, "/health", timeoutMs)) return true;
  return checkHttpPath(port, "/api/status", timeoutMs);
}

export async function isSshTunnelHealthy(owner = ""): Promise<boolean> {
  const slot = slots.get(owner);
  return (
    !!slot?.port &&
    (await checkTunnelHealth(slot.port)) &&
    slots.get(owner) === slot
  );
}

// Reserve the port before closing the probe. Concurrent hosts often request
// the same preferred port, and SSH will not bind until after spawn.
function findFreePort(preferred: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = (port: number): void => {
      const server = net.createServer();
      server.on("error", (error) => {
        if (port) probe(0);
        else reject(error);
      });
      server.listen(port, "127.0.0.1", () => {
        const selected = (server.address() as net.AddressInfo).port;
        if (reservedPorts.has(selected)) {
          server.close(() => probe(0));
          return;
        }
        reservedPorts.add(selected);
        server.close(() => resolve(selected));
      });
    };
    probe(reservedPorts.has(preferred) ? 0 : preferred);
  });
}

function buildSshArgs(config: SshConfig, localPort: number): string[] {
  const keyPath = config.keyPath?.trim() || join(homedir(), ".ssh", "id_rsa");
  return [
    "-N",
    "-L",
    `${localPort}:127.0.0.1:${config.remotePort}`,
    "-p",
    String(config.port),
    "-i",
    keyPath,
    "-o",
    "IdentitiesOnly=yes",
    "-o",
    "StrictHostKeyChecking=accept-new",
    "-o",
    "BatchMode=yes",
    ...buildSshControlOptions(process.platform, { forTunnel: true }),
    "-o",
    "ExitOnForwardFailure=yes",
    "-o",
    "ServerAliveInterval=30",
    "-o",
    "ServerAliveCountMax=3",
    `${config.username}@${config.host}`,
  ];
}

function tunnelTargetKey(config: SshConfig): string {
  return [sshMachineKey(config), config.remotePort, config.localPort].join(":");
}

async function launch(
  config: SshConfig,
  owner: string,
  slot: TunnelSlot,
): Promise<void> {
  const keyPath = config.keyPath?.trim() || join(homedir(), ".ssh", "id_rsa");
  if (!existsSync(keyPath)) {
    throw new Error(`SSH private key file not found at: ${keyPath}`);
  }
  const port = await findFreePort(config.localPort || 18642);
  try {
    assertCurrent(owner, slot);
    if (slot.machine !== sshMachineKey(config))
      throw new Error("SSH credential changed during setup.");
    const child = spawn("ssh", buildSshArgs(config, port), {
      stdio: "ignore",
      detached: false,
      ...HIDDEN_SUBPROCESS_OPTIONS,
    });
    slot.child = child;
    let failure: Error | undefined;
    // Multiplexing is disabled for forwards. A dead child cannot own a
    // healthy-looking endpoint, even if another process acquired its port.
    const lost = (error: Error): void => {
      failure = error;
      if (slots.get(owner) === slot) slots.delete(owner);
    };
    child.once("exit", () => lost(new Error("SSH tunnel process exited.")));
    child.once("error", (error: NodeJS.ErrnoException) => {
      lost(
        error.code === "ENOENT"
          ? new Error(
              "System SSH binary not found on your system PATH. Please ensure an SSH client is installed.",
            )
          : error,
      );
    });
    const check = (): void => {
      assertTunnelAdmission();
      if (failure) throw failure;
      assertCurrent(owner, slot);
    };
    const deadline = Date.now() + 32000;
    while (Date.now() <= deadline) {
      check();
      const healthy = await checkTunnelHealth(port, 1500);
      check();
      if (healthy) {
        if (slot.machine !== sshMachineKey(config))
          throw new Error("SSH credential changed during setup.");
        slot.port = port;
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new Error("SSH tunnel health check failed after 32000ms");
  } finally {
    reservedPorts.delete(port);
  }
}

export async function startSshTunnel(
  config: SshConfig,
  owner = "",
): Promise<void> {
  assertTunnelAdmission();
  const key = tunnelTargetKey(config);
  const previous = slots.get(owner);
  if (previous?.pending) {
    if (previous.pending.key === key) return previous.pending.promise;
    // Keep retargets on the same owner ordered. A stopped launch must not
    // later resurrect its queued requests.
    await previous.pending.promise;
    assertCurrent(owner, previous);
  }
  stopSshTunnel(owner);
  const slot: TunnelSlot = {
    generation: ++nextGeneration,
    target: key,
    machine: sshMachineKey(config),
  };
  slots.set(owner, slot);
  const promise = launch(config, owner, slot);
  slot.pending = { key, promise };
  try {
    await promise;
    assertCurrent(owner, slot);
  } catch (error) {
    if (slots.get(owner) === slot) stopSshTunnel(owner);
    throw error;
  } finally {
    slot.pending = undefined;
  }
}

export function stopSshTunnel(owner = ""): Promise<boolean> {
  const slot = slots.get(owner);
  slots.delete(owner);
  return slot?.child ? stopOwnedChild(slot.child) : Promise.resolve(true);
}

export async function ensureSshTunnel(
  config: SshConfig,
  owner = "",
): Promise<void> {
  assertTunnelAdmission();
  const slot = slots.get(owner);
  if (slot?.port && slot.target === tunnelTargetKey(config)) {
    const healthy = await checkTunnelHealth(slot.port);
    assertCurrent(owner, slot);
    if (healthy) return;
  }
  await startSshTunnel(config, owner);
}

// Test SSH reachability + hermes health endpoint through a temporary tunnel
export function testSshConnection(config: SshConfig): Promise<boolean> {
  if (shutdownStarted) return Promise.resolve(false);
  return findFreePort(config.localPort || 19642)
    .then((localPort) =>
      new Promise<boolean>((resolve) => {
        assertTunnelAdmission();
        const args = buildSshArgs(config, localPort);
        const proc = spawn("ssh", args, {
          stdio: "ignore",
          ...HIDDEN_SUBPROCESS_OPTIONS,
        });

        temporary.add(proc);
        let done = false;
        const finish = (result: boolean): void => {
          if (done) return;
          done = true;
          clearTimeout(timeout);
          if (temporary.delete(proc)) stopOwnedChild(proc);
          resolve(result && !shutdownStarted);
        };

        proc.on("error", () => finish(false));
        proc.on("exit", () => finish(false));

        const timeout = setTimeout(() => finish(false), 20000);

        // Poll until the tunnel port is reachable, then accept either the
        // legacy API health endpoint or the dashboard status endpoint used by
        // dashboard-over-SSH.
        const deadline = Date.now() + 15000;
        async function poll(): Promise<void> {
          if (done) return;
          const portOpen = await new Promise<boolean>((res) => {
            const s = net.connect(localPort, "127.0.0.1", () => {
              s.destroy();
              res(true);
            });
            s.on("error", () => {
              s.destroy();
              res(false);
            });
          });

          if (!portOpen) {
            if (Date.now() > deadline) {
              clearTimeout(timeout);
              finish(false);
              return;
            }
            setTimeout(poll, 400);
            return;
          }

          const healthy = await checkTunnelHealth(localPort, 3000);
          clearTimeout(timeout);
          finish(healthy);
        }

        setTimeout(() => {
          poll().catch(() => {
            clearTimeout(timeout);
            finish(false);
          });
        }, 600);
      }).finally(() => reservedPorts.delete(localPort)),
    )
    .catch(() => false);
}
