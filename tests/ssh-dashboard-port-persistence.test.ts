// @vitest-environment node
import type { SpawnOptions } from "child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "fs";
import http from "http";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SshConfig } from "../src/main/ssh-tunnel";

const TOKEN = "desktop-session-token";

const transport = vi.hoisted(() => ({
  home: "",
  replacementAcceptsToken: false,
  startedPorts: [] as number[],
  startDashboard: (_port: number): void => {},
}));
vi.mock("../src/main/locale", () => ({ getAppLocale: () => "en" }));
vi.mock("child_process", async (original) => {
  const actual = await original<typeof import("child_process")>();
  return {
    ...actual,
    spawn(
      command: string,
      args: string[],
      options: SpawnOptions,
    ): ReturnType<typeof actual.spawn> {
      if (command !== "ssh") return actual.spawn(command, args, options);
      let remoteCommand = args.at(-1)!;
      // Stand in for `hermes dashboard --skip-build`: serve a fixture on the
      // requested port instead of launching a real Hermes CLI.
      if (remoteCommand.includes("--skip-build")) {
        const port = Number(/--port\D+(\d+)/.exec(remoteCommand)?.[1]);
        transport.startedPorts.push(port);
        transport.startDashboard(port);
        remoteCommand = "true";
      }
      // Every other command runs the production SSH bytes locally against a
      // disposable HOME; no SSH key or remote host is used.
      return actual.spawn("/bin/sh", ["-c", remoteCommand], {
        ...options,
        env: {
          ...process.env,
          HOME: transport.home,
          HERMES_HOME: join(transport.home, ".hermes"),
        },
      });
    },
  };
});

import { sshEnsureDashboard } from "../src/main/ssh-remote";

const itPosix = process.platform === "win32" ? it.skip : it;

function dashboardFixture(acceptsToken: () => boolean): http.Server {
  return http.createServer((req, res) => {
    const token = String(req.headers["x-hermes-session-token"] || "");
    const ok = req.url === "/api/status" || (acceptsToken() && token === TOKEN);
    res.writeHead(ok ? 200 : 401, { "Content-Type": "application/json" });
    res.end(req.url === "/api/sessions?limit=1" ? '{"sessions":[]}' : "{}");
  });
}

function listen(server: http.Server, port = 0): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string")
        return reject(new Error("Missing fixture port"));
      resolve(address.port);
    });
  });
}

describe("SSH dashboard replacement port persistence", () => {
  const servers: http.Server[] = [];
  let config: SshConfig;
  let stalePort = 0;
  let envPath = "";

  beforeEach(async () => {
    transport.home = mkdtempSync(join(tmpdir(), "hermes-ssh-dash-port-"));
    transport.startedPorts.length = 0;
    transport.replacementAcceptsToken = false;
    transport.startDashboard = (port) => {
      const server = dashboardFixture(() => transport.replacementAcceptsToken);
      servers.push(server);
      void listen(server, port);
    };
    const hermesHome = join(transport.home, ".hermes");
    const dist = join(hermesHome, "hermes-agent", "hermes_cli", "web_dist");
    mkdirSync(dist, { recursive: true });
    writeFileSync(join(dist, "index.html"), "<html></html>");
    // A live pid keeps the gateway status check at "running".
    writeFileSync(
      join(hermesHome, "gateway.pid"),
      JSON.stringify({ pid: process.pid, kind: "hermes-gateway" }),
    );
    const keyPath = join(transport.home, "unused-key");
    writeFileSync(keyPath, "disposable test fixture, never used by SSH");

    // An externally started dashboard owns the persisted port but rejects
    // this desktop's session token.
    const stale = dashboardFixture(() => false);
    servers.push(stale);
    stalePort = await listen(stale);
    envPath = join(hermesHome, ".env");
    writeFileSync(
      envPath,
      `HERMES_DASHBOARD_SESSION_TOKEN=${TOKEN}\n` +
        `HERMES_DESKTOP_DASHBOARD_PORT=${stalePort}\n`,
    );
    config = {
      host: `port-persistence-${Date.now()}-${Math.random()}.test`,
      username: "fixture",
      port: 22,
      keyPath,
      remotePort: 8642,
      localPort: 19119,
    };
  });

  afterEach(async () => {
    await Promise.all(
      servers
        .splice(0)
        .map(
          (server) =>
            new Promise<void>((resolve) => server.close(() => resolve())),
        ),
    );
    rmSync(transport.home, { recursive: true, force: true });
  });

  // @lat: [[main-process#SSH dashboard transport#Replacement port persists only after authentication]]
  itPosix(
    "keeps the previous port when the replacement dashboard fails authentication",
    async () => {
      await expect(sshEnsureDashboard(config)).resolves.toBeNull();

      expect(transport.startedPorts).toHaveLength(1);
      expect(transport.startedPorts[0]).not.toBe(stalePort);
      const env = readFileSync(envPath, "utf-8");
      expect(env).toContain(`HERMES_DESKTOP_DASHBOARD_PORT=${stalePort}\n`);
      expect(env).not.toContain(
        `HERMES_DESKTOP_DASHBOARD_PORT=${transport.startedPorts[0]}`,
      );
    },
    20000,
  );

  // @lat: [[main-process#SSH dashboard transport#Retry a running replacement]]
  itPosix(
    "reuses a replacement when its protected endpoint recovers on retry",
    async () => {
      await expect(sshEnsureDashboard(config)).resolves.toBeNull();
      const [replacement] = transport.startedPorts;
      expect(readFileSync(envPath, "utf-8")).toContain(
        `HERMES_DESKTOP_DASHBOARD_PORT=${stalePort}\n`,
      );

      transport.replacementAcceptsToken = true;
      await expect(sshEnsureDashboard(config, "work")).resolves.toEqual({
        port: replacement,
        token: TOKEN,
      });
      expect(transport.startedPorts).toEqual([replacement]);
      expect(readFileSync(envPath, "utf-8")).toContain(
        `HERMES_DESKTOP_DASHBOARD_PORT=${replacement}\n`,
      );
    },
    20000,
  );

  itPosix(
    "persists the replacement port once its dashboard authenticates",
    async () => {
      transport.replacementAcceptsToken = true;

      const target = await sshEnsureDashboard(config);

      expect(transport.startedPorts).toHaveLength(1);
      const replacement = transport.startedPorts[0];
      expect(target).toEqual({ port: replacement, token: TOKEN });
      const env = readFileSync(envPath, "utf-8");
      expect(env).toContain(`HERMES_DESKTOP_DASHBOARD_PORT=${replacement}\n`);
      expect(env).not.toContain(`HERMES_DESKTOP_DASHBOARD_PORT=${stalePort}`);
    },
    20000,
  );
});
