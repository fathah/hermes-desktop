import { startDashboard } from "./dashboard";
import { resolveProfileEditorTarget } from "./profile-editor-target";
import {
  remoteDashboardRequestJson,
  type RemoteDashboardRequestOptions,
} from "./remote-api";
import { remoteRequestJson } from "./remote-sessions";
import type { ProfileEditorTarget } from "../shared/profile-editor-target";

// @lat: [[subagents#Agent restart recovery]]
export async function delegationAutoResume(
  target: ProfileEditorTarget,
  enabled?: boolean,
): Promise<boolean> {
  if (!target || (enabled !== undefined && typeof enabled !== "boolean")) {
    throw new Error("Invalid delegation settings request.");
  }
  const { connection, profile } = resolveProfileEditorTarget(
    target.profile,
    target,
  );
  const status = await startDashboard(profile, target.connectionId);
  resolveProfileEditorTarget(profile, target);
  const dashboard = status.connection;
  if (!status.running || !dashboard) {
    throw new Error("The selected Agent dashboard is unavailable.");
  }

  const path = `/api/config?profile=${encodeURIComponent(profile ?? "default")}`;
  const request = <T>(options?: RemoteDashboardRequestOptions): Promise<T> => {
    resolveProfileEditorTarget(profile, target);
    if (connection.mode === "remote") {
      return remoteDashboardRequestJson<T>(connection, path, options);
    }
    return remoteRequestJson<T>(
      { remoteUrl: dashboard.baseUrl, apiKey: dashboard.token },
      path,
      options,
    );
  };
  if (enabled !== undefined) {
    const response = await request<{ ok?: boolean }>({
      method: "PUT",
      body: { config: { delegation: { auto_resume: enabled } } },
    });
    if (response?.ok !== true) {
      throw new Error("The Agent did not confirm the delegation setting.");
    }
  }
  const config = await request<{ delegation?: { auto_resume?: boolean } }>();
  resolveProfileEditorTarget(profile, target);
  const value = config?.delegation?.auto_resume;
  if (
    typeof value !== "boolean" ||
    (enabled !== undefined && enabled !== value)
  ) {
    throw new Error(
      "The Agent did not report the expected delegation setting.",
    );
  }
  return value;
}
