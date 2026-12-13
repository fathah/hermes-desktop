import { beforeEach, describe, expect, it, vi } from "vitest";

const { request, connection, target } = vi.hoisted(() => ({
  request: vi.fn(),
  target: { changed: false },
  connection: {
    current: {
      mode: "remote",
      remoteUrl: "http://r:9119",
      remoteAuthMode: "oauth",
      apiKey: "",
    },
  },
}));

vi.mock("./hermes", () => ({
  getApiUrl: () => "http://r:9119",
  getRemoteAuthHeader: () => ({}),
  isRemoteMode: (conn = connection.current) =>
    conn.mode === "remote" || conn.mode === "ssh",
}));
vi.mock("./config", () => ({
  getConnectionConfig: () => connection.current,
}));
vi.mock("./utils", () => ({
  profilePaths: () => ({ configFile: "config.yaml" }),
  safeWriteFile: vi.fn(),
}));
vi.mock("./remote-api", () => ({ remoteDashboardRequestJson: request }));
vi.mock("./profile-editor-target", () => ({
  captureProfileEditorTarget: (profile: string) => ({ profile }),
  resolveProfileEditorTarget: (profile: string) => {
    if (target.changed) throw new Error("The editor target changed");
    return { connection: connection.current, profile };
  },
}));

import {
  listMcpServers,
  listMcpCatalog,
  setMcpServerEnabled,
  updateMcpServer,
} from "./mcp-servers";

describe("remote MCP requests", () => {
  beforeEach(() => {
    request.mockReset();
    connection.current.mode = "remote";
    connection.current.remoteAuthMode = "oauth";
    target.changed = false;
  });

  it("lists servers through the authenticated dashboard boundary, not a bare fetch", async () => {
    const bare = vi.fn();
    vi.stubGlobal("fetch", bare);
    request.mockResolvedValue({
      servers: [{ name: "linear", url: "https://x", enabled: true }],
    });
    const servers = await listMcpServers("work");
    expect(servers.map((s) => s.name)).toEqual(["linear"]);
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "remote" }),
      "/api/mcp/servers",
      { method: "GET", body: undefined },
      "work",
    );
    expect(bare).not.toHaveBeenCalled();
  });

  it("propagates an auth failure instead of showing an empty list", async () => {
    request.mockImplementation(async () => {
      throw Object.assign(new Error("Unauthorized"), { statusCode: 401 });
    });
    await expect(listMcpServers()).rejects.toThrow("Unauthorized");
  });

  it("keeps the 404 status so a server without the catalog is reported as unsupported", async () => {
    request.mockImplementation(async () => {
      throw Object.assign(new Error("not found"), { statusCode: 404 });
    });
    const res = await listMcpCatalog();
    expect(JSON.stringify(res)).toMatch(/not available|catalog/i);
  });

  // @lat: [[remote-dashboard-oauth#Test specifications#Anonymous MCP compatibility]]
  it("preserves named-profile MCP access to an explicitly keyless token dashboard", async () => {
    connection.current.remoteAuthMode = "token";
    const bare = vi
      .fn()
      .mockResolvedValue(
        new Response(
          JSON.stringify({ servers: [{ name: "linear", url: "https://x" }] }),
        ),
      );
    vi.stubGlobal("fetch", bare);

    expect((await listMcpServers("work")).map((server) => server.name)).toEqual(
      ["linear"],
    );
    expect(bare).toHaveBeenCalledWith(
      "http://r:9119/api/mcp/servers?profile=work",
      expect.objectContaining({ headers: {} }),
    );
    expect(request).not.toHaveBeenCalled();
  });

  it("retains anonymous access when auto authentication resolves to a keyless token dashboard", async () => {
    connection.current.remoteAuthMode = "auto";
    request.mockRejectedValue(
      new Error("Remote Hermes dashboard token is not configured."),
    );
    const bare = vi.fn().mockResolvedValue(new Response('{"servers":[]}'));
    vi.stubGlobal("fetch", bare);

    await expect(listMcpServers("work")).resolves.toEqual([]);
    expect(bare).toHaveBeenCalledWith(
      "http://r:9119/api/mcp/servers?profile=work",
      expect.anything(),
    );
  });

  // @lat: [[mcp-servers#SSH profile routing]]
  it("routes SSH reads and mutations to the selected profile", async () => {
    connection.current.mode = "ssh";
    const bare = vi.fn(async (input: string, init: RequestInit) => {
      const profile = new URL(input).searchParams.get("profile");
      return init.method === "PUT"
        ? new Response('{"ok":true}')
        : Response.json({
            servers: profile === "work" ? [{ name: "linear" }] : [],
          });
    });
    vi.stubGlobal("fetch", bare);

    expect(await listMcpServers()).toEqual([]);
    expect(await listMcpServers("default")).toEqual([]);
    expect((await listMcpServers("work")).map(({ name }) => name)).toEqual([
      "linear",
    ]);
    expect(await setMcpServerEnabled("linear", false, "work")).toEqual({
      success: true,
    });
    expect(bare.mock.calls.map(([input]) => input)).toEqual([
      "http://r:9119/api/mcp/servers?profile=default",
      "http://r:9119/api/mcp/servers?profile=default",
      "http://r:9119/api/mcp/servers?profile=work",
      "http://r:9119/api/mcp/servers/linear/enabled?profile=work",
    ]);
    expect(bare).toHaveBeenLastCalledWith(
      "http://r:9119/api/mcp/servers/linear/enabled?profile=work",
      expect.objectContaining({ method: "PUT", body: '{"enabled":false}' }),
    );
    expect(request).not.toHaveBeenCalled();
  });

  // @lat: [[mcp-servers#Dashboard MCP editing#Scoped atomic edits]]
  it("renames using Agent's exact-map replacement and preserves redacted secrets", async () => {
    const sibling = {
      url: "https://sibling.example",
      tools: { include: ["query"] },
    };
    request
      .mockResolvedValueOnce({
        mcp_servers: {
          reports: {
            command: "reports",
            env: { TOKEN: "opaque-token" },
            enabled: false,
          },
          sibling,
        },
      })
      .mockResolvedValueOnce({
        servers: [{ name: "reports", env: { TOKEN: "****" } }],
      })
      .mockResolvedValueOnce({ ok: true });
    expect(
      await updateMcpServer(
        "reports",
        {
          name: "monthly",
          type: "stdio",
          command: "reports",
          args: ["monthly"],
          env: { TOKEN: "****" },
        },
        "work",
      ),
    ).toEqual({ success: true });
    expect(request).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({ mode: "remote" }),
      "/api/mcp/servers",
      {
        method: "PUT",
        body: {
          servers: {
            monthly: {
              command: "reports",
              env: { TOKEN: "opaque-token" },
              args: ["monthly"],
              enabled: false,
            },
            sibling,
          },
        },
      },
      "work",
    );
  });

  // @lat: [[mcp-servers#Dashboard MCP editing#Changed targets refuse the write]]
  it("refuses to write an MCP edit when the active target changes during the read", async () => {
    request
      .mockResolvedValueOnce({
        mcp_servers: { reports: { url: "https://old.example" } },
      })
      .mockImplementationOnce(async () => {
        target.changed = true;
        return { servers: [{ name: "reports" }] };
      });
    expect(
      await updateMcpServer(
        "reports",
        {
          name: "reports",
          type: "http",
          url: "https://new.example",
        },
        "work",
      ),
    ).toEqual({ success: false, error: "The editor target changed" });
    expect(request).toHaveBeenCalledTimes(2);
  });

  // @lat: [[mcp-servers#Dashboard MCP editing#Queued profile mutations]]
  it("keeps a concurrent toggle behind the exact-map edit on the same profile", async () => {
    let finishRead!: (config: unknown) => void;
    request
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishRead = resolve;
          }),
      )
      .mockResolvedValueOnce({ servers: [{ name: "reports" }] })
      .mockResolvedValue({ ok: true });

    const edit = updateMcpServer(
      "reports",
      {
        name: "reports",
        type: "http",
        url: "https://new.example",
      },
      "work",
    );
    const toggle = setMcpServerEnabled("reports", false, "work");
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    finishRead({ mcp_servers: { reports: { url: "https://old.example" } } });

    await expect(Promise.all([edit, toggle])).resolves.toEqual([
      { success: true },
      { success: true },
    ]);
    expect(request.mock.calls.map(([, path]) => path)).toEqual([
      "/api/config?include_defaults=false",
      "/api/mcp/servers",
      "/api/mcp/servers",
      "/api/mcp/servers/reports/enabled",
    ]);
  });
});
