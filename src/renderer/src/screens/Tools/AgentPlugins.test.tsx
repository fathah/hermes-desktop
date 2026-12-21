import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AgentPlugins } from "./AgentPlugins";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("./capabilityGateway", () => ({ requestCapabilityGateway: request }));
vi.mock("../../components/useI18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

const target = { connectionId: "ssh-work", profile: "research" };
const sha = "f".repeat(40);

describe("Agent Plugins", () => {
  beforeEach(() => request.mockReset());

  // @lat: [[mcp-servers#Agent plugin lifecycle#Consent binds to review]]
  it("installs only the reviewed revision and explicitly approved capabilities", async () => {
    request
      .mockResolvedValueOnce({ plugins: [] })
      .mockResolvedValueOnce({
        ok: true,
        agent: true,
        agent_name: "Reports",
        sha,
        capabilities: {
          declared: ["gateway.platform_actions"],
          descriptions: {
            "gateway.platform_actions": "Manage channel actions.",
          },
          hash: "capability-digest",
        },
      })
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ plugins: [] });
    render(<AgentPlugins {...target} />);

    const source = await screen.findByLabelText("tools.pluginSource");
    fireEvent.change(source, { target: { value: "reports" } });
    expect(
      screen.queryByRole("button", { name: "tools.mcpInstall" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "tools.pluginReview" }));
    expect(await screen.findByText("Manage channel actions.")).toBeDefined();
    fireEvent.click(screen.getByLabelText("tools.pluginGrantCapabilities"));
    fireEvent.click(screen.getByRole("button", { name: "tools.mcpInstall" }));

    await waitFor(() => expect(request).toHaveBeenCalledTimes(4));
    expect(request).toHaveBeenNthCalledWith(2, target, "plugins.manage", {
      action: "inspect",
      catalog_name: "reports",
    });
    expect(request).toHaveBeenNthCalledWith(3, target, "plugins.manage", {
      action: "install",
      catalog_name: "reports",
      inspected_sha: sha,
      enable: false,
      capability_consent: { sha, hash: "capability-digest" },
    });
  });
});
