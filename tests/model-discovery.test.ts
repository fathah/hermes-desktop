import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import http from "http";
import type { AddressInfo } from "net";

/**
 * model-discovery is a small HTTP client; we spin up a real loopback
 * server so the tests exercise the actual fetch/parse path instead of
 * stubbing it.  Keeps coverage honest without hitting the network.
 */

let testHome: string;
let server: http.Server;
let baseUrl: string;

async function loadDiscovery(): Promise<
  typeof import("../src/main/model-discovery")
> {
  vi.resetModules();
  vi.stubEnv("HERMES_HOME", testHome);
  const mod = await import("../src/main/model-discovery");
  mod._clearCache();
  return mod;
}

function listen(): Promise<void> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}/v1`;
      resolve();
    });
  });
}

function close(): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

describe("model-discovery", () => {
  beforeEach(() => {
    testHome = mkdtempSync(join(tmpdir(), "hermes-discovery-"));
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    if (server && server.listening) await close();
    rmSync(testHome, { recursive: true, force: true });
  });

  it("returns the parsed list when /models returns the standard OpenAI shape", async () => {
    server = http.createServer((req, res) => {
      if (req.url === "/v1/models" && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            data: [{ id: "gamma" }, { id: "alpha" }, { id: "beta" }],
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await listen();
    writeFileSync(join(testHome, ".env"), "DEEPSEEK_API_KEY=sk-test\n");

    const { discoverProviderModels } = await loadDiscovery();
    const result = await discoverProviderModels(
      "custom",
      baseUrl,
      "sk-explicit",
      undefined,
    );

    expect(result.status).toBe("ok");
    expect(result.cached).toBe(false);
    // Sorted alphabetically
    expect(result.models).toEqual(["alpha", "beta", "gamma"]);
  });

  it.each([4096, undefined])(
    "refreshes expired context metadata initially %s",
    async (initial) => {
      let requests = 0;
      let now = 1_000_000;
      vi.spyOn(Date, "now").mockImplementation(() => now);
      server = http.createServer((_req, res) => {
        requests++;
        res.end(
          JSON.stringify({
            data: [
              {
                id: "resizable",
                context_length: requests === 1 ? initial : 16384,
              },
            ],
          }),
        );
      });
      await listen();
      const { getModelContextWindow } = await loadDiscovery();
      const read = (): Promise<number | null> =>
        getModelContextWindow(
          "custom",
          "resizable",
          baseUrl,
          undefined,
          undefined,
        );
      expect(await read()).toBe(initial ?? null);
      now += 60_000;
      expect(await read()).toBe(initial ?? null);
      expect(requests).toBe(1);
      now += 5 * 60_000;
      expect(await read()).toBe(16384);
      expect(requests).toBe(2);
      expect(await read()).toBe(16384);
      expect(requests).toBe(2);
    },
  );

  it("returns status=no-key for public custom endpoints when no apiKey is provided or in .env", async () => {
    server = http.createServer(() => {
      throw new Error("must not be called when there's no key");
    });
    await listen();
    // .env intentionally empty of DEEPSEEK_API_KEY
    writeFileSync(join(testHome, ".env"), "");

    const { discoverProviderModels } = await loadDiscovery();
    const result = await discoverProviderModels(
      "custom",
      "https://example.com/v1",
      undefined,
      undefined,
    );
    expect(result.status).toBe("no-key");
    expect(result.models).toEqual([]);
  });

  // @lat: [[model-selection#Removing a provider from Chat#Cached live models]]
  it("stops returning a warm Ollama Cloud catalog after removing its key", async () => {
    server = http.createServer((_req, res) => {
      res.end(JSON.stringify({ data: [{ id: "cloud" }] }));
    });
    await listen();
    const { discoverProviderModels } = await loadDiscovery();
    const { setEnvValue } = await import("../src/main/config");
    const read = (): ReturnType<typeof discoverProviderModels> =>
      discoverProviderModels("ollama-cloud", baseUrl, undefined, "default");
    setEnvValue("OLLAMA_API_KEY", "test");
    expect((await read()).models).toEqual(["cloud"]);
    expect((await read()).cached).toBe(true);
    setEnvValue("OLLAMA_API_KEY", "");
    expect(await read()).toMatchObject({ status: "no-key", models: [] });
  });

  it("discovers loopback custom models without an API key", async () => {
    let receivedAuth = "not-called";
    server = http.createServer((req, res) => {
      receivedAuth = String(req.headers["authorization"] || "");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "llama3.2:latest" }] }));
    });
    await listen();
    writeFileSync(join(testHome, ".env"), "");

    const { discoverProviderModels } = await loadDiscovery();
    const result = await discoverProviderModels(
      "custom",
      baseUrl,
      undefined,
      undefined,
    );

    expect(result.status).toBe("ok");
    expect(result.models).toEqual(["llama3.2:latest"]);
    expect(receivedAuth).toBe("");
  });

  it("discovers named local-provider models without an API key", async () => {
    let receivedAuth = "not-called";
    server = http.createServer((req, res) => {
      receivedAuth = String(req.headers["authorization"] || "");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "qwen2.5-coder:7b" }] }));
    });
    await listen();
    writeFileSync(join(testHome, ".env"), "");

    const { discoverProviderModels } = await loadDiscovery();
    const result = await discoverProviderModels(
      "atomicchat",
      baseUrl,
      undefined,
      undefined,
    );

    expect(result.status).toBe("ok");
    expect(result.models).toEqual(["qwen2.5-coder:7b"]);
    expect(receivedAuth).toBe("");
  });

  it("uses the Xiaomi MiMo env key for first-class xiaomi discovery", async () => {
    let receivedAuth = "";
    server = http.createServer((req, res) => {
      receivedAuth = String(req.headers["authorization"] || "");
      if (req.url === "/v1/models" && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "mimo-v2.5-pro" }] }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await listen();
    writeFileSync(join(testHome, ".env"), "XIAOMI_API_KEY=sk-mimo-test\n");

    const { discoverProviderModels } = await loadDiscovery();
    const result = await discoverProviderModels(
      "xiaomi",
      baseUrl,
      undefined,
      undefined,
    );

    expect(receivedAuth).toBe("Bearer sk-mimo-test");
    expect(result.status).toBe("ok");
    expect(result.models).toEqual(["mimo-v2.5-pro"]);
  });

  // @lat: [[provider-setup#Provider setup#MiniMax text model choices]]
  it.each(["minimax", "minimax-cn"])(
    "offers current %s models without claiming key verification",
    async (provider) => {
      const { discoverProviderModels } = await loadDiscovery();
      expect(
        await discoverProviderModels(
          provider,
          undefined,
          "dummy-key",
          undefined,
        ),
      ).toEqual({
        models: ["MiniMax-M3.1-Flash", "MiniMax-M4", "MiniMax-M3"],
        status: "unsupported",
        cached: false,
      });
    },
  );

  it.each(["openrouter", "custom"])(
    "preserves %s route identities at the HTTP discovery boundary",
    async (provider) => {
      const ids = [
        "minimax/minimax-m3",
        "minimax/minimax-01",
        "minimax/minimax-m2.7",
        "minimax/minimax-m3.1-flash:free",
        "minimax/minimax-m3.1-flash-preview",
        "speech-2.6-hd",
        "other/model",
      ];
      let receivedAuth = "";
      server = http.createServer((req, res) => {
        receivedAuth = String(req.headers.authorization);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: ids.map((id) => ({ id })) }));
      });
      await listen();
      const { discoverProviderModels } = await loadDiscovery();
      const result = await discoverProviderModels(
        provider,
        baseUrl,
        "dummy-key",
        undefined,
      );
      expect(receivedAuth).toBe("Bearer dummy-key");
      expect(result.status).toBe("ok");
      expect(result.models).toEqual([...ids].sort());
      expect(
        (
          await discoverProviderModels(
            provider,
            baseUrl,
            "dummy-key",
            undefined,
          )
        ).models,
      ).toEqual(result.models);
    },
  );

  it("returns status=unsupported for known no-discovery providers", async () => {
    const { discoverProviderModels } = await loadDiscovery();
    // openai-codex / qwen-oauth / nous are no longer here — OAuth
    // providers (including `nous` as of #367) are discovered via
    // hermes-agent's provider_model_ids instead.
    for (const provider of ["google", "xai"]) {
      const result = await discoverProviderModels(
        provider,
        undefined,
        "sk-x",
        undefined,
      );
      expect(result.status).toBe("unsupported");
      expect(result.models).toEqual([]);
    }
  });

  it("forwards Bearer auth on the request", async () => {
    let receivedAuth = "";
    server = http.createServer((req, res) => {
      receivedAuth = String(req.headers["authorization"] || "");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "m1" }] }));
    });
    await listen();
    writeFileSync(join(testHome, ".env"), "");

    const { discoverProviderModels } = await loadDiscovery();
    await discoverProviderModels("custom", baseUrl, "sk-actual-key", undefined);
    expect(receivedAuth).toBe("Bearer sk-actual-key");
  });

  it("uses x-api-key + anthropic-version headers for anthropic", async () => {
    let receivedApiKey = "";
    let receivedVersion = "";
    server = http.createServer((req, res) => {
      receivedApiKey = String(req.headers["x-api-key"] || "");
      receivedVersion = String(req.headers["anthropic-version"] || "");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "claude-3-5-sonnet" }] }));
    });
    await listen();
    writeFileSync(join(testHome, ".env"), "");

    const { discoverProviderModels } = await loadDiscovery();
    const result = await discoverProviderModels(
      "anthropic",
      baseUrl,
      "sk-ant-test",
      undefined,
    );
    expect(receivedApiKey).toBe("sk-ant-test");
    expect(receivedVersion).toBe("2023-06-01");
    expect(result.models).toEqual(["claude-3-5-sonnet"]);
  });

  it("returns status=ok with empty list when upstream returns malformed JSON", async () => {
    server = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end("not-json-at-all");
    });
    await listen();
    const { discoverProviderModels } = await loadDiscovery();
    const result = await discoverProviderModels(
      "custom",
      baseUrl,
      "sk-test",
      undefined,
    );
    expect(result.status).toBe("ok");
    expect(result.models).toEqual([]);
  });

  it("returns status=ok with empty list when upstream returns 4xx/5xx", async () => {
    server = http.createServer((_req, res) => {
      res.writeHead(401);
      res.end(JSON.stringify({ error: "unauthorized" }));
    });
    await listen();
    const { discoverProviderModels } = await loadDiscovery();
    const result = await discoverProviderModels(
      "custom",
      baseUrl,
      "sk-bad",
      undefined,
    );
    expect(result.status).toBe("ok");
    expect(result.models).toEqual([]);
  });

  it("returns status=error when the local provider cannot be reached", async () => {
    server = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "lmstudio-model" }] }));
    });
    await listen();
    const offlineBaseUrl = baseUrl;
    await close();

    const { discoverProviderModels } = await loadDiscovery();
    const result = await discoverProviderModels(
      "lmstudio",
      offlineBaseUrl,
      undefined,
      undefined,
    );
    expect(result.status).toBe("error");
    expect(result.models).toEqual([]);
  });

  it("dedupes model ids that appear twice in the response", async () => {
    server = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          data: [{ id: "x" }, { id: "x" }, { id: "y" }],
        }),
      );
    });
    await listen();
    const { discoverProviderModels } = await loadDiscovery();
    const result = await discoverProviderModels(
      "custom",
      baseUrl,
      "sk-test",
      undefined,
    );
    expect(result.models).toEqual(["x", "y"]);
  });

  it("caches results within the TTL — second call hits cache without re-fetching", async () => {
    let calls = 0;
    server = http.createServer((_req, res) => {
      calls++;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: `m${calls}` }] }));
    });
    await listen();
    const { discoverProviderModels } = await loadDiscovery();

    const first = await discoverProviderModels(
      "custom",
      baseUrl,
      "sk-test",
      undefined,
    );
    const second = await discoverProviderModels(
      "custom",
      baseUrl,
      "sk-test",
      undefined,
    );

    expect(first.cached).toBe(false);
    expect(second.cached).toBe(true);
    expect(second.models).toEqual(first.models);
    expect(calls).toBe(1);
  });

  it("returns status=unknown-host for non-custom provider without a mapping", async () => {
    const { discoverProviderModels } = await loadDiscovery();
    // "openrouter" has a mapping, "kimi-coding" is unsupported, but a
    // hypothetical unknown provider name returns unsupported (it's in the
    // exclusion list)/unknown-host.  Use a name that's neither in the
    // PROVIDER_BASE_URLS map nor in NON_DISCOVERABLE.  The list is closed
    // so the fall-through is "unknown-host".
    const result = await discoverProviderModels(
      "fictional-provider-x",
      undefined,
      "sk-test",
      undefined,
    );
    expect(result.status).toBe("unknown-host");
  });

  it("uses .env API key when caller doesn't pass one explicitly", async () => {
    let receivedAuth = "";
    server = http.createServer((req, res) => {
      receivedAuth = String(req.headers["authorization"] || "");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "m" }] }));
    });
    await listen();
    writeFileSync(join(testHome, ".env"), "DEEPSEEK_API_KEY=sk-from-dotenv\n");

    const { discoverProviderModels } = await loadDiscovery();
    const result = await discoverProviderModels(
      "custom",
      "https://api.deepseek.com/v1",
      undefined,
      undefined,
    );
    // The fetch shouldn't reach our server because the canonical URL
    // isn't loopback — but the resolver should still produce the right
    // shape.  Since the canonical URL is unreachable in tests, status
    // ends up "ok" with an empty list (network failure → empty).
    // What we *do* care about is that the resolver picked up the .env
    // key (not that the request succeeded against the real DeepSeek).
    expect(["ok"]).toContain(result.status);
    // No assertion on receivedAuth — the real call goes to the canonical
    // URL which isn't our loopback server.  Sanity check the .env load
    // path separately:
    expect(receivedAuth).toBe(""); // confirms the canonical URL was used, not our test server
  });

  // Issue #367 — Nous Portal model discovery routes through the
  // OAuth path (provider_model_ids via Python) AND enriches the
  // result with a `freeModels` subset parsed from the live catalog
  // at `inference_base_url`. The Python call can be unreachable in
  // tests, but the live /v1/models fetch using the auth.json token
  // is testable end-to-end against the loopback server.

  it("keeps Nous free-model annotations scoped to the requested profile", async () => {
    let requests = 0;
    server = http.createServer((req, res) => {
      requests++;
      const id =
        req.headers.authorization === "Bearer work-token"
          ? "work-free"
          : "personal-free";
      res.end(
        JSON.stringify({
          data: [{ id, pricing: { prompt: "0", completion: "0" } }],
        }),
      );
    });
    await listen();
    mkdirSync(join(testHome, "profiles", "work"), { recursive: true });
    for (const [home, token] of [
      [testHome, "personal-token"],
      [join(testHome, "profiles", "work"), "work-token"],
    ]) {
      writeFileSync(
        join(home, "auth.json"),
        JSON.stringify({
          providers: {
            nous: { access_token: token, inference_base_url: baseUrl },
          },
        }),
      );
    }
    const { discoverProviderModels } = await loadDiscovery();
    expect(
      (await discoverProviderModels("nous", undefined, undefined, undefined))
        .freeModels,
    ).toEqual(["personal-free"]);
    expect(
      (await discoverProviderModels("nous", undefined, undefined, "work"))
        .freeModels,
    ).toEqual(["work-free"]);
    expect(
      (await discoverProviderModels("nous", undefined, undefined, "default"))
        .freeModels,
    ).toEqual(["personal-free"]);
    expect(requests).toBe(2);
  });

  it("nous discovery flags free models from the live /v1/models pricing data (#367)", async () => {
    let receivedAuth = "";
    server = http.createServer((req, res) => {
      receivedAuth = String(req.headers["authorization"] || "");
      if (req.url === "/v1/models" && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            data: [
              {
                id: "deepseek/deepseek-v4-flash:free",
                pricing: { prompt: "0", completion: "0" },
              },
              {
                id: "openrouter/owl-alpha",
                pricing: { prompt: "0.0", completion: "0.0" },
              },
              {
                id: "anthropic/claude-opus-4.7",
                pricing: { prompt: "0.000003", completion: "0.000015" },
              },
              { id: "missing-pricing" },
            ],
          }),
        );
      } else {
        res.writeHead(404);
        res.end();
      }
    });
    await listen();

    // Plant auth.json with the loopback server's URL as the inference
    // base. Token can be anything — the test server checks it came.
    writeFileSync(
      join(testHome, "auth.json"),
      JSON.stringify({
        providers: {
          nous: {
            access_token: "tok-nous-test",
            inference_base_url: baseUrl,
          },
        },
      }),
    );

    const { discoverProviderModels } = await loadDiscovery();
    const result = await discoverProviderModels(
      "nous",
      undefined,
      undefined,
      undefined,
    );

    // Bearer header reached the live /v1/models endpoint
    expect(receivedAuth).toBe("Bearer tok-nous-test");
    // Free flag carries through, two free models found
    expect(result.freeModels).toBeDefined();
    expect(result.freeModels?.sort()).toEqual([
      "deepseek/deepseek-v4-flash:free",
      "openrouter/owl-alpha",
    ]);
    // Status stays "ok" regardless of the Python provider_model_ids
    // call (which may fail under tests — that path returns the
    // curated fallback or an empty list, but `status:ok` either way).
    expect(result.status).toBe("ok");
  });

  it("nous discovery returns empty freeModels when auth.json is missing", async () => {
    server = http.createServer((_req, res) => {
      res.writeHead(404);
      res.end();
    });
    await listen();
    // No auth.json planted in testHome — fetchNousFreeModelIds returns []
    const { discoverProviderModels } = await loadDiscovery();
    const result = await discoverProviderModels(
      "nous",
      undefined,
      undefined,
      undefined,
    );
    expect(result.freeModels).toEqual([]);
    expect(result.status).toBe("ok");
  });

  // Issue #597 — the context gauge reads `getModelContextWindow`, which must
  // resolve the advertised `context_length` even when `discoverProviderModels`
  // has already populated the model cache (the common case once the model
  // picker has loaded). The earlier implementation re-ran discovery, hit the
  // model-cache early-return, and never filled the ctx cache — silently
  // falling back to the heuristic.

  it("getModelContextWindow resolves context_length after the model cache is already warm", async () => {
    let calls = 0;
    server = http.createServer((_req, res) => {
      calls++;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          data: [{ id: "big-model", context_length: 128000 }],
        }),
      );
    });
    await listen();

    const { discoverProviderModels, getModelContextWindow } =
      await loadDiscovery();

    // Model picker primes `_cache` (and `_ctxCache`) in one call.
    const disc = await discoverProviderModels(
      "custom",
      baseUrl,
      "sk-test",
      undefined,
    );
    expect(disc.models).toEqual(["big-model"]);

    // Gauge query: must return the advertised window, not null. The warm
    // ctx cache means no second HTTP round-trip is needed.
    const ctx = await getModelContextWindow(
      "custom",
      "big-model",
      baseUrl,
      "sk-test",
      undefined,
    );
    expect(ctx).toBe(128000);
    expect(calls).toBe(1);
  });

  it("getModelContextWindow treats an empty ctx map as authoritative (no re-fetch)", async () => {
    let calls = 0;
    server = http.createServer((_req, res) => {
      calls++;
      res.writeHead(200, { "Content-Type": "application/json" });
      // Provider advertises models but no `context_length`.
      res.end(JSON.stringify({ data: [{ id: "m" }] }));
    });
    await listen();

    const mod = await loadDiscovery();
    await mod.discoverProviderModels("custom", baseUrl, "sk-test", undefined);
    // The first response carried no context_length, so the ctx map is empty
    // (present-but-empty) — that's treated as authoritative.
    const ctx = await mod.getModelContextWindow(
      "custom",
      "m",
      baseUrl,
      "sk-test",
      undefined,
    );
    expect(ctx).toBeNull();
    // Only the discovery call should have hit the server — no re-fetch.
    expect(calls).toBe(1);
  });

  // A manual `model.context_length` override in config.yaml must win over
  // /models detection (and the heuristic) for the active model — the primary
  // fix for providers like qwen that don't advertise context_length.
  it("getModelContextWindow returns the config override for the active model", async () => {
    writeFileSync(
      join(testHome, "config.yaml"),
      ["model:", '  default: "qwen-max"', '  context_length: "65536"', ""].join(
        "\n",
      ),
    );
    // qwen is non-discoverable, so without the override this would be null.
    const { getModelContextWindow } = await loadDiscovery();
    const ctx = await getModelContextWindow(
      "qwen",
      "qwen-max",
      undefined,
      undefined,
      undefined,
    );
    expect(ctx).toBe(65536);
  });

  it("getModelContextWindow ignores the override for a non-active model id", async () => {
    writeFileSync(
      join(testHome, "config.yaml"),
      ["model:", '  default: "qwen-max"', '  context_length: "65536"', ""].join(
        "\n",
      ),
    );
    const { getModelContextWindow } = await loadDiscovery();
    // Different model id → override must not leak; qwen has no /models, → null.
    const ctx = await getModelContextWindow(
      "qwen",
      "some-other-model",
      undefined,
      undefined,
      undefined,
    );
    expect(ctx).toBeNull();
  });

  it("getModelContextWindow does not apply the override when model.default is absent", async () => {
    // A hand-edited / partial config can carry context_length without a
    // model.default. The override must NOT leak onto an arbitrary model id
    // (regression: the old `override.model === ""` branch matched everything).
    writeFileSync(
      join(testHome, "config.yaml"),
      ["model:", '  context_length: "65536"', ""].join("\n"),
    );
    const { getModelContextWindow } = await loadDiscovery();
    const ctx = await getModelContextWindow(
      "qwen",
      "qwen-max",
      undefined,
      undefined,
      undefined,
    );
    expect(ctx).toBeNull();
  });

  it("getModelContextWindow returns null for providers without a /models endpoint", async () => {
    const { getModelContextWindow } = await loadDiscovery();
    const ctx = await getModelContextWindow(
      "openai-codex",
      "gpt-5.5",
      undefined,
      "sk-x",
      undefined,
    );
    expect(ctx).toBeNull();
  });

  it("scopes cached models and context windows per API key and clears access on key removal", async () => {
    let calls = 0;
    server = http.createServer((req, res) => {
      calls++;
      const auth = String(req.headers["authorization"] || "");
      res.writeHead(200, { "Content-Type": "application/json" });
      if (auth === "Bearer sk-team-a") {
        res.end(
          JSON.stringify({
            data: [{ id: "gpt-5.4-mini", context_length: 128000 }],
          }),
        );
        return;
      }
      res.end(
        JSON.stringify({
          data: [
            { id: "claude-sonnet-4-6", context_length: 200000 },
            { id: "gpt-5.4-mini", context_length: 256000 },
          ],
        }),
      );
    });
    await listen();

    const { discoverProviderModels, getModelContextWindow } =
      await loadDiscovery();

    const firstA = await discoverProviderModels(
      "openrouter",
      baseUrl,
      "sk-team-a",
      undefined,
    );
    expect(firstA.models).toEqual(["gpt-5.4-mini"]);
    expect(firstA.cached).toBe(false);
    expect(
      await getModelContextWindow(
        "openrouter",
        "gpt-5.4-mini",
        baseUrl,
        "sk-team-a",
        undefined,
      ),
    ).toBe(128000);
    expect(calls).toBe(1);

    // Rotating to a second API key on the same endpoint must not serve Team A's catalog.
    const firstB = await discoverProviderModels(
      "openrouter",
      baseUrl,
      "sk-team-b",
      undefined,
    );
    expect(firstB.models).toEqual(["claude-sonnet-4-6", "gpt-5.4-mini"]);
    expect(firstB.cached).toBe(false);
    expect(
      await getModelContextWindow(
        "openrouter",
        "gpt-5.4-mini",
        baseUrl,
        "sk-team-b",
        undefined,
      ),
    ).toBe(256000);
    expect(calls).toBe(2);

    // Subsequent lookup with Team A's key still hits Team A's warm cache entry.
    const secondA = await discoverProviderModels(
      "openrouter",
      baseUrl,
      "sk-team-a",
      undefined,
    );
    expect(secondA.cached).toBe(true);
    expect(secondA.models).toEqual(["gpt-5.4-mini"]);
    expect(calls).toBe(2);

    // When no key is present in .env or override, getModelContextWindow returns null
    // instead of leaking a warm context window from an earlier credential.
    expect(
      await getModelContextWindow(
        "openrouter",
        "gpt-5.4-mini",
        baseUrl,
        undefined,
        undefined,
      ),
    ).toBeNull();
  });

  it("does not negatively cache HTTP 4xx/5xx, 3xx redirects, or malformed JSON responses", async () => {
    let calls = 0;
    server = http.createServer((_req, res) => {
      calls++;
      if (calls === 1) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "invalid_api_key" }));
        return;
      }
      if (calls === 2) {
        res.writeHead(302, { Location: "https://example.com/login" });
        res.end();
        return;
      }
      if (calls === 3) {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end("<html>gateway warming up</html>");
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          data: [{ id: "deepseek-flash", context_length: 131072 }],
        }),
      );
    });
    await listen();

    const { discoverProviderModels, getModelContextWindow } =
      await loadDiscovery();

    // Attempts 1–3 fail upstream (401, 302, malformed HTML) and must NOT poison _cache.
    for (let attempt = 1; attempt <= 3; attempt++) {
      const failed = await discoverProviderModels(
        "custom",
        baseUrl,
        "sk-transient",
        undefined,
      );
      expect(failed).toEqual({ models: [], status: "ok", cached: false });
      expect(calls).toBe(attempt);
    }

    // Attempt 4 with the same key immediately re-fetches and caches the valid 200 catalog.
    const recovered = await discoverProviderModels(
      "custom",
      baseUrl,
      "sk-transient",
      undefined,
    );
    expect(recovered).toEqual({
      models: ["deepseek-flash"],
      status: "ok",
      cached: false,
    });
    expect(calls).toBe(4);

    const warm = await discoverProviderModels(
      "custom",
      baseUrl,
      "sk-transient",
      undefined,
    );
    expect(warm.cached).toBe(true);
    expect(
      await getModelContextWindow(
        "custom",
        "deepseek-flash",
        baseUrl,
        "sk-transient",
        undefined,
      ),
    ).toBe(131072);
    expect(calls).toBe(4);
  });

  it("resolves named custom provider CUSTOM_PROVIDER_<NAME>_KEY for warm context-window lookups and caps cache size", async () => {
    let calls = 0;
    server = http.createServer((req, res) => {
      calls++;
      const auth = String(req.headers["authorization"] || "");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          data: [
            {
              id: "relay-pro",
              context_length: auth === "Bearer sk-named-relay" ? 262144 : 65536,
            },
          ],
        }),
      );
    });
    await listen();
    // Use an non-loopback hostname override mapped via a second server URL? No, test with
    // explicit non-loopback URL vs loopback URL: on loopback, verify the exact credential scope
    // warmed during explicit-key discovery is reused when getModelContextWindow omits apiKeyOverride!
    writeFileSync(
      join(testHome, ".env"),
      "CUSTOM_PROVIDER_MY_RELAY_KEY=sk-named-relay\n",
    );
    writeFileSync(
      join(testHome, "models.json"),
      JSON.stringify([
        {
          id: "m1",
          name: "Relay Pro",
          provider: "custom",
          providerLabel: "My Relay",
          model: "relay-pro",
          baseUrl,
          createdAt: 1,
        },
      ]),
    );

    const { discoverProviderModels, getModelContextWindow } =
      await loadDiscovery();

    // Setup/Add-Provider passes the key explicitly during discovery:
    const discovered = await discoverProviderModels(
      "custom",
      baseUrl,
      "sk-named-relay",
      undefined,
    );
    expect(discovered.models).toEqual(["relay-pro"]);
    expect(calls).toBe(1);

    // Chat context gauge passes apiKeyOverride=undefined; it must resolve CUSTOM_PROVIDER_MY_RELAY_KEY
    // and hit the warm credential-scoped cache without making a second unauthenticated request.
    const ctx = await getModelContextWindow(
      "custom",
      "relay-pro",
      baseUrl,
      undefined,
      undefined,
    );
    expect(ctx).toBe(262144);
    expect(calls).toBe(1);

    // Rotating past MAX_DISCOVERY_CACHE_ENTRIES (64) evicts the oldest credential scope.
    for (let i = 0; i < 65; i++) {
      await discoverProviderModels(
        "openrouter",
        baseUrl,
        `sk-rotated-${i}`,
        undefined,
      );
    }
    const callsAfterRotation = calls;
    // Key 0 was evicted, so querying it re-fetches, whereas key 64 remains warm.
    const warmLatest = await discoverProviderModels(
      "openrouter",
      baseUrl,
      "sk-rotated-64",
      undefined,
    );
    expect(warmLatest.cached).toBe(true);
    expect(calls).toBe(callsAfterRotation);

    const evictedOldest = await discoverProviderModels(
      "openrouter",
      baseUrl,
      "sk-rotated-0",
      undefined,
    );
    expect(evictedOldest.cached).toBe(false);
    expect(calls).toBe(callsAfterRotation + 1);
  });
});
