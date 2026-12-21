import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// ── Shared state for capturing HTTP requests (hoisted before mocks) ──

const { capturedRequests, makeMockRequest, configuredModel, reasoning } =
  vi.hoisted(() => {
    const configuredModel = { model: "test-model", provider: "openrouter" };
    const reasoning = { effort: "" };
    const capturedRequests: Array<{
      url: string;
      options: Record<string, unknown>;
      body: string;
    }> = [];

    function makeMockRequest(
      url: string,
      options: Record<string, unknown>,
    ): {
      write: (body: string) => void;
      end: () => void;
      on: (event: string, cb: () => void) => void;
      destroy: () => void;
    } {
      return {
        write: (body: string) => {
          capturedRequests.push({ url, options, body });
        },
        end: () => {},
        on: (_event: string, _cb: () => void) => {},
        destroy: () => {},
      };
    }

    return {
      capturedRequests,
      makeMockRequest,
      configuredModel,
      reasoning,
    };
  });

// ── Mock Node.js http/https modules ──

vi.mock("http", () => ({
  default: {
    request: (url: string, options: Record<string, unknown>) =>
      makeMockRequest(url, options),
  },
}));

vi.mock("https", () => ({
  default: {
    request: (url: string, options: Record<string, unknown>) =>
      makeMockRequest(url, options),
  },
}));

// ── Mock project dependencies ──

const { TEST_HOME } = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const path = require("path");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const os = require("os");
  return {
    TEST_HOME: path.join(os.tmpdir(), `hermes-api-test-${Date.now()}`),
  };
});

vi.mock("../src/main/installer", () => ({
  HERMES_HOME: TEST_HOME,
  HERMES_PYTHON: "/usr/bin/python3",
  HERMES_REPO: "/dev/null",
  hermesCliArgs: () => ["/dev/null"],
  getEnhancedPath: () => process.env.PATH || "",
}));

vi.mock("../src/main/config", () => ({
  getModelConfig: () => ({ ...configuredModel }),
  getConfigValue: (key: string) =>
    key === "agent.reasoning_effort" ? reasoning.effort : "",
  readEnv: () => ({}),
  getConnectionConfig: () => ({
    mode: "remote" as const,
    remoteUrl: "http://test-api.example.com",
    apiKey: "test-key",
    ssh: {
      host: "",
      port: 22,
      username: "",
      keyPath: "",
      remotePort: 8642,
      localPort: 18642,
    },
  }),
}));

vi.mock("../src/main/ssh-tunnel", () => ({
  getSshTunnelUrl: () => null,
  isSshTunnelActive: () => false,
  isSshTunnelHealthy: () => Promise.resolve(false),
  startSshTunnel: () => Promise.resolve(),
}));

vi.mock("../src/main/utils", () => ({
  stripAnsi: (s: string) => s,
}));

vi.mock("../src/main/models", () => ({
  readModels: () => [],
}));

vi.mock("../src/main/process-options", () => ({
  HIDDEN_SUBPROCESS_OPTIONS: {},
}));

// ── Import module under test ──

import {
  sendMessage,
  stopHealthPolling as realStopHealthPolling,
} from "../src/main/hermes";
import type { ConnectionConfig } from "../src/main/config";

describe("sendMessageViaApi forwards resumeSessionId", () => {
  beforeEach(() => {
    capturedRequests.length = 0;
    configuredModel.model = "test-model";
    configuredModel.provider = "openrouter";
    reasoning.effort = "";
  });

  afterEach(() => {
    realStopHealthPolling();
    capturedRequests.length = 0;
  });

  // @lat: [[provider-setup#Provider setup#MiniMax text model choices]]
  it.each([
    ["minimax", "MiniMax-M3.1-Flash"],
    ["minimax", "MiniMax-M3"],
    ["minimax-cn", "MiniMax-M3.1-Flash"],
    ["minimax", "MiniMax-M4"],
    ["minimax-cn", "MiniMax-M4"],
    ["openrouter", "minimax/minimax-m3.1-flash:free"],
    ["opencode-zen", "minimax-m3.1-flash-free"],
    ["minimax-oauth", "MiniMax-M2.7"],
    ["custom", "my-legacy-MiniMax-M1"],
  ])(
    "serializes the selected %s / %s unchanged at the final HTTP boundary",
    async (provider, model) => {
      const history = [
        {
          role: "user",
          content: "Keep MiniMax-M2.7 in this historical message.",
        },
      ];
      await sendMessage(
        "next turn",
        { onChunk: vi.fn(), onDone: vi.fn(), onError: vi.fn() },
        "default",
        "saved-session",
        history,
        undefined,
        undefined,
        { provider, model, baseUrl: "" },
      );
      const request = capturedRequests.find((r) =>
        r.url.endsWith("/v1/chat/completions"),
      );
      expect(request).toBeDefined();
      expect(request!.url).toBe(
        "http://test-api.example.com/v1/chat/completions",
      );
      expect(request!.options.headers).toMatchObject({
        Authorization: "Bearer test-key",
      });
      const payload = JSON.parse(request!.body);
      expect(payload).toEqual({
        model,
        messages: [...history, { role: "user", content: "next turn" }],
        stream: true,
        session_id: "saved-session",
      });
      expect(payload).not.toHaveProperty("thinking");
      expect(payload).not.toHaveProperty("reasoning_effort");
      expect(payload).not.toHaveProperty("max_tokens");
    },
  );

  it.each(["MiniMax-M3.1-Flash", "MiniMax-M3", "MiniMax-M2.7"])(
    "keeps configured default %s and image contents in the outgoing request",
    async (model) => {
      configuredModel.model = model;
      configuredModel.provider = "minimax";
      const dataUrl = "data:image/png;base64,aW1hZ2U=";
      await sendMessage(
        "describe",
        { onChunk: vi.fn(), onDone: vi.fn(), onError: vi.fn() },
        "default",
        undefined,
        undefined,
        [
          {
            id: "image",
            kind: "image",
            name: "sample.png",
            mime: "image/png",
            size: 5,
            dataUrl,
          },
        ],
      );
      const request = capturedRequests.find((r) =>
        r.url.endsWith("/v1/chat/completions"),
      );
      expect(JSON.parse(request!.body)).toEqual({
        model,
        stream: true,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: "describe" },
              { type: "image_url", image_url: { url: dataUrl } },
            ],
          },
        ],
      });
      expect(configuredModel.model).toBe(model);
    },
  );

  // @lat: [[reasoning-effort#Legacy HTTP request options]]
  it.each([
    "none",
    "minimal",
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
    "ultra",
  ])(
    "preserves configured reasoning effort %s in the Hermes HTTP payload",
    async (effort) => {
      configuredModel.model = "MiniMax-M3.1-Flash";
      configuredModel.provider = "minimax";
      reasoning.effort = effort;
      await sendMessage(
        "hello",
        { onChunk: vi.fn(), onDone: vi.fn(), onError: vi.fn() },
        "default",
      );
      const request = capturedRequests.find((r) =>
        r.url.endsWith("/v1/chat/completions"),
      );
      const payload = JSON.parse(request!.body);
      expect(payload.model).toBe("MiniMax-M3.1-Flash");
      expect(payload.reasoning_effort).toBe(effort);
      expect(payload.model_options).toEqual({
        reasoning:
          effort === "none" ? { enabled: false } : { enabled: true, effort },
      });
      expect(payload).not.toHaveProperty("thinking");
      expect(payload).not.toHaveProperty("service_tier");
    },
  );

  it.each(["disabled", "false"])(
    "normalizes the legacy profile value %j to Thinking Off",
    async (effort) => {
      reasoning.effort = effort;
      await sendMessage(
        "hello",
        { onChunk: vi.fn(), onDone: vi.fn(), onError: vi.fn() },
        "default",
      );
      const request = capturedRequests.find((r) =>
        r.url.endsWith("/v1/chat/completions"),
      );
      expect(JSON.parse(request!.body)).toMatchObject({
        reasoning_effort: "none",
        model_options: { reasoning: { enabled: false } },
      });
    },
  );

  it.each(["auto", "", "unsupported"])(
    "omits reasoning overrides for %j",
    async (effort) => {
      reasoning.effort = effort;
      await sendMessage(
        "hello",
        { onChunk: vi.fn(), onDone: vi.fn(), onError: vi.fn() },
        "default",
      );
      const request = capturedRequests.find((r) =>
        r.url.endsWith("/v1/chat/completions"),
      );
      const payload = JSON.parse(request!.body);
      expect(payload).not.toHaveProperty("reasoning_effort");
      expect(payload).not.toHaveProperty("model_options");
    },
  );

  it("includes session_id in request body when resumeSessionId is provided", async () => {
    const testSessionId = "session-abc-123";

    await sendMessage(
      "hello",
      {
        onChunk: () => {},
        onDone: () => {},
        onError: () => {},
      },
      "default",
      testSessionId,
    );

    const chatRequest = capturedRequests.find((r) =>
      r.url.includes("/v1/chat/completions"),
    );
    expect(chatRequest).toBeDefined();
    const parsed = JSON.parse(chatRequest!.body);

    expect(parsed.session_id).toBe(testSessionId);
  });

  it("does not include session_id field when resumeSessionId is absent", async () => {
    await sendMessage(
      "hello",
      {
        onChunk: () => {},
        onDone: () => {},
        onError: () => {},
      },
      "default",
      undefined,
    );

    const chatRequest = capturedRequests.find((r) =>
      r.url.includes("/v1/chat/completions"),
    );
    expect(chatRequest).toBeDefined();
    const parsed = JSON.parse(chatRequest!.body);

    expect(parsed).not.toHaveProperty("session_id");
  });

  it("does not send empty string session_id when resumeSessionId is empty string", async () => {
    await sendMessage(
      "hello",
      {
        onChunk: () => {},
        onDone: () => {},
        onError: () => {},
      },
      "default",
      "",
    );

    const chatRequest = capturedRequests.find((r) =>
      r.url.includes("/v1/chat/completions"),
    );
    expect(chatRequest).toBeDefined();
    const parsed = JSON.parse(chatRequest!.body);

    expect(parsed).not.toHaveProperty("session_id");
  });

  it("sends the X-Hermes-Session-Id request header when resuming", async () => {
    const testSessionId = "session-abc-123";

    await sendMessage(
      "hello",
      {
        onChunk: () => {},
        onDone: () => {},
        onError: () => {},
      },
      "default",
      testSessionId,
    );

    const chatRequest = capturedRequests.find((r) =>
      r.url.includes("/v1/chat/completions"),
    );
    expect(chatRequest).toBeDefined();
    const headers = chatRequest!.options.headers as Record<string, string>;

    // The gateway resumes an existing session from this request header;
    // the session_id body field is ignored. Without it every request
    // forks a new server-side session (issue #226).
    expect(headers["X-Hermes-Session-Id"]).toBe(testSessionId);
  });

  it("generates a fresh `desk-`-prefixed X-Hermes-Session-Id when no resumeSessionId is passed", async () => {
    // Pin the new-chat session-id behaviour: instead of letting the
    // gateway fall back to its `_derive_chat_session_id` fingerprint
    // (sha256(system_prompt + first_user_message)[:16]), the desktop
    // generates `desk-<ms>-<uuid>` per fresh chat and ships it via the
    // header. The fingerprint collides across all chats whose first
    // message is the same — see NousResearch/hermes-agent#7484.
    await sendMessage(
      "hello",
      {
        onChunk: () => {},
        onDone: () => {},
        onError: () => {},
      },
      "default",
      undefined,
    );

    const chatRequest = capturedRequests.find((r) =>
      r.url.includes("/v1/chat/completions"),
    );
    expect(chatRequest).toBeDefined();
    const headers = chatRequest!.options.headers as Record<string, string>;

    expect(headers).toHaveProperty("X-Hermes-Session-Id");
    expect(headers["X-Hermes-Session-Id"]).toMatch(
      /^desk-\d{13,}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
  });

  it("generates a different X-Hermes-Session-Id on each fresh send (no fingerprint collision)", async () => {
    // The same first message twice MUST NOT produce the same session
    // id — the whole point of the fix.
    await sendMessage(
      "Hello there",
      { onChunk: () => {}, onDone: () => {}, onError: () => {} },
      "default",
      undefined,
    );
    await sendMessage(
      "Hello there",
      { onChunk: () => {}, onDone: () => {}, onError: () => {} },
      "default",
      undefined,
    );

    const chatRequests = capturedRequests.filter((r) =>
      r.url.includes("/v1/chat/completions"),
    );
    expect(chatRequests.length).toBeGreaterThanOrEqual(2);
    const ids = chatRequests.map(
      (r) =>
        (r.options.headers as Record<string, string>)["X-Hermes-Session-Id"],
    );
    expect(ids[0]).toBeTruthy();
    expect(ids[1]).toBeTruthy();
    expect(ids[0]).not.toBe(ids[1]);
  });

  // @lat: [[connections#Test specifications#Concurrent legacy Remote routes]]
  it("keeps simultaneous legacy sends on their own Remote URL and credential", async () => {
    const secondConnection: ConnectionConfig = {
      mode: "remote",
      remoteUrl: "https://second-api.example.com",
      apiKey: "second-key",
      remoteAuthMode: "token",
      remoteChatTransport: "legacy",
      sshChatTransport: "auto",
      ssh: {
        host: "",
        port: 22,
        username: "",
        keyPath: "",
        remotePort: 8642,
        localPort: 18642,
      },
    };
    const callbacks = { onChunk: vi.fn(), onDone: vi.fn(), onError: vi.fn() };

    await Promise.all([
      sendMessage("active", callbacks, "default"),
      sendMessage(
        "second",
        callbacks,
        "default",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        secondConnection,
      ),
    ]);

    const active = capturedRequests.find((request) =>
      request.url.startsWith("http://test-api.example.com/v1/chat/completions"),
    );
    const second = capturedRequests.find((request) =>
      request.url.startsWith(
        "https://second-api.example.com/v1/chat/completions",
      ),
    );
    expect(active?.options.headers).toMatchObject({
      Authorization: "Bearer test-key",
    });
    expect(second?.options.headers).toMatchObject({
      Authorization: "Bearer second-key",
    });
  });
});
