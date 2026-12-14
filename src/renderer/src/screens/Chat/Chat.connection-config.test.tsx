import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
type PublicConnectionConfig = Awaited<
  ReturnType<typeof window.hermesAPI.getConnectionConfig>
>;

vi.mock("../../components/useI18n", () => {
  const t = (key: string): string => key;
  return { useI18n: () => ({ t }) };
});
const gateway = vi.hoisted(() => ({
  shared: false,
  clients: [] as Array<{
    onEvent?: (event: unknown) => void;
    closed: boolean;
    rejectPending?: () => void;
    request: (
      method: string,
      params?: Record<string, unknown>,
    ) => Promise<unknown>;
  }>,
  request: vi.fn(),
}));
vi.mock("./dashboardGatewayClient", () => ({
  DashboardGatewayClient: class {
    activateServerRequests = vi.fn();
    connected = true;
    usesSessionAuthority = gateway.shared;
    owner: {
      onEvent?: (event: unknown) => void;
      closed: boolean;
      rejectPending?: () => void;
      request: (
        method: string,
        params?: Record<string, unknown>,
      ) => Promise<unknown>;
    };
    constructor(options: { onEvent?: (event: unknown) => void }) {
      this.owner = {
        ...options,
        closed: false,
        request: (method, params) => this.request(method, params),
      };
      gateway.clients.push(this.owner);
    }
    async connect(): Promise<void> {
      // The real DashboardGatewayClient begins connect() by closing its old
      // socket before opening the new one; admission must survive that cleanup.
      this.close();
      this.owner.closed = false;
    }
    close(): void {
      this.owner.closed = true;
      // The real client rejects each pending RPC when its socket is closed.
      this.owner.rejectPending?.();
    }
    request = gateway.request;
  },
}));
import Chat from "./Chat";
import type { ReportRequests } from "../Review/reviewModel";

let nextFixture = 0;
async function fixture(transport: "dashboard" | "auto" = "dashboard"): Promise<{
  api: Record<string, ReturnType<typeof vi.fn>>;
  emit: (changes?: Partial<PublicConnectionConfig>) => void;
  rotateKey: (notificationId?: string) => void;
  beginAuthChange: (notificationId?: string) => void;
  finishAuthChange: (notificationId?: string) => void;
  target: () => { connectionId: string; revision: string };
}> {
  const authority = await import(
    "../../../../main/" + "provider-request-target"
  );
  let connection = {
    mode: "remote" as const,
    remoteUrl: `https://chat-config-${++nextFixture}.test`,
    apiKey: "aaaaaaaa",
    remoteAuthMode: "token" as const,
    remoteChatTransport: transport,
    sshChatTransport: "auto" as const,
    ssh: {
      host: "",
      port: 22,
      username: "",
      keyPath: "",
      remotePort: 8642,
      localPort: 8642,
    },
  };
  let name = "Initial label";
  const publicConfig = (): PublicConnectionConfig => ({
    connectionId: "a",
    name,
    mode: connection.mode,
    remoteUrl: connection.remoteUrl,
    remoteAuthMode: connection.remoteAuthMode,
    remoteChatTransport: connection.remoteChatTransport,
    sshChatTransport: connection.sshChatTransport,
    hasApiKey: true,
    apiKeyLength: connection.apiKey.length,
    ssh: connection.ssh,
  });
  const target = (): { connectionId: string; revision: string } => ({
    connectionId: "a",
    revision: authority.providerTargetRevision(connection),
  });
  const listeners = new Set<(config: PublicConnectionConfig) => void>();
  const emit = (changes: Partial<PublicConnectionConfig> = {}): void => {
    if (!changes.connectionId || changes.connectionId === "a") {
      if (changes.name) name = changes.name;
      if (changes.remoteUrl)
        connection = { ...connection, remoteUrl: changes.remoteUrl };
    }
    listeners.forEach((callback) =>
      callback({ ...publicConfig(), ...changes }),
    );
  };
  const api: Record<string, ReturnType<typeof vi.fn>> = {
    sendMessage: vi.fn().mockResolvedValue(null),
    recordSessionContinuation: vi.fn().mockResolvedValue(null),
    getProviderRequestTarget: vi.fn(async () => target()),
    getConnectionConfig: vi.fn(async () => publicConfig()),
    onConnectionConfigChanged: vi.fn(
      (callback: (config: PublicConnectionConfig) => void) => {
        listeners.add(callback);
        return () => listeners.delete(callback);
      },
    ),
    probeRemoteAuthMode: vi.fn().mockResolvedValue({ authMode: "token" }),
    getModelConfig: vi
      .fn()
      .mockResolvedValue({ model: "gpt-x", provider: "openai" }),
    listModels: vi.fn().mockResolvedValue([]),
    discoverModels: vi.fn().mockResolvedValue({ models: [], status: "ok" }),
    getConfig: vi.fn().mockResolvedValue(null),
    getConfigHealth: vi.fn().mockResolvedValue(null),
    getSessionUsage: vi.fn().mockResolvedValue(null),
    getSessionContextFolder: vi.fn().mockResolvedValue(null),
    getSessionModelOverride: vi.fn().mockResolvedValue(null),
    getModelContextWindow: vi.fn().mockResolvedValue(200000),
    validateChatReadiness: vi.fn().mockResolvedValue({ ok: true, issues: [] }),
    checkChatReadiness: vi.fn().mockResolvedValue({ ok: true, issues: [] }),
    startDashboard: vi.fn().mockResolvedValue({
      running: true,
      connection: { wsUrl: "ws://fixture" },
    }),
    freshDashboardWsUrl: vi.fn().mockResolvedValue("ws://fixture"),
  };
  Object.defineProperty(window, "hermesAPI", {
    configurable: true,
    value: new Proxy(api, {
      get(record, key: string) {
        record[key] ||= key.startsWith("on")
          ? vi.fn().mockReturnValue(() => {})
          : vi.fn().mockResolvedValue(null);
        return record[key];
      },
    }),
  });
  gateway.request.mockImplementation(async (method: string) => {
    if (method === "session.resume")
      return {
        session_id: "runtime-saved",
        resumed: "saved",
        info: { usage: { input: 1000, output: 200, total: 1200 } },
      };
    if (method === "model.options")
      return { model: "gpt-x", provider: "openai", providers: [] };
    return { status: "ok" };
  });
  return {
    api,
    emit,
    rotateKey: (notificationId = "a") => {
      connection = { ...connection, apiKey: "bbbbbbbb" };
      emit({ connectionId: notificationId });
    },
    beginAuthChange: (notificationId = "a") => {
      authority.beginProviderAuthChange(connection.remoteUrl);
      emit({ connectionId: notificationId });
    },
    finishAuthChange: (notificationId = "a") => {
      authority.finishProviderAuthChange(connection.remoteUrl);
      emit({ connectionId: notificationId });
    },
    target,
  };
}
beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("hermes-follow-x-dismissed", "true");
  gateway.shared = false;
  gateway.clients.length = 0;
  gateway.request.mockReset();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe(): void {
        /* No native layout observer in JSDOM. */
      }
      disconnect(): void {
        /* No native layout observer in JSDOM. */
      }
      unobserve(): void {
        /* No native layout observer in JSDOM. */
      }
    },
  );
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe(): void {
        /* No native layout observer in JSDOM. */
      }
      disconnect(): void {
        /* No native layout observer in JSDOM. */
      }
      unobserve(): void {
        /* No native layout observer in JSDOM. */
      }
    },
  );
  Element.prototype.scrollIntoView = vi.fn();
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  });
});
function renderChat(
  onReviewRequests?: ReportRequests,
): ReturnType<typeof render> {
  return render(
    <Chat
      onReviewRequests={onReviewRequests}
      runId="run"
      connectionId="a"
      profile="work"
      initialSessionId="saved"
      initialMessages={[
        { role: "user", id: "1", content: "saved history" },
        { role: "agent", id: "2", content: "saved reply" },
      ]}
    />,
  );
}
async function send(waitForReady = true): Promise<void> {
  if (waitForReady)
    await waitFor(() =>
      expect(gateway.request).toHaveBeenCalledWith(
        "commands.catalog",
        expect.anything(),
      ),
    );
  const box = screen
    .getAllByRole("textbox")
    .find((el) => el.tagName === "TEXTAREA")!;
  fireEvent.change(box, { target: { value: "new prompt" } });
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "chat.send" }),
    ).not.toBeDisabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "chat.send" }));
  await waitFor(() =>
    expect(gateway.request).toHaveBeenCalledWith(
      "prompt.submit",
      expect.anything(),
    ),
  );
}
async function complete(text = "native completed"): Promise<void> {
  await act(async () =>
    gateway.clients.at(-1)?.onEvent?.({
      type: "message.complete",
      session_id: "runtime-saved",
      payload: {
        text,
        status: "ok",
        usage: {
          input: 1300,
          output: 250,
          total: 1550,
          context_used: 400,
          context_max: 200000,
        },
      },
    }),
  );
}

// @lat: [[remote-profiles#Tests#Harmless connection notifications preserve native chat]]
it.each([
  "selected label",
  "unrelated registry edit",
  "different selected connection",
])(
  "preserves a running native chat and draft after %s notification",
  async (kind) => {
    const { emit } = await fixture();
    renderChat();
    await send();
    const client = gateway.clients.at(-1)!;
    const box = screen
      .getAllByRole("textbox")
      .find((el) => el.tagName === "TEXTAREA")!;
    fireEvent.change(box, { target: { value: "retained draft" } });
    await act(async () =>
      emit(
        kind === "selected label"
          ? { name: "Friendly label" }
          : kind === "unrelated registry edit"
            ? {}
            : {
                connectionId: "b",
                mode: "local",
                remoteUrl: "https://unrelated.test",
              },
      ),
    );
    expect(client.closed).toBe(false);
    expect(screen.getByText("saved history")).toBeTruthy();
    await complete();
    await screen.findByText("native completed");
    expect((box as HTMLTextAreaElement).value).toBe("retained draft");
    expect(gateway.clients).toHaveLength(1);
  },
);

// @lat: [[remote-profiles#Tests#Private connection authority changes invalidate chat]]
it.each(["address", "same-length key", "OAuth epoch"])(
  "invalidates native transport when %s changes",
  async (kind) => {
    const f = await fixture();
    renderChat();
    await send();
    const client = gateway.clients.at(-1)!;
    await act(async () => {
      if (kind === "address")
        f.emit({ remoteUrl: "https://changed-address.test" });
      else if (kind === "same-length key") f.rotateKey();
      else {
        f.beginAuthChange();
        f.finishAuthChange();
      }
    });
    expect(client.closed).toBe(true);
  },
);

// @lat: [[remote-profiles#Tests#Unknown connection authority invalidates chat]]
it("invalidates the native client while OAuth authority capture is busy", async () => {
  const f = await fixture();
  renderChat();
  await send();
  const client = gateway.clients.at(-1)!;
  try {
    await act(async () => f.beginAuthChange());
    expect(client.closed).toBe(true);
  } finally {
    await act(async () => f.finishAuthChange());
  }
});

// @lat: [[remote-profiles#Tests#Late connection capture cannot replace newer authority]]
it("ignores a late label capture after key rotation and preserves the newly connected runtime", async () => {
  const f = await fixture();
  renderChat();
  await send();
  await complete();
  const oldTarget = f.target();
  let resolve!: (value: typeof oldTarget) => void;
  f.api.getProviderRequestTarget.mockReturnValueOnce(
    new Promise<typeof oldTarget>((done) => {
      resolve = done;
    }),
  );
  await act(async () => f.emit({ name: "Delayed label" }));
  await act(async () => f.rotateKey());
  expect(gateway.clients[0].closed).toBe(true);
  gateway.request.mockClear();
  await send(false);
  const current = gateway.clients.at(-1)!;
  expect(current.closed).toBe(false);
  await act(async () => resolve(oldTarget));
  expect(current.closed).toBe(false);
  await complete("current authority completed");
  await screen.findByText("current authority completed");
});

// @lat: [[remote-profiles#Tests#Pending label authority preserves admitted native work]]
it("holds native writes and events until a deferred label authority is accepted", async () => {
  const f = await fixture();
  renderChat();
  await send();
  const client = gateway.clients.at(-1)!;
  const target = f.target();
  let resolve!: (value: typeof target) => void;
  f.api.getProviderRequestTarget.mockReturnValueOnce(
    new Promise<typeof target>((done) => {
      resolve = done;
    }),
  );
  await act(async () => f.emit({ name: "Deferred label" }));
  gateway.request.mockClear();
  const write = client.request("prompt.background", { text: "same target" });
  await complete("held native completion");
  expect(client.closed).toBe(false);
  expect(screen.queryByText("held native completion")).toBeNull();
  expect(gateway.request).not.toHaveBeenCalledWith(
    "prompt.background",
    expect.anything(),
  );
  await act(async () => {
    resolve(target);
    await write;
  });
  await screen.findByText("held native completion");
  expect(gateway.request).toHaveBeenCalledWith("prompt.background", {
    text: "same target",
  });
  expect(client.closed).toBe(false);
});

// @lat: [[remote-profiles#Tests#Deferred private change rejects old native callbacks]]
it("rejects captured native writes and late events after deferred private authority changes", async () => {
  const f = await fixture();
  renderChat();
  await send();
  const client = gateway.clients.at(-1)!;
  let resolve!: (value: ReturnType<typeof f.target>) => void;
  f.api.getProviderRequestTarget.mockReturnValueOnce(
    new Promise<ReturnType<typeof f.target>>((done) => {
      resolve = done;
    }),
  );
  await act(async () => f.rotateKey());
  gateway.request.mockClear();
  const write = client
    .request("prompt.background", { text: "stale target" })
    .then(
      () => "accepted",
      () => "rejected",
    );
  await complete("obsolete private completion");
  expect(client.closed).toBe(false);
  expect(gateway.request).not.toHaveBeenCalled();
  await act(async () => {
    resolve(f.target());
    expect(await write).toBe("rejected");
  });
  expect(client.closed).toBe(true);
  expect(screen.queryByText("obsolete private completion")).toBeNull();
  await expect(
    client.request("prompt.submit", { text: "captured old callback" }),
  ).rejects.toThrow("authority changed");
  expect(gateway.request).not.toHaveBeenCalledWith(
    "prompt.background",
    expect.anything(),
  );
  expect(gateway.request).not.toHaveBeenCalledWith(
    "prompt.submit",
    expect.anything(),
  );
  expect(f.api.sendMessage).not.toHaveBeenCalled();
});

// @lat: [[remote-profiles#Tests#Pending chat submission waits for private authority]]
it.each(["equal", "changed"])(
  "holds actual Send until deferred authority is %s",
  async (kind) => {
    const f = await fixture();
    renderChat();
    await send();
    await complete();
    const client = gateway.clients.at(-1)!;
    let resolve!: (value: ReturnType<typeof f.target>) => void;
    f.api.getProviderRequestTarget.mockReturnValueOnce(
      new Promise<ReturnType<typeof f.target>>((done) => {
        resolve = done;
      }),
    );
    await act(async () =>
      kind === "equal" ? f.emit({ name: "Pending label" }) : f.rotateKey(),
    );
    gateway.request.mockClear();
    const box = screen
      .getAllByRole("textbox")
      .find((el) => el.tagName === "TEXTAREA")!;
    fireEvent.change(box, { target: { value: "waiting prompt" } });
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "chat.send" })),
    );
    expect(gateway.request).not.toHaveBeenCalledWith(
      "prompt.submit",
      expect.anything(),
    );
    expect(f.api.sendMessage).not.toHaveBeenCalled();
    await act(async () => resolve(f.target()));
    if (kind === "equal") {
      await waitFor(() =>
        expect(gateway.request).toHaveBeenCalledWith(
          "prompt.submit",
          expect.objectContaining({ text: "waiting prompt" }),
        ),
      );
      expect(client.closed).toBe(false);
    } else {
      expect(client.closed).toBe(true);
      expect(gateway.request).not.toHaveBeenCalledWith(
        "prompt.submit",
        expect.anything(),
      );
      expect(f.api.sendMessage).not.toHaveBeenCalled();
      expect(box).toHaveValue("waiting prompt");
      await screen.findByRole("alert");
    }
  },
);

// @lat: [[remote-profiles#Tests#Refused submissions retain their payload]]
it.each(["send", "quick ask", "background command"])(
  "retains the actual composer text and attachment when %s loses authority",
  async (kind) => {
    const f = await fixture();
    renderChat();
    await send();
    await complete();
    const box = screen.getByPlaceholderText("chat.typeMessage");
    const text = kind === "background command" ? "/btw keep me" : "keep me";
    fireEvent.change(box, { target: { value: text } });
    fireEvent.change(document.querySelector('input[type="file"]')!, {
      target: {
        files: [
          new File(["retained file"], "retained.txt", { type: "text/plain" }),
        ],
      },
    });
    await screen.findByRole("button", { name: "Remove retained.txt" });
    let resolve!: (value: ReturnType<typeof f.target>) => void;
    f.api.getProviderRequestTarget.mockReturnValueOnce(
      new Promise<ReturnType<typeof f.target>>((done) => {
        resolve = done;
      }),
    );
    await act(async () => f.rotateKey());
    gateway.request.mockClear();
    fireEvent.click(
      screen.getByTitle(
        kind === "quick ask" ? "chat.quickAskTitle" : "chat.send",
      ),
    );
    await act(async () => resolve(f.target()));
    expect(box).toHaveValue(text);
    expect(
      screen.getByRole("button", { name: "Remove retained.txt" }),
    ).toBeTruthy();
    await screen.findByRole("alert");
    expect(gateway.request).not.toHaveBeenCalledWith(
      "prompt.submit",
      expect.anything(),
    );
    expect(gateway.request).not.toHaveBeenCalledWith(
      "prompt.background",
      expect.anything(),
    );
    expect(f.api.sendMessage).not.toHaveBeenCalled();
  },
);

// @lat: [[server-requests#Shared gateway input queue#Mixed queue order]]
it("drains a pasted attachment before its text follow-up on a busy shared gateway", async () => {
  await fixture();
  gateway.shared = true;
  const ordinary = gateway.request.getMockImplementation()!;
  gateway.request.mockImplementation((method, params) =>
    method === "file.attach"
      ? { attached: true, ref_text: "@notes.txt" }
      : ordinary(method, params),
  );
  renderChat();
  await send();
  const box = screen.getByPlaceholderText("chat.typeMessage");
  const file = new File(["notes"], "notes.txt", { type: "text/plain" });
  fireEvent.paste(box, {
    clipboardData: { items: [{ kind: "file", getAsFile: () => file }] },
  });
  await screen.findByRole("button", { name: "Remove notes.txt" });
  for (const text of ["read the notes", "summarize them"]) {
    fireEvent.change(box, { target: { value: text } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(box).toHaveValue(""));
  }
  const submissions = (): string[] =>
    gateway.request.mock.calls
      .filter(([method]) => method === "prompt.submit")
      .map(([, params]) => params.text);
  expect(submissions()).toEqual(["new prompt"]);
  await complete();
  await waitFor(() =>
    expect(submissions()).toEqual([
      "new prompt",
      "@notes.txt\n\nread the notes",
    ]),
  );
  await complete("notes received");
  await waitFor(() =>
    expect(submissions()).toEqual([
      "new prompt",
      "@notes.txt\n\nread the notes",
      "summarize them",
    ]),
  );
});

// @lat: [[remote-profiles#Tests#Refused queued submissions remain recoverable]]
it("restores a queued prompt when private authority refuses its drain", async () => {
  const f = await fixture();
  renderChat();
  await send();
  const box = screen.getByPlaceholderText("chat.typeMessage");
  fireEvent.change(box, { target: { value: "queued intent" } });
  fireEvent.keyDown(box, { key: "Enter" });
  await screen.findByText("queued intent");
  let resolve!: (value: ReturnType<typeof f.target>) => void;
  f.api.getProviderRequestTarget.mockReturnValueOnce(
    new Promise<ReturnType<typeof f.target>>((done) => {
      resolve = done;
    }),
  );
  await act(async () => f.rotateKey());
  gateway.request.mockClear();
  fireEvent.click(screen.getByRole("button", { name: "common.stop" }));
  await act(async () => resolve(f.target()));
  await waitFor(() =>
    expect(document.querySelector(".chat-queue-single")?.textContent).toBe(
      "queued intent",
    ),
  );
  expect(gateway.request).not.toHaveBeenCalledWith(
    "prompt.submit",
    expect.anything(),
  );
  expect(f.api.sendMessage).not.toHaveBeenCalled();
});

it("does not reinsert a refused old queued prompt into a different run or profile", async () => {
  const f = await fixture();
  const view = renderChat();
  await send();
  const box = screen.getByPlaceholderText("chat.typeMessage");
  fireEvent.change(box, { target: { value: "old queued intent" } });
  fireEvent.keyDown(box, { key: "Enter" });
  await screen.findByText("old queued intent");
  let resolve!: (value: ReturnType<typeof f.target>) => void;
  f.api.getProviderRequestTarget.mockReturnValueOnce(
    new Promise<ReturnType<typeof f.target>>((done) => {
      resolve = done;
    }),
  );
  await act(async () => f.rotateKey());
  fireEvent.click(screen.getByRole("button", { name: "common.stop" }));
  view.rerender(
    <Chat
      runId="different-run"
      connectionId="a"
      profile="other-profile"
      initialSessionId="saved"
      initialMessages={[]}
    />,
  );
  await act(async () => resolve(f.target()));
  expect(document.querySelector(".chat-queue-single")).toBeNull();
  expect(f.api.sendMessage).not.toHaveBeenCalled();
});

// @lat: [[remote-profiles#Tests#Retained chat validates its own changed authority]]
it.each(["same-length key", "shared-origin OAuth"])(
  "validates a retained chat's own %s revision when the notification names another selected connection",
  async (kind) => {
    const f = await fixture();
    renderChat();
    await send();
    await complete();
    const old = gateway.clients.at(-1)!;
    await act(async () => {
      if (kind === "same-length key") f.rotateKey("b");
      else {
        f.beginAuthChange("b");
        f.finishAuthChange("b");
      }
    });
    expect(old.closed).toBe(true);
    expect(f.api.getConnectionConfig).toHaveBeenLastCalledWith("a");
    gateway.request.mockClear();
    await send(false);
    expect(gateway.request).toHaveBeenCalledWith(
      "prompt.submit",
      expect.anything(),
    );
    expect(f.api.sendMessage).not.toHaveBeenCalled();
  },
);

// @lat: [[remote-profiles#Tests#Closed native client cannot deliver buffered replies]]
it("rejects an old client's buffered completion after an equal-authority reconnect", async () => {
  const f = await fixture();
  renderChat();
  await send();
  const old = gateway.clients.at(-1)! as (typeof gateway.clients)[number] & {
    onClose?: () => void;
  };
  const target = f.target();
  let resolveFirst!: (value: typeof target) => void;
  let resolveSecond!: (value: typeof target) => void;
  f.api.getProviderRequestTarget.mockReturnValueOnce(
    new Promise<typeof target>((done) => {
      resolveFirst = done;
    }),
  );
  await act(async () => f.emit({ name: "first delayed label" }));
  await complete("obsolete transport completion");
  expect(screen.queryByText("obsolete transport completion")).toBeNull();
  f.api.getProviderRequestTarget.mockReturnValueOnce(
    new Promise<typeof target>((done) => {
      resolveSecond = done;
    }),
  );
  await act(async () => f.emit({ name: "second delayed label" }));
  // Close while classification is still pending; a later accepted capture
  // cannot transfer this old socket's buffered event to a replacement.
  await act(async () => old.onClose?.());
  fireEvent.click(document.querySelector(".chat-stop-btn")!);
  await act(async () => resolveSecond(target));
  gateway.request.mockClear();
  await send(false);
  expect(gateway.clients).toHaveLength(2);
  expect(document.querySelector(".chat-stop-btn")).not.toBeNull();
  await act(async () => resolveFirst(target));
  expect(screen.queryByText("obsolete transport completion")).toBeNull();
  expect(document.querySelector(".chat-stop-btn")).not.toBeNull();
  await expect(
    old.request("prompt.background", { text: "old closed callback" }),
  ).rejects.toThrow("authority changed");
});

// @lat: [[remote-profiles#Tests#Failed retained settings cannot borrow selected mode]]
it("fails closed without adopting the selected Local mode when a retained Remote settings read fails", async () => {
  const f = await fixture();
  renderChat();
  await send();
  await complete();
  const old = gateway.clients.at(-1)!;
  f.api.getConnectionConfig.mockRejectedValue(
    new Error("own settings unavailable"),
  );
  f.api.validateChatReadiness.mockClear();
  await act(async () => f.rotateKey("b"));
  await act(async () => f.emit({ connectionId: "b", mode: "local" }));
  expect(old.closed).toBe(true);
  // Readiness depends on connection mode; borrowing B would start a Local check.
  expect(f.api.validateChatReadiness).not.toHaveBeenCalled();
  gateway.request.mockClear();
  const box = screen
    .getAllByRole("textbox")
    .find((el) => el.tagName === "TEXTAREA")!;
  fireEvent.change(box, { target: { value: "unverified retained target" } });
  await act(async () =>
    fireEvent.click(screen.getByRole("button", { name: "chat.send" })),
  );
  expect(gateway.request).not.toHaveBeenCalledWith(
    "prompt.submit",
    expect.anything(),
  );
  expect(f.api.sendMessage).not.toHaveBeenCalled();
});

// @lat: [[work-review#Live chat handoff]]
it("checks fresh authority before sharing an open card and omits a folder restored by session ID alone", async () => {
  const f = await fixture();
  f.api.getSessionContextFolder.mockResolvedValue("/other-machine/research");
  const report = vi.fn<ReportRequests>();
  const view = renderChat(report);
  await send();
  await act(async () =>
    gateway.clients.at(-1)?.onEvent?.({
      type: "approval.request",
      session_id: "runtime-saved",
      payload: {
        request_id: "pending-review",
        command: "echo private",
        description: "Inspect sample",
        choices: ["once", "deny"],
      },
    }),
  );
  await waitFor(() => expect(report.mock.lastCall?.[1]).toHaveLength(1));
  const item = report.mock.lastCall![1][0];
  expect(item).toMatchObject({
    connectionId: "a",
    profile: "work",
    runId: "run",
  });
  expect(JSON.stringify(item)).not.toContain("echo private");
  expect(await item.inspect()).toMatchObject({
    text: "Inspect sample",
    command: "echo private",
    folder: null,
  });
  // The saved endpoint can change before the renderer gets a notification.
  f.api.getProviderRequestTarget.mockResolvedValueOnce({
    connectionId: "a",
    revision: "different",
  });
  expect(await item.inspect()).toBeNull();
  view.unmount();
  expect(report).toHaveBeenLastCalledWith("run", []);
  expect(await item.inspect()).toBeNull();
});

// @lat: [[remote-profiles#Tests#Pending native events retain receipt order]]
it("preserves approval-before-terminal order and wakes obsolete equal-authority reads", async () => {
  const f = await fixture();
  renderChat();
  await send();
  const target = f.target();
  let resolveFirst!: (value: typeof target) => void;
  let resolveSecond!: (value: typeof target) => void;
  f.api.getProviderRequestTarget.mockReturnValueOnce(
    new Promise<typeof target>((done) => {
      resolveFirst = done;
    }),
  );
  await act(async () => f.emit({ name: "first pending label" }));
  await act(async () =>
    gateway.clients.at(-1)?.onEvent?.({
      type: "approval.request",
      session_id: "runtime-saved",
      payload: {
        request_id: "ordered-approval",
        command: "echo fixture",
        description: "ordered approval",
        choices: ["once", "deny"],
      },
    }),
  );
  f.api.getProviderRequestTarget.mockReturnValueOnce(
    new Promise<typeof target>((done) => {
      resolveSecond = done;
    }),
  );
  await act(async () => f.emit({ name: "second pending label" }));
  await act(async () => resolveSecond(target));
  await complete("ordered terminal");
  // The newer valid capture releases the ordered stream while P1 stays pending.
  await screen.findByText("ordered terminal");
  expect(screen.getByText("ordered approval")).toBeTruthy();
  expect(
    screen.queryByRole("button", { name: "chat.approval.once" }),
  ).toBeNull();
  expect(screen.getByText("chat.approval.unavailable")).toBeTruthy();
  await act(async () => resolveFirst(target));
  expect(
    screen.queryByRole("button", { name: "chat.approval.once" }),
  ).toBeNull();
});

// @lat: [[shared-pets#Recovery regressions#Obsolete native replies]]
it.each(["success", "rejection"] as const)(
  "ignores an obsolete native %s after a replacement prompt without damaging its runtime or pet activity",
  async (reply) => {
    const f = await fixture();
    const ordinary = gateway.request.getMockImplementation()!;
    let complete!: () => void;
    let promptCount = 0;
    gateway.request.mockImplementation((method, params) => {
      if (method === "prompt.submit" && ++promptCount === 1)
        return new Promise((resolve, reject) => {
          complete = () =>
            reply === "success"
              ? resolve({ status: "ok" })
              : reject(new Error("obsolete prompt failed"));
        });
      return ordinary(method, params);
    });
    const events: Array<Record<string, unknown>> = [];
    const listener = (event: Event): void => {
      events.push((event as CustomEvent<Record<string, unknown>>).detail);
    };
    window.addEventListener("hermes-pet-activity", listener);
    try {
      renderChat();
      await send();
      await act(async () => f.rotateKey());
      const stop = document.querySelector(".chat-stop-btn");
      if (stop) fireEvent.click(stop);
      await waitFor(() =>
        expect(document.querySelector(".chat-stop-btn")).toBeNull(),
      );
      gateway.request.mockClear();
      const box = screen.getByPlaceholderText("chat.typeMessage");
      fireEvent.change(box, { target: { value: "replacement prompt" } });
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "chat.send" }),
        ).not.toBeDisabled(),
      );
      fireEvent.click(screen.getByRole("button", { name: "chat.send" }));
      await waitFor(() =>
        expect(gateway.request).toHaveBeenCalledWith(
          "prompt.submit",
          expect.objectContaining({ text: "replacement prompt" }),
        ),
      );
      expect(document.querySelector(".chat-stop-btn")).not.toBeNull();
      events.length = 0;
      await act(async () => complete());
      expect(events).toEqual([]);
      expect(document.querySelector(".chat-stop-btn")).not.toBeNull();
      expect(screen.queryByText("obsolete prompt failed")).toBeNull();
      // The obsolete catch must not request a fresh runtime/model next time.
      await act(async () =>
        gateway.clients.at(-1)?.onEvent?.({
          type: "message.complete",
          session_id: "runtime-saved",
          payload: { text: "replacement completed" },
        }),
      );
      await waitFor(() =>
        expect(document.querySelector(".chat-stop-btn")).toBeNull(),
      );
      gateway.request.mockClear();
      fireEvent.change(box, { target: { value: "next native prompt" } });
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "chat.send" }),
        ).not.toBeDisabled(),
      );
      fireEvent.click(screen.getByRole("button", { name: "chat.send" }));
      await waitFor(() =>
        expect(gateway.request).toHaveBeenCalledWith(
          "prompt.submit",
          expect.objectContaining({
            session_id: "runtime-saved",
            text: "next native prompt",
          }),
        ),
      );
      expect(gateway.request).not.toHaveBeenCalledWith(
        "session.close",
        expect.anything(),
      );
      expect(gateway.request).not.toHaveBeenCalledWith(
        "session.create",
        expect.anything(),
      );
      expect(gateway.request).not.toHaveBeenCalledWith(
        "session.resume",
        expect.anything(),
      );
    } finally {
      window.removeEventListener("hermes-pet-activity", listener);
    }
  },
);

// @lat: [[shared-pets#Recovery regressions#Current native failure]]
it("retains a current native failure and its owning pet failure activity", async () => {
  await fixture();
  const ordinary = gateway.request.getMockImplementation()!;
  gateway.request.mockImplementation((method, params) =>
    method === "prompt.submit"
      ? Promise.reject(new Error("current prompt failed"))
      : ordinary(method, params),
  );
  const events: Array<Record<string, unknown>> = [];
  const listener = (event: Event): void => {
    events.push((event as CustomEvent<Record<string, unknown>>).detail);
  };
  window.addEventListener("hermes-pet-activity", listener);
  try {
    renderChat();
    await send();
    await screen.findByText("current prompt failed");
    expect(document.querySelector(".chat-stop-btn")).toBeNull();
    expect(events).toEqual([
      expect.objectContaining({
        connectionId: "a",
        profile: "work",
        runId: "run",
        type: "turn.failed",
        failed: true,
      }),
    ]);
  } finally {
    window.removeEventListener("hermes-pet-activity", listener);
  }
});

// @lat: [[shared-pets#Recovery regressions#Connection teardown retires its turn]]
it.each([
  ["session.create", "late success"],
  ["session.create", "socket rejection"],
  ["prompt.submit", "late success"],
  ["prompt.submit", "socket rejection"],
] as const)(
  "settles its own %s turn on a connection edit before %s, without Stop or replacement",
  async (pendingMethod, outcome) => {
    const f = await fixture();
    const ordinary = gateway.request.getMockImplementation()!;
    let complete!: () => void;
    let held = false;
    gateway.request.mockImplementation((method, params) => {
      if (method === pendingMethod && !held) {
        held = true;
        return new Promise((resolve, reject) => {
          complete = () =>
            resolve(
              method === "session.create"
                ? { session_id: "runtime-new", stored_session_id: "new-saved" }
                : { status: "ok" },
            );
          if (outcome === "socket rejection") {
            gateway.clients.at(-1)!.rejectPending = () =>
              reject(new Error("Hermes dashboard WebSocket closed"));
          }
        });
      }
      if (method === "session.create")
        return Promise.resolve({
          session_id: "runtime-new",
          stored_session_id: "new-saved",
        });
      return ordinary(method, params);
    });
    const events: Array<Record<string, unknown>> = [];
    const listener = (event: Event): void => {
      events.push((event as CustomEvent<Record<string, unknown>>).detail);
    };
    window.addEventListener("hermes-pet-activity", listener);
    try {
      if (pendingMethod === "session.create") {
        render(
          <Chat
            runId="run"
            connectionId="a"
            profile="work"
            initialMessages={[]}
          />,
        );
      } else renderChat();
      await waitFor(() =>
        expect(gateway.request).toHaveBeenCalledWith(
          "commands.catalog",
          expect.anything(),
        ),
      );
      const box = screen.getByPlaceholderText("chat.typeMessage");
      fireEvent.change(box, { target: { value: "pending old request" } });
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "chat.send" }),
        ).not.toBeDisabled(),
      );
      fireEvent.click(screen.getByRole("button", { name: "chat.send" }));
      await waitFor(() => expect(held).toBe(true));
      expect(document.querySelector(".chat-stop-btn")).not.toBeNull();
      events.length = 0;
      await act(async () => f.rotateKey());
      // UI settlement does not wait for a server reply (or an explicit Stop).
      await waitFor(() =>
        expect(document.querySelector(".chat-stop-btn")).toBeNull(),
      );
      expect(
        screen.getByText(
          "Dashboard connection changed during this turn. Retry on the current chat.",
        ),
      ).toBeTruthy();
      expect(events).toEqual([]);
      expect(f.api.sendMessage).not.toHaveBeenCalled();
      expect(f.api.recordSessionContinuation).not.toHaveBeenCalled();
      if (outcome === "late success") await act(async () => complete());
      expect(document.querySelector(".chat-stop-btn")).toBeNull();
      expect(events).toEqual([]);
      gateway.request.mockClear();
      fireEvent.change(box, { target: { value: "new authority prompt" } });
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "chat.send" }),
        ).not.toBeDisabled(),
      );
      fireEvent.click(screen.getByRole("button", { name: "chat.send" }));
      await waitFor(() =>
        expect(gateway.request).toHaveBeenCalledWith(
          "prompt.submit",
          expect.objectContaining({ text: "new authority prompt" }),
        ),
      );
      expect(f.api.sendMessage).not.toHaveBeenCalled();
      expect(document.querySelector(".chat-stop-btn")).not.toBeNull();
    } finally {
      window.removeEventListener("hermes-pet-activity", listener);
    }
  },
);

// @lat: [[shared-pets#Recovery regressions#Initial handshake teardown settles its turn]]
it("settles an originating turn during initial Dashboard startup and ignores the late handshake", async () => {
  const f = await fixture();
  let finish!: (value: unknown) => void;
  f.api.startDashboard.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(
    <Chat runId="run" connectionId="a" profile="work" initialMessages={[]} />,
  );
  await waitFor(() => expect(f.api.startDashboard).toHaveBeenCalled());
  const box = screen.getByPlaceholderText("chat.typeMessage");
  fireEvent.change(box, { target: { value: "pending handshake" } });
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "chat.send" }),
    ).not.toBeDisabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "chat.send" }));
  await waitFor(() =>
    expect(document.querySelector(".chat-stop-btn")).not.toBeNull(),
  );
  await act(async () => f.rotateKey());
  await waitFor(() =>
    expect(document.querySelector(".chat-stop-btn")).toBeNull(),
  );
  await act(async () =>
    finish({ running: true, connection: { wsUrl: "ws://obsolete" } }),
  );
  expect(gateway.request).not.toHaveBeenCalledWith(
    "prompt.submit",
    expect.anything(),
  );
  expect(gateway.request).not.toHaveBeenCalledWith(
    "session.create",
    expect.anything(),
  );
  expect(f.api.sendMessage).not.toHaveBeenCalled();
});

// @lat: [[shared-pets#Recovery regressions#Legacy handoff preserves its turn]]
it.each(["missing dashboard", "unsupported file API"] as const)(
  "actual Legacy IPC retains its turn after %s handoff and a connection edit",
  async (fallback) => {
    const f = await fixture("auto");
    if (fallback === "missing dashboard")
      f.api.startDashboard.mockResolvedValue({ running: false });
    else {
      const ordinary = gateway.request.getMockImplementation()!;
      gateway.request.mockImplementation((method, params) =>
        method === "file.attach"
          ? Promise.reject(new Error("method not found"))
          : ordinary(method, params),
      );
    }
    f.api.getSessionMessages = vi.fn().mockResolvedValue([]);
    renderChat();
    // Wait for captured Remote Auto authority before submitting, including a
    // Dashboard-absent target whose catalog cannot establish a socket.
    await waitFor(() => expect(f.api.startDashboard).toHaveBeenCalled());
    const box = screen.getByPlaceholderText("chat.typeMessage");
    fireEvent.change(box, { target: { value: "Legacy owning prompt" } });
    if (fallback === "unsupported file API") {
      fireEvent.change(document.querySelector('input[type="file"]')!, {
        target: {
          files: [
            new File(["legacy file"], "legacy.txt", { type: "text/plain" }),
          ],
        },
      });
      await screen.findByRole("button", { name: "Remove legacy.txt" });
    }
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "chat.send" }),
      ).not.toBeDisabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "chat.send" }));
    await waitFor(() => expect(f.api.sendMessage).toHaveBeenCalledTimes(1));
    if (fallback === "unsupported file API")
      expect(gateway.request).toHaveBeenCalledWith(
        "file.attach",
        expect.anything(),
      );
    expect(gateway.request).not.toHaveBeenCalledWith(
      "prompt.submit",
      expect.anything(),
    );
    const chunk = f.api.onChatChunk.mock.calls.at(-1)![0];
    const done = f.api.onChatDone.mock.calls.at(-1)![0];
    await act(async () => chunk("run", "Legacy stream first"));
    await screen.findByText("Legacy stream first");
    await act(async () => f.rotateKey());
    await act(async () => chunk("run", " still owned"));
    await screen.findByText("Legacy stream first still owned");
    expect(document.querySelector(".chat-stop-btn")).not.toBeNull();
    expect(
      screen.queryByText(
        "Dashboard connection changed during this turn. Retry on the current chat.",
      ),
    ).toBeNull();
    await act(async () => done("run", "saved"));
    await waitFor(() =>
      expect(document.querySelector(".chat-stop-btn")).toBeNull(),
    );
    expect(screen.getByText("Legacy stream first still owned")).toBeTruthy();
    expect(f.api.sendMessage).toHaveBeenCalledTimes(1);
  },
);

// @lat: [[sidebar-navigation#Profile switch and active chat#Empty chat profile identity]]
it("keeps the empty chat avatar on its run profile and updates it with that run", async () => {
  await fixture();
  const workAvatar = "data:image/png;base64,d29yaw==";
  const personalAvatar = "data:image/png;base64,cGVyc29uYWw=";
  const view = render(
    <Chat
      runId="empty-work"
      connectionId="a"
      profile="work"
      agentAppearance={{ avatar: workAvatar, color: "#123456" }}
    />,
  );
  await waitFor(() => {
    const image = view.container.querySelector(
      ".chat-empty .profile-avatar-img",
    );
    expect(image).toHaveAttribute("alt", "work");
    expect(image).toHaveAttribute("src", workAvatar);
  });
  view.rerender(
    <Chat
      runId="empty-personal"
      connectionId="a"
      profile="personal"
      agentAppearance={{ avatar: personalAvatar, color: "#654321" }}
    />,
  );
  await waitFor(() => {
    const image = view.container.querySelector(
      ".chat-empty .profile-avatar-img",
    );
    expect(image).toHaveAttribute("alt", "personal");
    expect(image).toHaveAttribute("src", personalAvatar);
  });
  view.rerender(
    <Chat runId="empty-default" connectionId="a" profile="default" />,
  );
  await waitFor(() => {
    expect(
      view.container.querySelector(".chat-empty .chat-empty-logo"),
    ).toHaveAttribute("aria-label", "Hermes");
    expect(
      view.container.querySelector(".chat-empty .profile-avatar-img"),
    ).toBeNull();
  });
});

// @lat: [[chat-performance#Bottom follow ownership#Actual Chat control and transcript observation]]
it("actual Chat observes its transcript and exposes Jump to latest only while reading earlier content", async () => {
  await fixture();
  const records: Array<{
    callback: ResizeObserverCallback;
    targets: Element[];
    disconnected: boolean;
  }> = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      record: (typeof records)[number];
      constructor(callback: ResizeObserverCallback) {
        this.record = { callback, targets: [], disconnected: false };
        records.push(this.record);
      }
      observe(target: Element): void {
        this.record.targets.push(target);
      }
      disconnect(): void {
        this.record.disconnected = true;
      }
    },
  );
  const frames = new Map<number, FrameRequestCallback>();
  let frame = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++frame, callback);
    return frame;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  const view = renderChat();
  await waitFor(() =>
    expect(gateway.request).toHaveBeenCalledWith(
      "commands.catalog",
      expect.anything(),
    ),
  );
  const viewport = view.container.querySelector(
    ".chat-messages",
  ) as HTMLDivElement;
  const content = view.container.querySelector(".chat-transcript")!;
  let height = 700;
  let top = 400;
  Object.defineProperties(viewport, {
    scrollHeight: { configurable: true, get: () => height },
    clientHeight: { configurable: true, get: () => 300 },
    scrollTop: {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = Math.min(value, height - 300);
      },
    },
  });
  const flush = (): void => {
    act(() => {
      const callbacks = [...frames.values()];
      frames.clear();
      callbacks.forEach((callback) => callback(1));
    });
  };
  const observer = records.find((record) => record.targets.includes(content))!;
  expect(observer.targets).toContain(viewport);
  fireEvent.scroll(viewport);
  top = 40;
  fireEvent.scroll(viewport);
  const jump = screen.getByRole("button", { name: "chat.jumpToLatest" });
  height = 1200;
  act(() => observer.callback([], {} as ResizeObserver));
  flush();
  expect(top).toBe(40);
  fireEvent.click(jump);
  flush();
  expect(top).toBe(900);
  expect(
    screen.queryByRole("button", { name: "chat.jumpToLatest" }),
  ).not.toBeInTheDocument();
  view.unmount();
  expect(observer.disconnected).toBe(true);
  vi.unstubAllGlobals();
});

// @lat: [[chat-performance#In-session search]]
it("finds repeated Markdown matches across the transcript window and keeps the draft", async () => {
  await fixture();
  const view = render(
    <Chat
      runId="search"
      connectionId="a"
      profile="work"
      initialMessages={[
        { id: "early", role: "user", content: "**Target** and TARGET" },
        {
          id: "tool",
          role: "agent",
          kind: "tool_result",
          content: "Target",
          callId: "call",
          name: "example",
        },
        ...Array.from({ length: 1004 }, (_, i) => ({
          id: "row-" + i,
          role: "agent" as const,
          content: "other row",
        })),
        { id: "last", role: "agent", content: "A **target** response" },
      ]}
    />,
  );
  await waitFor(() =>
    expect(gateway.request).toHaveBeenCalledWith(
      "commands.catalog",
      expect.anything(),
    ),
  );
  const draft = screen.getByPlaceholderText("chat.typeMessage");
  fireEvent.change(draft, { target: { value: "draft text" } });
  expect(
    view.container.querySelector('[data-chat-message-id="early"]'),
  ).toBeNull();
  fireEvent.keyDown(draft, { key: "f", ctrlKey: true });
  const input = screen.getByRole("searchbox");
  expect(input).toHaveFocus();
  fireEvent.change(input, { target: { value: "not found" } });
  fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
  expect(screen.getByText("chat.searchNoMatch")).toBeVisible();
  expect(screen.getByTitle("chat.searchPrev")).toBeDisabled();
  fireEvent.change(input, { target: { value: "target" } });
  expect(screen.getByText("1/3")).toBeVisible();
  expect(
    view.container.querySelector('[data-chat-message-id="early"] strong'),
  ).toHaveTextContent("Target");
  expect(
    view.container.querySelector(".chat-search-excerpt mark"),
  ).toHaveTextContent("Target");
  expect(
    view.container.querySelectorAll("[data-chat-message-id]"),
  ).toHaveLength(101);
  expect(
    view.container.querySelector('[data-chat-message-id="row-500"]'),
  ).toBeNull();
  expect(
    view.container.querySelector('[data-chat-message-id="last"]'),
  ).toBeInTheDocument();
  fireEvent.compositionStart(input);
  fireEvent.keyDown(input, { key: "Enter", isComposing: false });
  fireEvent.keyDown(input, { key: "Escape", isComposing: false });
  fireEvent.compositionEnd(input);
  fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
  expect(screen.getByText("1/3")).toBeVisible();
  fireEvent.keyDown(input, { key: "Enter" });
  expect(screen.getByText("2/3")).toBeVisible();
  expect(
    view.container.querySelector(".chat-search-excerpt mark"),
  ).toHaveTextContent("TARGET");
  fireEvent.click(screen.getByTitle("chat.searchNext"));
  expect(screen.getByText("3/3")).toBeVisible();
  expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts.at(-1)).toBe(
    view.container.querySelector('[data-chat-message-id="last"]'),
  );
  fireEvent.keyDown(input, { key: "Enter" });
  expect(screen.getByText("1/3")).toBeVisible();
  fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
  expect(screen.getByText("3/3")).toBeVisible();
  fireEvent.keyDown(input, { key: "Escape" });
  expect(screen.queryByRole("searchbox")).toBeNull();
  expect(draft).toHaveValue("draft text");
  expect(draft).toHaveFocus();
});

it("only opens find on the active run and treats query punctuation literally", async () => {
  await fixture();
  const chat = (active: boolean): React.JSX.Element => (
    <Chat
      runId="tab"
      connectionId="a"
      active={active}
      initialMessages={[
        {
          id: "one",
          role: "agent",
          content: "[docs](https://example.com/a.b) axb",
        },
      ]}
    />
  );
  const view = render(chat(false));
  fireEvent.keyDown(window, { key: "f", metaKey: true });
  expect(screen.queryByRole("searchbox")).toBeNull();
  view.rerender(chat(true));
  const overlay = document.createElement("div");
  overlay.className = "models-modal-overlay";
  overlay.getClientRects = vi.fn().mockReturnValue([new DOMRect()]);
  document.body.appendChild(overlay);
  try {
    fireEvent.keyDown(window, { key: "f", metaKey: true });
    expect(screen.queryByRole("searchbox")).toBeNull();
  } finally {
    overlay.remove();
  }
  fireEvent.keyDown(window, { key: "f", metaKey: true });
  const input = screen.getByRole("searchbox");
  fireEvent.change(input, { target: { value: "a.b" } });
  expect(screen.getByText("1/1")).toBeVisible();
  expect(
    view.container.querySelector(".chat-search-excerpt mark"),
  ).toHaveTextContent("a.b");
  fireEvent.keyDown(input, { key: "Escape", isComposing: true });
  expect(input).toBeVisible();
  fireEvent.click(screen.getByTitle("chat.searchClose"));
  expect(screen.queryByRole("searchbox")).toBeNull();
});

// @lat: [[main-process#App Chrome Helpers#Message copy target]]
it("copies the original bubble as raw Markdown after scrolling and discards stale menu targets", async () => {
  const { api } = await fixture();
  const chat = (active: boolean): React.JSX.Element => (
    <Chat
      active={active}
      runId="run"
      connectionId="a"
      profile="work"
      initialMessages={[
        { role: "user", id: "1", content: "**original question**" },
        { role: "agent", id: "2", content: "*other answer*" },
      ]}
    />
  );
  const view = render(chat(true));
  const user = await screen.findByText("original question");
  const agent = screen.getByText("other answer");
  const copy = (): void => api.onContextMenuCopyMessage.mock.lastCall![0]();

  fireEvent.contextMenu(user);
  fireEvent.scroll(view.container.querySelector(".chat-messages")!);
  copy();
  expect(api.copyToClipboard).toHaveBeenCalledExactlyOnceWith(
    "**original question**",
  );
  fireEvent.contextMenu(agent);
  copy();
  expect(api.copyToClipboard).toHaveBeenLastCalledWith("*other answer*");

  fireEvent.contextMenu(user);
  api.onContextMenuSelectBubble.mock.lastCall![0]({ x: 1, y: 2 });
  expect(window.getSelection()?.toString()).toBe("original question");
  window.getSelection()?.removeAllRanges();

  fireEvent.contextMenu(agent);
  fireEvent.contextMenu(view.container.querySelector("textarea")!);
  copy();
  fireEvent.contextMenu(user);
  const oldCopy = api.onContextMenuCopyMessage.mock.lastCall![0];
  view.rerender(chat(false));
  view.rerender(chat(true));
  oldCopy();
  copy();
  expect(api.copyToClipboard).toHaveBeenCalledTimes(2);
});
