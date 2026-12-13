import { DashboardGatewayClient } from "../Chat/dashboardGatewayClient";

export interface CapabilityTarget {
  connectionId: string;
  profile: string;
}

export async function requestCapabilityGateway<T>(
  target: CapabilityTarget,
  method: "plugins.manage" | "mcp.servers.status",
  params: Record<string, unknown> = {},
): Promise<T> {
  const { connectionId, profile } = target;
  const api = window.hermesAPI;
  const client = new DashboardGatewayClient({ requestTimeoutMs: 120_000 });
  let changed = false;
  const unsubscribe = api.onConnectionConfigChanged(() => {
    changed = true;
    client.close();
  });
  try {
    if (method === "plugins.manage") {
      const status = await api.startDashboard(profile, connectionId);
      if (!status.running) {
        throw new Error(status.error || "Agent dashboard is unavailable.");
      }
    }
    const url = await api.freshDashboardWsUrl(profile, connectionId);
    if (changed) throw new Error("The Agent connection changed.");
    await client.connect(url);
    if (changed) throw new Error("The Agent connection changed.");
    return await client.request<T>(method, { ...params, profile });
  } finally {
    unsubscribe();
    client.close();
  }
}
