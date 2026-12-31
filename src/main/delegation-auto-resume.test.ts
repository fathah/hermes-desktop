import { beforeEach, expect, it, vi } from "vitest";
import type { ProfileEditorTarget } from "../shared/profile-editor-target";

const { dashboard, request, remoteRequest, resolveTarget } = vi.hoisted(() => ({
  dashboard: vi.fn(),
  request: vi.fn(),
  remoteRequest: vi.fn(),
  resolveTarget: vi.fn(),
}));
vi.mock("./dashboard", () => ({ startDashboard: dashboard }));
vi.mock("./profile-editor-target", () => ({
  resolveProfileEditorTarget: resolveTarget,
}));
vi.mock("./remote-api", () => ({ remoteDashboardRequestJson: remoteRequest }));
vi.mock("./remote-sessions", () => ({ remoteRequestJson: request }));

import { delegationAutoResume } from "./delegation-auto-resume";

const target: ProfileEditorTarget = {
  mode: "remote",
  connectionId: "host",
  profile: "working-agent",
  scopeToken: "token",
};
const endpoint = "/api/config?profile=working-agent";
const status = {
  running: true,
  connection: { baseUrl: "http://localhost:9140", token: "dashboard" },
};

beforeEach(() => {
  dashboard.mockReset().mockResolvedValue(status);
  request.mockReset();
  remoteRequest.mockReset();
  resolveTarget.mockReset();
});

// @lat: [[subagents#Agent restart recovery#Profile-owned opt-in]]
it.each(["local", "ssh", "remote"] as const)(
  "writes a boolean to the selected %s profile and verifies the readback",
  async (mode) => {
    const connection = { mode };
    const token = { ...target, mode };
    resolveTarget.mockReturnValue({ connection, profile: token.profile });
    const call = mode === "remote" ? remoteRequest : request;
    call
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ delegation: { auto_resume: true } });

    await expect(delegationAutoResume(token, true)).resolves.toBe(true);
    expect(dashboard).toHaveBeenCalledWith(token.profile, token.connectionId);
    expect(call).toHaveBeenNthCalledWith(
      1,
      mode === "remote"
        ? connection
        : {
            remoteUrl: status.connection.baseUrl,
            apiKey: status.connection.token,
          },
      endpoint,
      {
        method: "PUT",
        body: { config: { delegation: { auto_resume: true } } },
      },
    );
    expect(call).toHaveBeenCalledTimes(2);
  },
);

// @lat: [[subagents#Agent restart recovery#Changed target refusal]]
it("refuses to change the old profile when the Agent dashboard became ready after settings changed", async () => {
  resolveTarget
    .mockReturnValueOnce({
      connection: { mode: "remote" },
      profile: target.profile,
    })
    .mockImplementationOnce(() => {
      throw new Error("The editor target changed");
    });
  await expect(delegationAutoResume(target, false)).rejects.toThrow(
    "target changed",
  );
  expect(request).not.toHaveBeenCalled();
  expect(remoteRequest).not.toHaveBeenCalled();
});
