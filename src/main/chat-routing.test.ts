// @vitest-environment node
import { createHash } from "crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatCatalog, type ChatRouteInput } from "../shared/chat-routing";
import { routingSample } from "../shared/chat-route-policy";
import {
  clearAllAccounts,
  getChatRoutingConsent,
  saveAccount,
  setChatRoutingConsent,
} from "./account-store";
import {
  cancelChatRoute,
  clearChatRoutes,
  createRoutingBridge,
  getChatRoutingQuota,
  prepareChatRoute,
} from "./chat-routing";

const state = vi.hoisted(() => ({ home: "", managed: false }));
vi.mock("./installer", () => ({
  get HERMES_HOME() {
    return state.home;
  },
  hermesRuntimeKind: () => (state.managed ? "managed" : "legacy"),
  hermesCliArgs: (args: string[]) => ["/test/hermes", ...args],
  hermesPythonArgs: (args: string[]) =>
    state.managed ? ["-I", "-c", "bootstrap", ...args] : args,
}));
vi.mock("electron", () => ({
  app: { isPackaged: false, getAppPath: () => process.cwd() },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString(),
  },
}));

const apiUrl = "https://example.test";
const request = vi.fn();
let bridge: NonNullable<ReturnType<typeof createRoutingBridge>>;

function login(id = "one", ageMs = 0): string {
  const token =
    Buffer.from(JSON.stringify({ uid: id, iat: Date.now() - ageMs })).toString(
      "base64url",
    ) + ".signature";
  saveAccount("work", {
    user: { id, name: null, email: null, avatarUrl: null },
    accessToken: token,
    apiUrl,
  });
  return token;
}

function input(
  text = "Investigate the GitHub deployment logs",
): ChatRouteInput {
  return {
    routingId: bridge.id,
    sessionId: "saved",
    text,
    tools: ["read_file", "search_files"],
    skills: ["github"],
  };
}

function enable(): string {
  const token = login();
  setChatRoutingConsent(true, "one");
  writeFileSync(join(bridge.directory, "ready"), "1");
  return token;
}

describe("Hermes One chat routing", () => {
  beforeEach(() => {
    state.home = mkdtempSync(join(tmpdir(), "routing-test-"));
    state.managed = false;
    vi.stubEnv("HERMES_API_URL", apiUrl);
    vi.stubGlobal("fetch", request.mockReset());
    bridge = createRoutingBridge(["dashboard"])!;
  });
  afterEach(() => {
    bridge.dispose();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.useRealTimers();
    rmSync(state.home, { recursive: true, force: true });
  });

  // @lat: [[chat-routing#Consent boundaries]]
  it("starts off, rejects stale toggles, and resets on a new login", async () => {
    expect(getChatRoutingConsent()).toBeNull();
    expect(() => setChatRoutingConsent(true, "one")).toThrow();
    login();
    expect(getChatRoutingConsent()).toEqual({
      accountId: "one",
      enabled: false,
    });
    expect(await prepareChatRoute(input())).toBeNull();
    expect(setChatRoutingConsent(true, "one")).toBe(true);
    expect(getChatRoutingConsent()).toEqual({
      accountId: "one",
      enabled: true,
    });
    expect(setChatRoutingConsent(false, "one")).toBe(false);
    login("two");
    expect(() => setChatRoutingConsent(true, "one")).toThrow();
    expect(getChatRoutingConsent()?.enabled).toBe(false);
    login("two", 31 * 86400000);
    expect(getChatRoutingConsent()).toBeNull();
    clearAllAccounts();
    expect(await prepareChatRoute(input())).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });

  // @lat: [[chat-routing#Launcher isolation]]
  it("keeps the managed bootstrap first and isolates each dashboard", async () => {
    expect(bridge.args).toEqual([
      expect.stringContaining("bootstrap.py"),
      "/test/hermes",
      "dashboard",
    ]);
    state.managed = true;
    const managed = createRoutingBridge(["serve"])!;
    try {
      expect(managed.args).toEqual([
        "-I",
        "-c",
        "bootstrap",
        expect.stringContaining("bootstrap.py"),
        "-m",
        "hermes_cli.main",
        "serve",
      ]);
      expect(managed.directory).not.toBe(bridge.directory);
      if (process.platform !== "win32")
        expect(statSync(bridge.directory).mode & 0o777).toBe(0o700);
      login();
      setChatRoutingConsent(true, "one");
      expect(await prepareChatRoute(input())).toBeNull();
      enable();
      expect(
        await prepareChatRoute({ ...input(), routingId: "unknown" }),
      ).toBeNull();
      expect(await prepareChatRoute(input("/secret"))).toBeNull();
      expect(
        await prepareChatRoute({ ...input(), tools: ["/path"] }),
      ).toBeNull();
      expect(request).not.toHaveBeenCalled();
    } finally {
      managed.dispose();
    }
    expect(existsSync(managed.directory)).toBe(false);
  });

  // @lat: [[chat-routing#Bounded inputs]]
  it("extracts names only, caps both lists together and never splits Unicode pairs", () => {
    expect(
      chatCatalog({
        tools: {
          unread: [
            "file",
            "file",
            { name: "private" },
            "/path",
            "x".repeat(97),
          ],
        },
        skills: { local: ["github"] },
        cwd: "secret",
      }),
    ).toEqual({ tools: ["file"], skills: ["github"] });
    expect(
      chatCatalog({
        tools: { local: Array.from({ length: 500 }, (_, i) => "t" + i) },
      })?.tools,
    ).toHaveLength(128);
    const long = Array.from({ length: 100 }, (_, i) => "a".repeat(90) + i);
    expect(
      chatCatalog({ skills: { all: long } })!.skills.join("").length,
    ).toBeLessThanOrEqual(4096);
    expect(routingSample("😃".repeat(512))).toBe("😃".repeat(512));
    expect(routingSample("😃".repeat(256) + "x" + "世".repeat(256))).toBe(
      "😃".repeat(256) + "世".repeat(256),
    );
    const many = Array.from({ length: 200 }, (_, i) => "name" + i);
    const balanced = chatCatalog({ tools: { a: many }, skills: { b: many } });
    expect(balanced?.tools).toHaveLength(64);
    expect(balanced?.skills).toHaveLength(64);
    expect(routingSample("hello")).toBe("hello");
  });

  // @lat: [[chat-routing#Local tickets]]
  it("requires consent even for local decisions and never contacts the backend for them", async () => {
    login();
    writeFileSync(join(bridge.directory, "ready"), "1");
    expect(await prepareChatRoute(input("Hello"))).toBeNull();
    expect(readdirSync(bridge.directory)).toEqual(["ready"]);
    setChatRoutingConsent(true, "one");
    for (const [text, tools] of [
      ["hey how’s things goin?", []],
      ["Thanks!", []],
      ["Read README.md", ["read_file"]],
      [
        "Search the web for today's top tech news",
        ["web_search", "web_extract"],
      ],
    ] as const) {
      const turn = {
        ...input(text),
        tools: ["read_file", "web_search", "web_extract", "terminal"],
      };
      const ticket = await prepareChatRoute(turn);
      expect(ticket).toBeTruthy();
      const file = readdirSync(bridge.directory).find((name) =>
        name.endsWith(".json"),
      )!;
      expect(
        JSON.parse(readFileSync(join(bridge.directory, file), "utf8")),
      ).toEqual({
        tools,
        skills: [],
        candidates: { tools: turn.tools, skills: turn.skills },
        expiresAt: expect.any(Number),
      });
      cancelChatRoute(ticket!);
    }
    expect(request).not.toHaveBeenCalled();
    expect(readdirSync(bridge.directory)).toEqual(["ready"]);
  });

  // @lat: [[chat-routing#Selective requests]]
  it("gives Jev authority over only its shortlist and ignores a response naming another installed tool", async () => {
    enable();
    const turn = {
      ...input(),
      tools: [
        "unrelated_private_action",
        "read_file",
        "search_files",
        "patch",
        "terminal",
        "execute_code",
      ],
      skills: [
        "private",
        ...Array.from({ length: 80 }, (_, i) => "deployment-helper-" + i),
      ],
    };
    request.mockResolvedValueOnce(
      Response.json({
        type: "code",
        tools: ["unrelated_private_action"],
        skills: [],
      }),
    );
    expect(await prepareChatRoute(turn)).toBeNull();
    expect(readdirSync(bridge.directory)).toEqual(["ready"]);
    request.mockResolvedValueOnce(
      Response.json({ type: "code", tools: ["terminal"], skills: [] }),
    );
    expect(await prepareChatRoute(turn)).toBeTruthy();
    const { message, ...names } = JSON.parse(request.mock.calls[1][1].body);
    expect(message).toBe(turn.text);
    expect(names.tools).toContain("terminal");
    expect(names.tools).not.toContain("unrelated_private_action");
    expect(names.skills).not.toContain("private");
    expect(names.tools.length + names.skills.length).toBe(10);
    const file = readdirSync(bridge.directory).find((name) =>
      name.endsWith(".json"),
    )!;
    expect(
      JSON.parse(readFileSync(join(bridge.directory, file), "utf8")).candidates,
    ).toEqual(names);
  });

  // @lat: [[chat-routing#Unclassified prompts]]
  it("preserves the normal catalog for context, missing local capabilities, secrets and no meaningful choice", async () => {
    enable();
    for (const text of [
      "Continue",
      "do it again",
      "Fix it",
      "What is Jupiter?",
      "Read the previous file",
      "Search the web for music",
      "Find the calendar",
      "Check the deployment logs with API_KEY=synthetic",
      "hello\n" + "A".repeat(10000),
    ]) {
      expect(await prepareChatRoute(input(text))).toBeNull();
    }
    expect(
      await prepareChatRoute({ ...input(), tools: ["read_file"], skills: [] }),
    ).toBeNull();
    expect(request).not.toHaveBeenCalled();
    expect(readdirSync(bridge.directory)).toEqual(["ready"]);
  });

  // @lat: [[chat-routing#Private ticket]]
  it("sends a bounded sample to the backend and writes only a short-lived selection", async () => {
    const token = enable();
    const start = input().text + " ";
    const first = start + "🌳".repeat(256 - start.length);
    const text = first + "omitted\n".repeat(1000) + "z".repeat(256);
    request.mockResolvedValue(
      Response.json({ type: "code", tools: ["read_file"], skills: ["github"] }),
    );
    const ticket = await prepareChatRoute(input(text));
    expect(ticket).toBeTruthy();
    expect(request).toHaveBeenCalledTimes(1);
    const [url, init] = request.mock.calls[0];
    expect(url).toBe(apiUrl + "/api/chat/route");
    expect(init.redirect).toBe("error");
    expect(init.headers.authorization).toBe("Bearer " + token);
    expect(JSON.parse(init.body)).toEqual({
      message: first + "z".repeat(256),
      tools: input().tools,
      skills: input().skills,
    });
    const digest = createHash("sha256")
      .update("saved\0" + text)
      .digest("hex");
    const path = join(bridge.directory, digest + ".json");
    if (process.platform !== "win32")
      expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({
      tools: ["read_file"],
      skills: ["github"],
      candidates: { tools: input().tools, skills: input().skills },
      expiresAt: expect.any(Number),
    });
    cancelChatRoute(ticket!);
    expect(readdirSync(bridge.directory)).toEqual(["ready"]);
  });

  const midnight = Date.parse("2026-12-15T00:00:00Z");
  const exhausted = { limit: 10, remaining: 0, resetAt: midnight };
  function dailyHeaders(remaining: number): HeadersInit {
    return {
      "X-Chat-Route-Limit": "10",
      "X-Chat-Route-Remaining": String(remaining),
      "X-Chat-Route-Reset-At": String(midnight),
    };
  }

  // @lat: [[chat-routing#Final attempt]]
  it("uses the final ticket, skips future sends across restarts and resumes automatically at midnight UTC", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(midnight - 1000);
    enable();
    request.mockResolvedValueOnce(
      Response.json(
        { type: "code", tools: ["read_file"], skills: [] },
        { headers: dailyHeaders(0) },
      ),
    );
    const ticket = await prepareChatRoute(input());
    expect(ticket).toBeTruthy();
    expect(getChatRoutingConsent()).toEqual({
      accountId: "one",
      enabled: true,
      quota: exhausted,
    });
    expect(
      await prepareChatRoute(input("Debug the deployment logs")),
    ).toBeNull();
    const local = await prepareChatRoute(input("Read README.md"));
    expect(local).toBeTruthy();
    cancelChatRoute(local!);
    expect(getChatRoutingConsent()?.quota).toEqual(exhausted);
    setChatRoutingConsent(false, "one");
    setChatRoutingConsent(true, "one");
    vi.resetModules();
    const restarted = await import("./account-store");
    expect(restarted.getChatRoutingConsent()?.quota).toEqual(exhausted);
    expect(
      await prepareChatRoute(input("Review the GitHub deployment")),
    ).toBeNull();
    expect(request).toHaveBeenCalledOnce();
    vi.setSystemTime(midnight);
    expect(getChatRoutingConsent()).toEqual({
      accountId: "one",
      enabled: true,
    });
    request.mockResolvedValueOnce(
      Response.json({ type: "code", tools: ["read_file"], skills: [] }),
    );
    expect(
      await prepareChatRoute(input("Check the deployment logs")),
    ).toBeTruthy();
    expect(request).toHaveBeenCalledTimes(2);
  });

  // @lat: [[chat-routing#Last attempt fallback]]
  it.each([429, 422, 502, 504])(
    "pauses locally on an exhausted response with status %i, including usage on other devices",
    async (status) => {
      vi.useFakeTimers();
      vi.setSystemTime(midnight - 1000);
      enable();
      request.mockResolvedValueOnce(
        Response.json(
          { error: "unavailable" },
          { status, headers: dailyHeaders(0) },
        ),
      );
      expect(await prepareChatRoute(input())).toBeNull();
      expect(
        await prepareChatRoute(input("Inspect the deployment")),
      ).toBeNull();
      expect(request).toHaveBeenCalledOnce();
      expect(getChatRoutingConsent()?.quota).toEqual(exhausted);
      login("two");
      setChatRoutingConsent(true, "two");
      request.mockResolvedValueOnce(
        Response.json({ type: "code", tools: ["read_file"], skills: [] }),
      );
      expect(
        await prepareChatRoute(input("Investigate a deployment error")),
      ).toBeTruthy();
    },
  );

  // @lat: [[chat-routing#Quota response validation]]
  it("does not mistake burst limits or missing or malformed headers for the daily pause", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(midnight - 1000);
    enable();
    for (const headers of [
      dailyHeaders(3),
      {},
      { ...dailyHeaders(0), "X-Chat-Route-Remaining": "" },
      { ...dailyHeaders(0), "X-Chat-Route-Reset-At": String(midnight - 2000) },
      {
        ...dailyHeaders(0),
        "X-Chat-Route-Reset-At": String(midnight + 86400000),
      },
    ]) {
      request.mockResolvedValueOnce(
        Response.json({ error: "rate_limited" }, { status: 429, headers }),
      );
      expect(await prepareChatRoute(input())).toBeNull();
      expect(getChatRoutingConsent()?.quota).toBeUndefined();
    }
    expect(request).toHaveBeenCalledTimes(5);
  });

  // @lat: [[chat-routing#Provider recovery]]
  it("reports missing server configuration without caching it as exhaustion", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(midnight - 1000);
    enable();
    const full = { ...exhausted, remaining: exhausted.limit };
    const unavailable = { ...full, providerAvailable: false };
    request.mockResolvedValueOnce(Response.json(unavailable));
    expect(await getChatRoutingQuota("one")).toEqual(unavailable);
    expect(getChatRoutingConsent()).toEqual({
      accountId: "one",
      enabled: true,
    });
    request.mockResolvedValueOnce(Response.json(full));
    expect(await getChatRoutingQuota("one")).toEqual(full);
  });

  // @lat: [[chat-routing#Quota refresh]]
  it("fetches only the signed-in user's allowance without submitting a prompt, and respects a higher limit", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(midnight - 1000);
    expect(await getChatRoutingQuota("one")).toBeNull();
    const token = login();
    expect(await getChatRoutingQuota("two")).toBeNull();
    expect(request).not.toHaveBeenCalled();
    request.mockResolvedValueOnce(
      Response.json({ ...exhausted, unknown: "ignored" }),
    );
    expect(await getChatRoutingQuota("one")).toEqual(exhausted);
    const [url, init] = request.mock.calls[0];
    expect(url).toBe(apiUrl + "/api/chat/route/quota");
    expect(init.headers.authorization).toBe("Bearer " + token);
    expect(init.redirect).toBe("error");
    expect(init.body).toBeUndefined();
    expect(getChatRoutingConsent()?.enabled).toBe(false);
    request.mockResolvedValueOnce(
      Response.json({ ...exhausted, remaining: 1 }),
    );
    expect(await getChatRoutingQuota("one")).toEqual(exhausted);
    const raised = { ...exhausted, limit: 25, remaining: 15 };
    request.mockResolvedValueOnce(Response.json(raised));
    expect(await getChatRoutingQuota("one")).toEqual(raised);
    expect(getChatRoutingConsent()?.quota).toBeUndefined();
    request.mockImplementationOnce(async () => {
      login("two");
      return Response.json(exhausted);
    });
    expect(await getChatRoutingQuota("one")).toBeNull();
    expect(getChatRoutingConsent()).toEqual({
      accountId: "two",
      enabled: false,
    });
  });

  // @lat: [[chat-routing#Failure recovery]]
  it("rejects errors, stale accounts, unknown tools, and unsafe or incomplete answers", async () => {
    enable();
    for (const answer of [
      { type: "chat", skills: [], tools: ["unknown"] },
      { type: "code", skills: [], tools: [] },
      { type: "chat", skills: [], tools: [] },
      { type: "chat", skills: [], tools: [], instruction: "bad" },
      { type: "chat", tools: [], skills: ["unknown"] },
      { type: "other", tools: [], skills: [] },
      { type: "task", tools: ["search_files", "search_files"], skills: [] },
    ]) {
      request.mockResolvedValueOnce(Response.json(answer));
      expect(await prepareChatRoute(input())).toBeNull();
    }
    request
      .mockResolvedValueOnce(new Response("", { status: 503 }))
      .mockResolvedValueOnce(new Response("not JSON"))
      .mockRejectedValueOnce(new Error("offline"));
    for (let i = 0; i < 3; i++)
      expect(await prepareChatRoute(input())).toBeNull();
    request.mockImplementationOnce(async () => {
      login("two");
      return Response.json({ type: "code", tools: ["read_file"], skills: [] });
    });
    expect(await prepareChatRoute(input())).toBeNull();
    expect(readdirSync(bridge.directory)).toEqual(["ready"]);
  });

  // @lat: [[chat-routing#Bounded wait]]
  it("abandons a stalled response and forgets late results and pending routes on opt-out", async () => {
    vi.useFakeTimers();
    enable();
    let complete!: (response: Response) => void;
    request.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          complete = resolve;
        }),
    );
    const stalled = prepareChatRoute(input());
    await vi.advanceTimersByTimeAsync(1800);
    expect(await stalled).toBeNull();
    expect(request.mock.calls[0][1].signal.aborted).toBe(true);
    complete(Response.json({ type: "code", tools: ["read_file"], skills: [] }));
    await vi.advanceTimersByTimeAsync(100);
    const inflight = prepareChatRoute(input());
    setChatRoutingConsent(false, "one");
    clearChatRoutes();
    expect(await inflight).toBeNull();
    expect(await prepareChatRoute(input())).toBeNull();
    expect(request).toHaveBeenCalledTimes(2);
    expect(readdirSync(bridge.directory)).toEqual(["ready"]);
  });

  // @lat: [[chat-routing#Identical prompts]]
  it("isolates repeated prompts and expires an unclaimed plan", async () => {
    vi.useFakeTimers();
    enable();
    request.mockImplementation(async () =>
      Response.json({ type: "code", tools: ["read_file"], skills: [] }),
    );
    const original = await prepareChatRoute(input());
    expect(original).toBeTruthy();
    const file = readdirSync(bridge.directory).find((name) =>
      name.endsWith(".json"),
    )!;
    unlinkSync(join(bridge.directory, file));
    await vi.advanceTimersByTimeAsync(5000);
    expect(await prepareChatRoute(input())).toBeTruthy();
    cancelChatRoute(original!);
    await vi.advanceTimersByTimeAsync(25000);
    expect(readdirSync(bridge.directory)).toContain(file);
    await vi.advanceTimersByTimeAsync(5000);
    expect(readdirSync(bridge.directory)).toEqual(["ready"]);
  });
});
