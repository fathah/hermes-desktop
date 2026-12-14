import type {
  ConnectionConfig,
  ConnectionRecord,
  SshConnectionConfig,
} from "./config";
import { captureSelectedSsh } from "./ssh-identity";

type StartResult = { success: boolean; error?: string };

export interface OfficeStartDependencies {
  getActiveConnection: () => Pick<ConnectionRecord, "connectionId" | "config">;
  getSshTunnelGeneration: () => number;
  isGatewayRunning: (profile?: string) => boolean;
  startGateway: (profile?: string) => boolean;
  sshGatewayStatus: (config: SshConnectionConfig) => Promise<boolean>;
  sshStartGateway: (config: SshConnectionConfig) => Promise<void>;
  startSshTunnel: (config: SshConnectionConfig) => Promise<void>;
  stopSshTunnel: () => void;
  sshReadRemoteApiKey: (config: SshConnectionConfig) => Promise<string>;
  setSshRemoteApiKey: (key: string, config: ConnectionConfig) => void;
  startClaw3dAll: () => StartResult;
  stopClaw3dAll: () => void;
  waitForClaw3dReady: () => Promise<boolean>;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function startOfficeStack(
  profile: string | undefined,
  deps: OfficeStartDependencies,
): Promise<StartResult> {
  let ssh: ReturnType<typeof captureSelectedSsh> | undefined;
  try {
    const conn = deps.getActiveConnection().config;

    if (conn.mode === "ssh") {
      ssh = captureSelectedSsh(
        conn,
        deps.getActiveConnection,
        deps.getSshTunnelGeneration,
      );
      if (!(await deps.sshGatewayStatus(conn.ssh))) {
        ssh.check();
        await deps.sshStartGateway(conn.ssh);
      }
      ssh.check();
      await deps.startSshTunnel(conn.ssh);
      ssh.bindTunnel();
      const key = await deps.sshReadRemoteApiKey(conn.ssh);
      ssh.check();
      deps.setSshRemoteApiKey(key, conn);
    } else if (conn.mode === "local" && !deps.isGatewayRunning(profile)) {
      deps.startGateway(profile);
    }

    const result = deps.startClaw3dAll();
    if (!result.success) return result;

    if (conn.mode === "local" || conn.mode === "ssh") {
      const ready = await deps.waitForClaw3dReady();
      ssh?.check();
      if (!ready) {
        deps.stopClaw3dAll();
        if (ssh?.ownsTunnel()) deps.stopSshTunnel();
        return {
          success: false,
          error:
            "Office started but did not become ready in time. Check Office logs and try again.",
        };
      }
    }

    return result;
  } catch (error) {
    if (ssh?.ownsTunnel()) {
      deps.stopSshTunnel();
    }
    return { success: false, error: errorMessage(error) };
  }
}
