import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { join } from "path";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { load } from "js-yaml";

// Regression tests for issue #247: getConfigValue/setConfigValue used
// a loose `^\s*<key>:` regex against the whole file, so:
//   - Dotted paths (e.g. "agent.service_tier") never matched, since the
//     regex looked for a literal `agent.service_tier:` line that doesn't
//     exist in real YAML.
//   - Flat keys leaked across blocks: the first occurrence at any indent
//     won, regardless of which YAML block it lived in.
//
// The replacement is a small dotted-path navigator: each segment must
// appear at strictly-greater indent than its parent's line, and
// single-segment keys are pinned to column 0 (top-level only) so they
// can't silently match a nested occurrence.

const TEST_DIR = join(tmpdir(), `hermes-test-config-paths-${Date.now()}`);

async function importConfigWithHome(
  home: string,
): Promise<typeof import("../src/main/config")> {
  vi.resetModules();
  process.env.HERMES_HOME = home;
  return await import("../src/main/config");
}

beforeEach(() => {
  mkdirSync(TEST_DIR, { recursive: true });
});

afterEach(() => {
  delete process.env.HERMES_HOME;
  vi.resetModules();
  rmSync(TEST_DIR, { recursive: true, force: true });
});

describe("quoted config round trips", () => {
  it.each([
    'http://proxy/path?name="quoted"',
    String.raw`C:\Users\Renquan\workspace`,
    "it's #work",
    "line one\nline two",
    "  padded value  ",
  ])("reads a newly written scalar exactly: %j", async (value) => {
    writeFileSync(join(TEST_DIR, "config.yaml"), "network:\n");
    const { getConfigValue, setConfigValue } =
      await importConfigWithHome(TEST_DIR);
    setConfigValue("network.proxy", value);
    expect(getConfigValue("network.proxy")).toBe(value);
  });
});

describe("safe nested scalar insertion", () => {
  it.each([
    "network: {}\nother: true\n",
    "network: {} # keep\r\nother: true\r\n",
    "network: { }# keep\nother: true\n",
    "network:\n  timeout: 20",
    "network:\n    timeout: 20\nother: true\n",
    "network:\n# keep\n    timeout: 20\nother: true\n",
  ])("inserts one child into a valid existing document: %j", async (before) => {
    writeFileSync(join(TEST_DIR, "config.yaml"), before);
    const { setConfigValue } = await importConfigWithHome(TEST_DIR);
    setConfigValue("network.proxy", "http://localhost:8080");
    const after = readFileSync(join(TEST_DIR, "config.yaml"), "utf8");
    const parsed = load(after) as {
      network: { proxy: string; timeout?: number };
      other?: boolean;
    };
    expect(parsed.network.proxy).toBe("http://localhost:8080");
    if (before.includes("timeout")) expect(parsed.network.timeout).toBe(20);
    if (before.includes("other")) expect(parsed.other).toBe(true);
    if (before.includes("# keep")) expect(after).toContain("# keep");
  });

  it.each([
    "network: {timeout: 20}\n",
    "network: disabled\n",
    '"network": {}\n',
    String.raw`"netw\u006Frk": {}` + "\n",
    "network:\n  - one\n",
    "network:\n- one\n",
    "network:\r\n# keep comment\r\n- one\r\n",
    'network:\n  "proxy": old\n',
  ])(
    "refuses unsupported parent syntax without replacing it: %j",
    async (before) => {
      writeFileSync(join(TEST_DIR, "config.yaml"), before);
      const { setConfigValue } = await importConfigWithHome(TEST_DIR);
      expect(() =>
        setConfigValue("network.proxy", "http://localhost:8080"),
      ).toThrow();
      expect(readFileSync(join(TEST_DIR, "config.yaml"), "utf8")).toBe(before);
    },
  );
});

describe("nested settings preserve YAML document boundaries", () => {
  // @lat: [[provider-setup#Direct nested setting insertion#Nested settings preserve document boundaries]]
  it.each([
    [
      "\uFEFFnetwork:\n  timeout: 20\n",
      '\uFEFFnetwork:\n  timeout: 20\n  proxy: "new"\n',
    ],
    [
      "\uFEFFnetwork: {} # parent\r\n",
      '\uFEFFnetwork: # parent\r\n  proxy: "new"\r\n',
    ],
    ['\uFEFFnetwork:\n  proxy: "old"\n', '\uFEFFnetwork:\n  proxy: "new"\n'],
    [
      "\uFEFF--- # start\r\nother: true\r\n... # end\r\n# trailer",
      '\uFEFF--- # start\r\nother: true\r\nnetwork:\r\n  proxy: "new"\r\n... # end\r\n# trailer',
    ],
    ["---", '---\nnetwork:\n  proxy: "new"\n'],
  ])("preserves the document layout in %j", async (before, expected) => {
    const file = join(TEST_DIR, "config.yaml");
    writeFileSync(file, before);
    const { getConfigValue, setConfigValue } =
      await importConfigWithHome(TEST_DIR);
    setConfigValue("network.proxy", "new");
    const after = readFileSync(file, "utf8");

    expect(after).toBe(expected);
    expect(load(after)).toMatchObject({ network: { proxy: "new" } });
    expect(getConfigValue("network.proxy")).toBe("new");
  });
});

describe("nested insertion respects YAML ownership", () => {
  it.each([
    'network:\n  fallback:\n    "proxy": nested\n',
    'network:\n  note: |\n    "proxy": text\n',
    `network:\n  note: "first\n  'proxy': text\n  last"\n`,
  ])(
    "keeps unrelated nested or multiline text when inserting: %j",
    async (before) => {
      const parsedBefore = load(before) as { network: Record<string, unknown> };
      writeFileSync(join(TEST_DIR, "config.yaml"), before);
      const { setConfigValue } = await importConfigWithHome(TEST_DIR);
      setConfigValue("network.proxy", "http://localhost:8080");
      const after = readFileSync(join(TEST_DIR, "config.yaml"), "utf8");
      expect(load(after)).toEqual({
        network: { ...parsedBefore.network, proxy: "http://localhost:8080" },
      });
      expect(after).toContain(before.trimEnd());
    },
  );
});

describe("getConfigValue — dotted paths (issue #247)", () => {
  it("resolves a 2-segment path: agent.service_tier", async () => {
    writeFileSync(
      join(TEST_DIR, "config.yaml"),
      ["agent:", "  service_tier: fast", "  max_turns: 60", ""].join("\n"),
    );

    const { getConfigValue } = await importConfigWithHome(TEST_DIR);
    expect(getConfigValue("agent.service_tier")).toBe("fast");
  });

  it("resolves a 2-segment path with quoted value: memory.provider", async () => {
    writeFileSync(
      join(TEST_DIR, "config.yaml"),
      ["memory:", '  provider: "honcho"', "  memory_enabled: true", ""].join(
        "\n",
      ),
    );

    const { getConfigValue } = await importConfigWithHome(TEST_DIR);
    expect(getConfigValue("memory.provider")).toBe("honcho");
  });

  it("resolves a 3-segment path: agent.personalities.helpful", async () => {
    // YAML allows arbitrary nesting; the navigator should descend correctly.
    writeFileSync(
      join(TEST_DIR, "config.yaml"),
      [
        "agent:",
        "  max_turns: 60",
        "  personalities:",
        "    helpful: 'You are a helpful assistant.'",
        "    concise: 'Be brief.'",
        "",
      ].join("\n"),
    );

    const { getConfigValue } = await importConfigWithHome(TEST_DIR);
    expect(getConfigValue("agent.personalities.helpful")).toBe(
      "You are a helpful assistant.",
    );
    expect(getConfigValue("agent.personalities.concise")).toBe("Be brief.");
  });

  it("returns null when the parent block is absent", async () => {
    writeFileSync(
      join(TEST_DIR, "config.yaml"),
      ["display:", "  compact: true", ""].join("\n"),
    );

    const { getConfigValue } = await importConfigWithHome(TEST_DIR);
    expect(getConfigValue("agent.service_tier")).toBeNull();
  });

  it("returns null when the leaf key is absent under an existing block", async () => {
    writeFileSync(
      join(TEST_DIR, "config.yaml"),
      ["agent:", "  max_turns: 60", ""].join("\n"),
    );

    const { getConfigValue } = await importConfigWithHome(TEST_DIR);
    expect(getConfigValue("agent.service_tier")).toBeNull();
  });

  it("does not cross a block boundary mid-walk", async () => {
    // service_tier appears as a top-level key AFTER the agent block —
    // it shouldn't satisfy "agent.service_tier" because it isn't nested
    // under agent.
    writeFileSync(
      join(TEST_DIR, "config.yaml"),
      ["agent:", "  max_turns: 60", "service_tier: top-level-orphan", ""].join(
        "\n",
      ),
    );

    const { getConfigValue } = await importConfigWithHome(TEST_DIR);
    expect(getConfigValue("agent.service_tier")).toBeNull();
  });

  // getYamlPath enforces direct-child depth: a dotted path's leaf must be a
  // direct child of its parent block, not a grandchild nested deeper down.
  it("ignores grandchildren — agent.service_tier matches only direct child", async () => {
    writeFileSync(
      join(TEST_DIR, "config.yaml"),
      [
        "agent:",
        "  max_turns: 60",
        "  fallback:",
        "    service_tier: nested-deeper",
        "",
      ].join("\n"),
    );

    const { getConfigValue } = await importConfigWithHome(TEST_DIR);
    expect(getConfigValue("agent.service_tier")).toBeNull();
    expect(getConfigValue("agent.fallback.service_tier")).toBe("nested-deeper");
  });
});

describe("getConfigValue — flat keys pinned to top level", () => {
  it("reads a true top-level key", async () => {
    writeFileSync(
      join(TEST_DIR, "config.yaml"),
      ["timezone: 'America/New_York'", "agent:", "  max_turns: 60", ""].join(
        "\n",
      ),
    );

    const { getConfigValue } = await importConfigWithHome(TEST_DIR);
    expect(getConfigValue("timezone")).toBe("America/New_York");
  });

  // Flat (single-segment) keys are pinned to column 0, so a nested
  // occurrence of the same name must not be returned.
  it("does NOT match a nested occurrence when called with a flat key", async () => {
    writeFileSync(
      join(TEST_DIR, "config.yaml"),
      ["agent:", "  service_tier: fast", "  max_turns: 60", ""].join("\n"),
    );

    const { getConfigValue } = await importConfigWithHome(TEST_DIR);
    expect(getConfigValue("service_tier")).toBeNull();
  });

  it("does NOT pick the first nested occurrence across siblings", async () => {
    writeFileSync(
      join(TEST_DIR, "config.yaml"),
      [
        "telegram:",
        "  service_tier: 'oops-not-agent'",
        "agent:",
        "  service_tier: fast",
        "",
      ].join("\n"),
    );

    const { getConfigValue } = await importConfigWithHome(TEST_DIR);
    expect(getConfigValue("service_tier")).toBeNull();
    expect(getConfigValue("agent.service_tier")).toBe("fast");
    expect(getConfigValue("telegram.service_tier")).toBe("oops-not-agent");
  });
});

describe("setConfigValue — dotted paths", () => {
  it("updates agent.service_tier in place without touching siblings", async () => {
    writeFileSync(
      join(TEST_DIR, "config.yaml"),
      [
        "agent:",
        "  service_tier: fast",
        "  max_turns: 60",
        "  reasoning_effort: medium",
        "",
      ].join("\n"),
    );

    const { setConfigValue, getConfigValue } =
      await importConfigWithHome(TEST_DIR);
    setConfigValue("agent.service_tier", "normal");

    const after = readFileSync(join(TEST_DIR, "config.yaml"), "utf-8");
    expect(after).toContain('service_tier: "normal"');
    expect(after).toContain("max_turns: 60");
    expect(after).toContain("reasoning_effort: medium");
    expect(getConfigValue("agent.service_tier")).toBe("normal");
  });

  it("does not write a sibling block's same-named key", async () => {
    // Old setConfigValue would have replaced telegram.service_tier
    // (the first match anywhere) when asked to set agent.service_tier.
    writeFileSync(
      join(TEST_DIR, "config.yaml"),
      [
        "telegram:",
        "  service_tier: 'leave-me-alone'",
        "agent:",
        "  service_tier: fast",
        "",
      ].join("\n"),
    );

    const { setConfigValue } = await importConfigWithHome(TEST_DIR);
    setConfigValue("agent.service_tier", "normal");

    const after = readFileSync(join(TEST_DIR, "config.yaml"), "utf-8");
    expect(after).toContain("service_tier: 'leave-me-alone'");
    expect(after).toContain('service_tier: "normal"');
  });

  it("creates a missing direct nested key under an existing parent block", async () => {
    writeFileSync(
      join(TEST_DIR, "config.yaml"),
      [
        "network:",
        "  force_ipv4: false",
        "security:",
        "  redact_secrets: true",
        "",
      ].join("\n"),
    );

    const { setConfigValue, getConfigValue } =
      await importConfigWithHome(TEST_DIR);
    setConfigValue("network.proxy", "socks5://127.0.0.1:1080");

    const after = readFileSync(join(TEST_DIR, "config.yaml"), "utf-8");
    expect(after).toContain("network:\n  force_ipv4: false\n");
    expect(after).toContain('  proxy: "socks5://127.0.0.1:1080"\nsecurity:');
    expect(getConfigValue("network.proxy")).toBe("socks5://127.0.0.1:1080");
  });

  it("creates a missing direct nested key with a new parent block", async () => {
    const before = ["display:", "  compact: true", ""].join("\n");
    writeFileSync(join(TEST_DIR, "config.yaml"), before);

    const { setConfigValue, getConfigValue } =
      await importConfigWithHome(TEST_DIR);
    setConfigValue("network.proxy", "http://proxy:8080");

    const after = readFileSync(join(TEST_DIR, "config.yaml"), "utf-8");
    expect(after).toContain("display:\n  compact: true\n");
    expect(after).toContain('network:\n  proxy: "http://proxy:8080"\n');
    expect(getConfigValue("network.proxy")).toBe("http://proxy:8080");
  });

  it("quotes created nested values safely", async () => {
    writeFileSync(join(TEST_DIR, "config.yaml"), ["network:", ""].join("\n"));

    const { setConfigValue } = await importConfigWithHome(TEST_DIR);
    setConfigValue("network.proxy", 'http://proxy:8080/path?name="quoted"');

    const after = readFileSync(join(TEST_DIR, "config.yaml"), "utf-8");
    expect(after).toContain(
      '  proxy: "http://proxy:8080/path?name=\\"quoted\\""\n',
    );
  });

  it("is a no-op for deeper missing nested paths", async () => {
    const before = ["agent:", "  max_turns: 60", ""].join("\n");
    writeFileSync(join(TEST_DIR, "config.yaml"), before);

    const { setConfigValue } = await importConfigWithHome(TEST_DIR);
    setConfigValue("agent.fallback.service_tier", "fast");

    const after = readFileSync(join(TEST_DIR, "config.yaml"), "utf-8");
    expect(after).toBe(before);
  });

  it("invalidates the readEnv-cousin cache so the next read sees the change", async () => {
    writeFileSync(
      join(TEST_DIR, "config.yaml"),
      ["agent:", "  service_tier: fast", ""].join("\n"),
    );

    const { getConfigValue, setConfigValue } =
      await importConfigWithHome(TEST_DIR);
    expect(getConfigValue("agent.service_tier")).toBe("fast");
    setConfigValue("agent.service_tier", "priority");
    expect(getConfigValue("agent.service_tier")).toBe("priority");
  });
});

describe("setConfigValue — flat keys", () => {
  it("updates a top-level key in place", async () => {
    writeFileSync(
      join(TEST_DIR, "config.yaml"),
      ["timezone: 'America/New_York'", "agent:", "  max_turns: 60", ""].join(
        "\n",
      ),
    );

    const { setConfigValue } = await importConfigWithHome(TEST_DIR);
    setConfigValue("timezone", "UTC");

    const after = readFileSync(join(TEST_DIR, "config.yaml"), "utf-8");
    expect(after).toContain('timezone: "UTC"');
    expect(after).toContain("max_turns: 60");
  });

  it("appends a new top-level key when missing", async () => {
    writeFileSync(
      join(TEST_DIR, "config.yaml"),
      ["agent:", "  max_turns: 60", ""].join("\n"),
    );

    const { setConfigValue, getConfigValue } =
      await importConfigWithHome(TEST_DIR);
    setConfigValue("timezone", "UTC");

    expect(getConfigValue("timezone")).toBe("UTC");
  });

  it("does NOT overwrite a same-named nested key when called with a flat key", async () => {
    writeFileSync(
      join(TEST_DIR, "config.yaml"),
      ["agent:", "  service_tier: fast", ""].join("\n"),
    );

    const { setConfigValue } = await importConfigWithHome(TEST_DIR);
    setConfigValue("service_tier", "PROBE");

    const after = readFileSync(join(TEST_DIR, "config.yaml"), "utf-8");
    // Old code would have rewritten `  service_tier: fast` → `  service_tier: "PROBE"`.
    expect(after).toContain("service_tier: fast");
    // The flat key is appended at top level instead.
    expect(after).toMatch(/^service_tier: "PROBE"$/m);
  });
});

describe("quoted config write boundaries", () => {
  // @lat: [[provider-setup#Configuration write comment boundaries]]
  it.each(["proxy", "network.proxy"])(
    "replaces the complete quoted scalar at %s",
    async (key) => {
      const nested = key.includes(".");
      const before = `${nested ? "network:\n  " : ""}proxy: ${JSON.stringify('https://old.test/?q="a # b"#fragment')}  # keep this comment\n${nested ? "  " : ""}timeout: 20\n`;
      writeFileSync(join(TEST_DIR, "config.yaml"), before);
      const { setConfigValue } = await importConfigWithHome(TEST_DIR);
      setConfigValue(key, "https://new.test/#new");
      const after = readFileSync(join(TEST_DIR, "config.yaml"), "utf8");
      expect(after).toContain(
        'proxy: "https://new.test/#new"  # keep this comment',
      );
      expect(load(after)).toEqual(
        nested
          ? { network: { proxy: "https://new.test/#new", timeout: 20 } }
          : { proxy: "https://new.test/#new", timeout: 20 },
      );
    },
  );
});

describe("additional scalar write forms", () => {
  it.each([
    "https://old.test/#fragment  # keep",
    "'it''s #literal'  # keep",
    "  # keep",
  ])("preserves only the external comment from %s", async (raw) => {
    writeFileSync(
      join(TEST_DIR, "config.yaml"),
      `network:\r\n  proxy: ${raw}\r\n  timeout: 20\r\n`,
    );
    const { setConfigValue } = await importConfigWithHome(TEST_DIR);
    setConfigValue("network.proxy", "new");
    const after = readFileSync(join(TEST_DIR, "config.yaml"), "utf8");
    expect(load(after)).toEqual({ network: { proxy: "new", timeout: 20 } });
    expect(after).toContain("# keep\r\n");
  });
});
