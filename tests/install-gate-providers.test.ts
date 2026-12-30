import { describe, expect, it } from "vitest";
import { expectedEnvKeyForModel } from "../src/main/installer";

// Regression tests for #236: the install gate's .env check hard-coded
// only OPENROUTER_API_KEY / ANTHROPIC_API_KEY / OPENAI_API_KEY, so users
// configured for DeepSeek, Groq, Mistral, etc. saw the "set AI provider"
// first-run screen every restart, even with a valid key in .env.
//
// The new `expectedEnvKeyForModel(provider, baseUrl)` returns the
// canonical env var name the gateway expects per provider, falling back
// to URL-pattern matching for `custom` / `auto` providers pointed at a
// known endpoint, then to null for unrecognized configurations (where
// the caller does a permissive `*_API_KEY` scan).

describe("expectedEnvKeyForModel — provider-name lookup", () => {
  it.each([
    ["openrouter", "OPENROUTER_API_KEY"],
    ["anthropic", "ANTHROPIC_API_KEY"],
    ["openai", "OPENAI_API_KEY"],
    ["ollama-cloud", "OLLAMA_API_KEY"],
    ["aimlapi", "AIMLAPI_API_KEY"],
    ["google", "GOOGLE_API_KEY"],
    ["xai", "XAI_API_KEY"],
    ["deepseek", "DEEPSEEK_API_KEY"], // the specific provider from issue #236
    ["groq", "GROQ_API_KEY"],
    ["mistral", "MISTRAL_API_KEY"],
    ["together", "TOGETHER_API_KEY"],
    ["fireworks", "FIREWORKS_API_KEY"],
    ["cerebras", "CEREBRAS_API_KEY"],
    ["perplexity", "PERPLEXITY_API_KEY"],
    ["huggingface", "HF_TOKEN"], // exception to the *_API_KEY convention
    ["alibaba", "DASHSCOPE_API_KEY"],
    // The agent's DashScope aliases — `qwen` is what pre-#825 desktop
    // configs stored, so it must keep resolving to a real key check.
    ["dashscope", "DASHSCOPE_API_KEY"],
    ["qwen", "DASHSCOPE_API_KEY"],
    ["aliyun", "DASHSCOPE_API_KEY"],
    ["alibaba-cloud", "DASHSCOPE_API_KEY"],
    ["qwen-oauth", "QWEN_API_KEY"],
    ["minimax", "MINIMAX_API_KEY"],
    ["glm", "GLM_API_KEY"],
    ["kimi", "KIMI_API_KEY"],
    ["xiaomi", "XIAOMI_API_KEY"],
  ])("maps provider %s → %s", (provider, expected) => {
    expect(expectedEnvKeyForModel(provider, "")).toBe(expected);
  });

  it("is case-insensitive on the provider name", () => {
    expect(expectedEnvKeyForModel("DeepSeek", "")).toBe("DEEPSEEK_API_KEY");
    expect(expectedEnvKeyForModel("ANTHROPIC", "")).toBe("ANTHROPIC_API_KEY");
  });

  it("trims surrounding whitespace from the provider name", () => {
    expect(expectedEnvKeyForModel("  groq  ", "")).toBe("GROQ_API_KEY");
  });
});

describe("expectedEnvKeyForModel — URL fallback for custom/auto providers", () => {
  // @lat: [[provider-setup#API Route provider preset#Installer readiness]]
  it.each([
    ["https://global.api-route.com/v1", "API_ROUTE_API_KEY"],
    [
      "https://openai.com:password@global.api-route.com:443/v1",
      "API_ROUTE_API_KEY",
    ],
    ["https://GLOBAL.API-ROUTE.COM/v1", "API_ROUTE_API_KEY"],
    ["https://global.api-route.com.attacker.example/v1", null],
    ["https://global.api-route.com@evil.example/v1", null],
    ["https://evil.example/global.api-route.com/v1", null],
  ])("resolves API Route installer credentials for %s", (url, expected) => {
    expect(expectedEnvKeyForModel("custom", url)).toBe(expected);
    expect(expectedEnvKeyForModel("auto", url)).toBe(expected);
  });
  // @lat: [[provider-setup#MartLLM provider preset#Installer readiness]]
  it.each([
    ["https://api.martllm.com/v1", "MARTLLM_API_KEY"],
    ["https://openai.com:password@api.martllm.com:443/v1", "MARTLLM_API_KEY"],
    ["https://API.MARTLLM.COM/v1", "MARTLLM_API_KEY"],
    ["https://api.martllm.com.attacker.example/v1", null],
    ["https://api.martllm.com@evil.example/v1", null],
    ["https://evil.example/api.martllm.com/v1", null],
  ])("resolves MartLLM installer credentials for %s", (url, expected) => {
    expect(expectedEnvKeyForModel("custom", url)).toBe(expected);
    expect(expectedEnvKeyForModel("auto", url)).toBe(expected);
  });
  // @lat: [[provider-setup#Standard Compute provider preset#Installer readiness]]
  it.each([
    ["https://api.stdcmpt.com/v1", "STDCMPT_API_KEY"],
    ["https://openai.com:password@api.stdcmpt.com:443/v1", "STDCMPT_API_KEY"],
    ["https://API.STDCMPT.COM/v1", "STDCMPT_API_KEY"],
    ["https://api.stdcmpt.com.attacker.example/v1", null],
    ["https://api.stdcmpt.com@evil.example/v1", null],
    ["https://evil.example/api.stdcmpt.com/v1", null],
  ])(
    "resolves Standard Compute installer credentials for %s",
    (url, expected) => {
      expect(expectedEnvKeyForModel("custom", url)).toBe(expected);
      expect(expectedEnvKeyForModel("auto", url)).toBe(expected);
    },
  );
  // @lat: [[provider-setup#Runcrate provider preset#Installer readiness]]
  it.each([
    ["https://api.runcrate.ai/v1", "RUNCRATE_API_KEY"],
    ["https://openai.com:password@api.runcrate.ai:443/v1", "RUNCRATE_API_KEY"],
    ["https://API.RUNCRATE.AI/v1", "RUNCRATE_API_KEY"],
    ["https://api.runcrate.ai.attacker.example/v1", null],
    ["https://api.runcrate.ai@evil.example/v1", null],
    ["https://evil.example/api.runcrate.ai/v1", null],
  ])("resolves Runcrate installer credentials for %s", (url, expected) => {
    expect(expectedEnvKeyForModel("custom", url)).toBe(expected);
    expect(expectedEnvKeyForModel("auto", url)).toBe(expected);
  });
  // @lat: [[provider-setup#AI Stupid Level provider preset#Installer readiness]]
  it.each([
    ["https://aistupidlevel.info/v1", "AISTUPIDLEVEL_API_KEY"],
    [
      "https://openai.com:password@aistupidlevel.info:443/v1",
      "AISTUPIDLEVEL_API_KEY",
    ],
    ["https://AISTUPIDLEVEL.INFO/v1", "AISTUPIDLEVEL_API_KEY"],
    ["https://aistupidlevel.info.attacker.example/v1", null],
    ["https://aistupidlevel.info@evil.example/v1", null],
    ["https://evil.example/aistupidlevel.info/v1", null],
  ])(
    "resolves AI Stupid Level installer credentials for %s",
    (url, expected) => {
      expect(expectedEnvKeyForModel("custom", url)).toBe(expected);
      expect(expectedEnvKeyForModel("auto", url)).toBe(expected);
    },
  );
  it.each([
    [
      "https://user:pass@api.cheaperinference.com:443/v1",
      "CHEAPERINFERENCE_API_KEY",
    ],
    ["https://API.CHEAPERINFERENCE.COM:443/v1", "CHEAPERINFERENCE_API_KEY"],
    [
      "https://openai.com:password@api.cheaperinference.com/v1",
      "CHEAPERINFERENCE_API_KEY",
    ],
    [
      "https://api.cheaperinference.com/v1/api.openai.com",
      "CHEAPERINFERENCE_API_KEY",
    ],
    [
      "https://api.cheaperinference.com/api.deepseek.com/v1",
      "CHEAPERINFERENCE_API_KEY",
    ],
    ["https://api.cheaperinference.com:443@evil.example/v1", null],
    ["https://user:pass@api.cheaperinference.com.attacker.example/v1", null],
  ])(
    "uses the parsed Cheaper Inference hostname for installer readiness %s",
    (url, expected) => {
      expect(expectedEnvKeyForModel("custom", url)).toBe(expected);
    },
  );
  // @lat: [[provider-setup#Anubis Router provider preset#Installer readiness]]
  it.each([
    ["https://user:pass@api.anubisrouter.com:443/v1", "ANUBIS_ROUTER_API_KEY"],
    ["https://API.ANUBISROUTER.COM:443/v1", "ANUBIS_ROUTER_API_KEY"],
    [
      "https://openai.com:password@api.anubisrouter.com/v1",
      "ANUBIS_ROUTER_API_KEY",
    ],
    ["https://api.anubisrouter.com/v1/api.openai.com", "ANUBIS_ROUTER_API_KEY"],
    [
      "https://api.anubisrouter.com/api.deepseek.com/v1",
      "ANUBIS_ROUTER_API_KEY",
    ],
    ["https://api.anubisrouter.com:443@evil.example/v1", null],
    ["https://user:pass@api.anubisrouter.com.attacker.example/v1", null],
  ])(
    "uses the parsed Anubis Router hostname for installer readiness %s",
    (url, expected) => {
      expect(expectedEnvKeyForModel("custom", url)).toBe(expected);
    },
  );
  it.each([
    ["https://user:pass@api.opper.ai:443/v3/compat", "OPPER_API_KEY"],
    ["https://API.OPPER.AI:443/v3/compat", "OPPER_API_KEY"],
    ["https://openai.com:password@api.opper.ai/v3/compat", "OPPER_API_KEY"],
    ["https://api.opper.ai/v3/compat/api.openai.com", "OPPER_API_KEY"],
    ["https://api.opper.ai/api.deepseek.com/v3/compat", "OPPER_API_KEY"],
    ["https://api.opper.ai:443@evil.example/v3/compat", null],
    ["https://user:pass@api.opper.ai.attacker.example/v3/compat", null],
  ])(
    "uses the parsed Opper hostname for installer readiness %s",
    (url, expected) => {
      expect(expectedEnvKeyForModel("custom", url)).toBe(expected);
    },
  );

  it.each([
    ["https://user:pass@router.requesty.ai:443/v1", "REQUESTY_API_KEY"],
    ["https://ROUTER.EU.REQUESTY.AI:443/v1", "REQUESTY_API_KEY"],
    ["https://openai.com:password@router.requesty.ai/v1", "REQUESTY_API_KEY"],
    ["https://router.requesty.ai/v1/api.openai.com", "REQUESTY_API_KEY"],
    ["https://router.requesty.ai/api.deepseek.com/v1", "REQUESTY_API_KEY"],
    ["https://router.requesty.ai:443@evil.example/v1", null],
    ["https://user:pass@requesty.ai.attacker.example/v1", null],
  ])(
    "uses the parsed Requesty hostname for installer readiness %s",
    (url, expected) => {
      expect(expectedEnvKeyForModel("custom", url)).toBe(expected);
    },
  );
  it("recognizes a known endpoint when provider is 'custom'", () => {
    expect(
      expectedEnvKeyForModel("custom", "https://api.deepseek.com/v1"),
    ).toBe("DEEPSEEK_API_KEY");
    expect(
      expectedEnvKeyForModel("custom", "https://api.groq.com/openai/v1"),
    ).toBe("GROQ_API_KEY");
    expect(
      expectedEnvKeyForModel("custom", "https://openrouter.ai/api/v1"),
    ).toBe("OPENROUTER_API_KEY");
    expect(expectedEnvKeyForModel("custom", "https://ollama.com/v1")).toBe(
      "OLLAMA_API_KEY",
    );
    expect(expectedEnvKeyForModel("custom", "https://api.aimlapi.com/v1")).toBe(
      "AIMLAPI_API_KEY",
    );
    expect(
      expectedEnvKeyForModel("custom", "https://api.xiaomimimo.com/v1"),
    ).toBe("XIAOMI_API_KEY");
  });

  it("recognizes a known endpoint when provider is 'auto'", () => {
    expect(expectedEnvKeyForModel("auto", "https://api.mistral.ai/v1")).toBe(
      "MISTRAL_API_KEY",
    );
  });

  it("only maps requesty.ai hosts to the Requesty key", () => {
    expect(
      expectedEnvKeyForModel("custom", "https://router.requesty.ai/v1"),
    ).toBe("REQUESTY_API_KEY");
    expect(
      expectedEnvKeyForModel(
        "custom",
        "https://requesty.ai.attacker.example/v1",
      ),
    ).toBeNull();
  });

  it("returns null for unknown provider with unknown URL", () => {
    expect(
      expectedEnvKeyForModel("custom", "http://localhost:1234/v1"),
    ).toBeNull();
    expect(expectedEnvKeyForModel("custom", "")).toBeNull();
    expect(expectedEnvKeyForModel("", "")).toBeNull();
  });

  it("provider-name match wins over URL fallback when both are present", () => {
    // If somehow provider is "anthropic" but baseUrl points at deepseek
    // (configuration error), trust the provider name — the gateway
    // dispatches by provider, not URL.
    expect(
      expectedEnvKeyForModel("anthropic", "https://api.deepseek.com/v1"),
    ).toBe("ANTHROPIC_API_KEY");
  });
});

// The actual install-gate behavior is exercised end-to-end by importing
// the module under a per-test HERMES_HOME — same pattern as the other
// installer tests. Skipped here because the existing tests already cover
// the file-existence half; the gap was provider awareness, which the
// pure-function tests above pin down.
