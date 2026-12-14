// @vitest-environment node
import { EventEmitter } from "events";
import type { ChildProcess } from "child_process";
import { beforeEach, expect, it, vi } from "vitest";
import type { SshConfig } from "../src/main/ssh-tunnel";

const state = vi.hoisted(() => ({
  ports: [] as (() => void)[],
  health: [] as (() => void)[],
  holdHealth: false,
  spawn: vi.fn(),
}));

vi.mock("fs", async (original) => ({
  ...(await original<typeof import("fs")>()),
  existsSync: () => true,
}));
vi.mock("child_process", async (original) => ({
  ...(await original<typeof import("child_process")>()),
  spawn: state.spawn,
}));
vi.mock("net", async (original) => {
  const actual = await original<typeof import("net")>();
  return {
    ...actual,
    default: {
      ...actual.default,
      createServer: () => {
        let port = 1234;
        return {
          on() {
            return this;
          },
          listen(_port: number, _host: string, ready: () => void) {
            port = _port || 4321;
            state.ports.push(ready);
          },
          address: () => ({ port }),
          close: (closed: () => void) => closed(),
        };
      },
      connect(_port: number, _host: string, ready: () => void) {
        queueMicrotask(ready);
        return Object.assign(new EventEmitter(), { destroy: vi.fn() });
      },
    },
  };
});
vi.mock("http", async (original) => {
  const actual = await original<typeof import("http")>();
  return {
    ...actual,
    default: {
      ...actual.default,
      request(
        _url: string,
        _options: unknown,
        reply: (response: { statusCode: number; resume: () => void }) => void,
      ) {
        const respond = (): void => reply({ statusCode: 200, resume: vi.fn() });
        return Object.assign(new EventEmitter(), {
          end() {
            if (state.holdHealth) state.health.push(respond);
            else queueMicrotask(respond);
          },
          destroy: vi.fn(),
        });
      },
    },
  };
});

const config: SshConfig = {
  host: "synthetic-host",
  username: "synthetic-user",
  port: 22,
  keyPath: "/synthetic/key",
  localPort: 1234,
  remotePort: 5678,
};

beforeEach(() => {
  vi.resetModules();
  state.ports = [];
  state.health = [];
  state.holdHealth = false;
  state.spawn.mockReset();
  state.spawn.mockImplementation(
    () =>
      Object.assign(new EventEmitter(), {
        // No real PID. Even on Windows never target another process tree.
        pid: undefined,
        killed: false,
        exitCode: null,
        signalCode: null,
        kill: vi.fn(function (this: EventEmitter) {
          queueMicrotask(() => this.emit("exit", 0));
          return true;
        }),
      }) as ChildProcess,
  );
});

// @lat: [[dashboard-shutdown#Ordinary tunnel stop and restart]]
it("invalidates a pending port selection without spawning and still permits a later restart", async () => {
  const tunnel = await import("../src/main/ssh-tunnel");
  const entering = tunnel.startSshTunnel(config);
  const stopped = expect(entering).rejects.toThrow("superseded");
  tunnel.stopSshTunnel();
  state.ports.shift()!();
  await stopped;
  expect(state.spawn).not.toHaveBeenCalled();

  const restarted = tunnel.startSshTunnel(config);
  state.ports.shift()!();
  await restarted;
  expect(state.spawn).toHaveBeenCalledTimes(1);
  expect(tunnel.isSshTunnelActive()).toBe(true);
  tunnel.stopSshTunnel();
  expect(state.spawn.mock.results[0].value.kill).toHaveBeenCalledWith(
    "SIGTERM",
  );
});

// @lat: [[dashboard-shutdown#Queued tunnel quit admission]]
it("rejects pending, queued and new tunnel starts after quit without creating a child", async () => {
  const tunnel = await import("../src/main/ssh-tunnel");
  const entering = tunnel.startSshTunnel(config);
  const queued = tunnel.ensureSshTunnel({ ...config, remotePort: 6789 });
  const enteredFailure = expect(entering).rejects.toThrow("shutting down");
  const queuedFailure = expect(queued).rejects.toThrow("shutting down");
  tunnel.beginSshTunnelShutdown();
  state.ports.shift()!();
  await Promise.all([enteredFailure, queuedFailure]);
  await expect(tunnel.startSshTunnel(config)).rejects.toThrow("shutting down");
  await expect(tunnel.ensureSshTunnel(config)).rejects.toThrow("shutting down");
  expect(state.spawn).not.toHaveBeenCalled();
  expect(state.ports).toHaveLength(0);
});

// @lat: [[dashboard-shutdown#Tunnel health continuation on quit]]
it("does not admit a late healthy result after quit stops the owned tunnel", async () => {
  const tunnel = await import("../src/main/ssh-tunnel");
  const started = tunnel.startSshTunnel(config);
  state.ports.shift()!();
  await started;
  state.holdHealth = true;
  const entering = tunnel.ensureSshTunnel(config);
  const rejected = expect(entering).rejects.toThrow("shutting down");
  expect(state.health).toHaveLength(1);
  tunnel.beginSshTunnelShutdown();
  state.health.shift()!();
  await rejected;
  expect(state.spawn).toHaveBeenCalledTimes(1);
  expect(state.spawn.mock.results[0].value.kill).toHaveBeenCalledWith(
    "SIGTERM",
  );
  expect(tunnel.isSshTunnelActive()).toBe(false);
});

// @lat: [[dashboard-shutdown#Independent machine forwards]]
it("keeps distinct owners alive through a concurrent start, stop, key rotation and quit", async () => {
  const tunnel = await import("../src/main/ssh-tunnel");
  const other = { ...config, host: "second.example" };
  const a = tunnel.ensureSshTunnel(config, "a");
  const aDuplicate = tunnel.ensureSshTunnel(config, "a");
  const b = tunnel.ensureSshTunnel(other, "b");
  expect(state.ports).toHaveLength(2);
  // Both initially got 1234 in the fake OS. The second owner sees the
  // reservation before the first foreground SSH process has bound its port.
  while (state.ports.length) state.ports.shift()!();
  await Promise.all([a, aDuplicate, b]);
  expect(state.spawn).toHaveBeenCalledTimes(2);
  expect(tunnel.getSshTunnelUrl("a", config)).toBe("http://127.0.0.1:1234");
  expect(tunnel.getSshTunnelUrl("b", other)).toBe("http://127.0.0.1:4321");
  expect(tunnel.getSshTunnelUrl("b", config)).toBeNull();
  expect(tunnel.getSshTunnelUrl()).toBeNull();
  const bGeneration = tunnel.getSshTunnelGeneration("b");
  const aGeneration = tunnel.getSshTunnelGeneration("a");
  tunnel.stopSshTunnel("a");
  const replacement = tunnel.ensureSshTunnel(
    { ...config, keyPath: "/another/key" },
    "a",
  );
  state.ports.shift()!();
  await replacement;
  state.spawn.mock.results[0].value.emit("error", new Error("delayed exit"));
  expect(tunnel.getSshTunnelGeneration("a")).not.toBe(aGeneration);
  expect(tunnel.getSshTunnelUrl("a", config)).toBeNull();
  expect(tunnel.isSshTunnelActive("a")).toBe(true);
  expect(tunnel.getSshTunnelGeneration("b")).toBe(bGeneration);
  expect(state.spawn.mock.results[1].value.kill).not.toHaveBeenCalled();
  await tunnel.drainSshTunnelShutdown();
  for (const entry of state.spawn.mock.results)
    expect(entry.value.kill).toHaveBeenCalledTimes(1);
  expect(tunnel.isSshTunnelActive("a")).toBe(false);
  expect(tunnel.isSshTunnelActive("b")).toBe(false);
});

// @lat: [[dashboard-shutdown#Cancelled host health check]]
it("does not restart an opted-out machine after an in-flight health check", async () => {
  const tunnel = await import("../src/main/ssh-tunnel");
  const started = tunnel.startSshTunnel(config, "a");
  state.ports.shift()!();
  await started;
  state.holdHealth = true;
  const probe = tunnel.ensureSshTunnel(config, "a");
  tunnel.stopSshTunnel("a");
  state.health.shift()!();
  await expect(probe).rejects.toThrow("superseded");
  expect(state.spawn).toHaveBeenCalledTimes(1);
  expect(tunnel.getSshTunnelUrl("a")).toBeNull();
});
