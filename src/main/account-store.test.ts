// @vitest-environment node
// @lat: [[hermes-account-login#Tests]]

import { existsSync, mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockState = vi.hoisted(() => ({
  hermesHome: "",
  encryptionAvailable: true,
}));

vi.mock("./installer", () => ({
  get HERMES_HOME() {
    return mockState.hermesHome;
  },
}));

// Reversible fake of the OS keychain: encrypt prefixes, decrypt strips it.
vi.mock("electron", () => ({
  safeStorage: {
    isEncryptionAvailable: () => mockState.encryptionAvailable,
    encryptString: (value: string) => Buffer.from(`enc:${value}`, "utf-8"),
    decryptString: (buf: Buffer) => buf.toString("utf-8").replace(/^enc:/, ""),
  },
}));

describe("account store", () => {
  beforeEach(() => {
    vi.stubEnv("DEV", false);
    mockState.hermesHome = mkdtempSync(join(tmpdir(), "hermes-account-"));
    mockState.encryptionAvailable = true;
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(mockState.hermesHome, { recursive: true, force: true });
  });

  async function store(): Promise<typeof import("./account-store")> {
    return import("./account-store");
  }

  const user = {
    id: "u1",
    email: "a@b.com",
    name: "Ada",
    avatarUrl: null,
  };

  it("returns null when signed out", async () => {
    const s = await store();
    expect(s.getAccount("default")).toBeNull();
    expect(s.getAccessToken("default")).toBeNull();
  });

  it("persists a session and exposes the public profile without the token", async () => {
    const s = await store();
    s.saveAccount("default", {
      apiUrl: "http://localhost:3002",
      accessToken: "secret-token",
      user,
    });

    const account = s.getAccount("default");
    expect(account).toEqual({ apiUrl: "http://localhost:3002", user });
    // Token is never part of the public shape.
    expect(JSON.stringify(account)).not.toContain("secret-token");
  });

  it("round-trips the encrypted access token", async () => {
    const s = await store();
    s.saveAccount("default", {
      apiUrl: "http://localhost:3002",
      accessToken: "secret-token",
      user,
    });
    expect(s.getAccessToken("default")).toBe("secret-token");
  });

  // @lat: [[hermes-account-login#Tests#Separates debug and release sessions]]
  it("keeps separate debug sessions scoped to the configured backend", async () => {
    const release = await store();
    release.saveAccount("default", {
      apiUrl: "https://api.hermesone.org",
      accessToken: "release-token",
      user,
    });

    vi.stubEnv("DEV", true);
    vi.stubEnv("HERMES_API_URL", undefined);
    vi.resetModules();
    const debug = await store();
    expect(debug.findAccountProfile()).toBeNull();
    expect(debug.getAccessToken("default")).toBeNull();
    debug.saveAccount("default", {
      apiUrl: "http://localhost:3010",
      accessToken: "debug-token",
      user,
    });
    expect(debug.getAccessToken("default")).toBe("debug-token");

    vi.stubEnv("HERMES_API_URL", "http://localhost:9999");
    expect(debug.findAccountProfile()).toBeNull();
    expect(debug.getAccessToken("default")).toBeNull();
    vi.stubEnv("HERMES_API_URL", undefined);
    debug.clearAllAccounts();

    vi.stubEnv("DEV", false);
    vi.resetModules();
    expect((await store()).getAccessToken("default")).toBe("release-token");
  });

  it("normalizes a stored remote http:// apiUrl to https on read", async () => {
    const s = await store();
    // Simulate a login persisted before the http→https fix.
    s.saveAccount("default", {
      apiUrl: "http://api.hermesone.org",
      accessToken: "secret-token",
      user,
    });
    // Sync fetches this apiUrl; http would strip the bearer on the redirect.
    expect(s.getAccount("default")?.apiUrl).toBe("https://api.hermesone.org");
  });

  it("clears the account on logout", async () => {
    const s = await store();
    s.saveAccount("default", {
      apiUrl: "http://localhost:3002",
      accessToken: "secret-token",
      user,
    });
    s.clearAccount("default");
    expect(s.getAccount("default")).toBeNull();
    expect(existsSync(join(mockState.hermesHome, "account.json"))).toBe(false);
  });

  // @lat: [[agent-sync#Tests#Locates the account app-wide]]
  it("finds the account wherever it was saved (default home first)", async () => {
    const s = await store();
    expect(s.findAccountProfile()).toBeNull();

    // Saved under a named profile only.
    s.saveAccount("work", {
      apiUrl: "http://localhost:3002",
      accessToken: "t1",
      user,
    });
    expect(s.findAccountProfile()).toBe("work");

    // The default home wins once it has an account too.
    s.saveAccount("default", {
      apiUrl: "http://localhost:3002",
      accessToken: "t2",
      user,
    });
    expect(s.findAccountProfile()).toBe("default");
  });

  // @lat: [[hermes-account-login#Tests#Signs out everywhere]]
  it("clearAllAccounts signs out every profile holding an account", async () => {
    const s = await store();
    // Two sign-ins on different profiles leave two account files.
    s.saveAccount("work", {
      apiUrl: "http://localhost:3002",
      accessToken: "t1",
      user,
    });
    s.saveAccount("default", {
      apiUrl: "http://localhost:3002",
      accessToken: "t2",
      user,
    });
    s.clearAllAccounts();
    expect(s.findAccountProfile()).toBeNull();
    expect(s.getAccount("work")).toBeNull();
    expect(s.getAccount("default")).toBeNull();
  });

  it("refuses to save when secure storage is unavailable", async () => {
    mockState.encryptionAvailable = false;
    const s = await store();
    expect(() =>
      s.saveAccount("default", {
        apiUrl: "http://localhost:3002",
        accessToken: "secret-token",
        user,
      }),
    ).toThrow(/secure storage/i);
  });
});
