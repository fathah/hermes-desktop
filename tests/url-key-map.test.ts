import { describe, expect, it } from "vitest";
import {
  URL_KEY_MAP,
  expectedEnvKeyForUrl,
  isLocalBaseUrl,
  isKnownProviderUrl,
  CUSTOM_API_KEY_ENV,
} from "../src/shared/url-key-map";
import { hostDerivedEnvKeyForUrl } from "../src/main/host-derived-env";

/**
 * The shared URL → env-var-name table backs three call sites:
 *   - Gateway spawn env hydration (main/hermes.ts)
 *   - Edit Model dialog API-key read-back (renderer/Models.tsx)
 *   - Setup wizard's custom-host save path (renderer/Setup.tsx)
 *
 * Whenever one of those drifts, users with a key configured under one
 * env-var name see the gateway look for a different one and fail with a
 * 401 from the upstream provider. Pin the contract.
 */

describe("URL_KEY_MAP", () => {
  // @lat: [[provider-setup#API Route provider preset#Credential host boundary]]
  it.each([
    ["https://global.api-route.com/v1", true],
    ["https://GLOBAL.API-ROUTE.COM:443/v1", true],
    ["global.api-route.com/v1", true],
    ["https://global.api-route.com.:443/v1", true],
    ["https://openai.com:password@global.api-route.com/v1", true],
    ["https://global.api-route.com/v1/api.openai.com", true],
    ["https://global.api-route.com:443@evil.example/v1", false],
    ["https://global.api-route.com.attacker.example/v1", false],
    ["https://evil.example/global.api-route.com/v1", false],
    ["https://www.api-route.com/v1", false],
    ["ftp://global.api-route.com/v1", false],
  ])(
    "resolves API Route credentials only for its HTTP host %s",
    (url, known) => {
      expect(expectedEnvKeyForUrl(url)).toBe(
        known ? "API_ROUTE_API_KEY" : CUSTOM_API_KEY_ENV,
      );
      expect(isKnownProviderUrl(url)).toBe(known);
      expect(hostDerivedEnvKeyForUrl(url)).toBe(
        known ? "API_ROUTE_API_KEY" : null,
      );
    },
  );
  // @lat: [[provider-setup#MartLLM provider preset#Credential host boundary]]
  it.each([
    ["https://api.martllm.com/v1", true],
    ["https://API.MARTLLM.COM:443/v1", true],
    ["api.martllm.com/v1", true],
    ["https://api.martllm.com.:443/v1", true],
    ["https://openai.com:password@api.martllm.com/v1", true],
    ["https://api.martllm.com/v1/api.openai.com", true],
    ["https://api.martllm.com:443@evil.example/v1", false],
    ["https://api.martllm.com.attacker.example/v1", false],
    ["https://evil.example/api.martllm.com/v1", false],
    ["https://martllm.com/v1", false],
    ["ftp://api.martllm.com/v1", false],
  ])("resolves MartLLM credentials only for its HTTP host %s", (url, known) => {
    expect(expectedEnvKeyForUrl(url)).toBe(
      known ? "MARTLLM_API_KEY" : CUSTOM_API_KEY_ENV,
    );
    expect(isKnownProviderUrl(url)).toBe(known);
    expect(hostDerivedEnvKeyForUrl(url)).toBe(known ? "MARTLLM_API_KEY" : null);
  });
  // @lat: [[provider-setup#Standard Compute provider preset#Credential host boundary]]
  it.each([
    ["https://api.stdcmpt.com/v1", true],
    ["https://API.STDCMPT.COM:443/v1", true],
    ["api.stdcmpt.com/v1", true],
    ["https://api.stdcmpt.com.:443/v1", true],
    ["https://openai.com:password@api.stdcmpt.com/v1", true],
    ["https://api.stdcmpt.com/v1/api.openai.com", true],
    ["https://api.stdcmpt.com:443@evil.example/v1", false],
    ["https://api.stdcmpt.com.attacker.example/v1", false],
    ["https://evil.example/api.stdcmpt.com/v1", false],
    ["https://www.stdcmpt.com/v1", false],
    ["ftp://api.stdcmpt.com/v1", false],
  ])(
    "resolves Standard Compute credentials only for its HTTP host %s",
    (url, known) => {
      expect(expectedEnvKeyForUrl(url)).toBe(
        known ? "STDCMPT_API_KEY" : CUSTOM_API_KEY_ENV,
      );
      expect(isKnownProviderUrl(url)).toBe(known);
      expect(hostDerivedEnvKeyForUrl(url)).toBe(
        known ? "STDCMPT_API_KEY" : null,
      );
    },
  );
  // @lat: [[provider-setup#Runcrate provider preset#Credential host boundary]]
  it.each([
    ["https://api.runcrate.ai/v1", true],
    ["https://API.RUNCRATE.AI:443/v1", true],
    ["api.runcrate.ai/v1", true],
    ["https://api.runcrate.ai.:443/v1", true],
    ["https://openai.com:password@api.runcrate.ai/v1", true],
    ["https://api.runcrate.ai/v1/api.openai.com", true],
    ["https://api.runcrate.ai:443@evil.example/v1", false],
    ["https://api.runcrate.ai.attacker.example/v1", false],
    ["https://evil.example/api.runcrate.ai/v1", false],
    ["https://www.runcrate.ai/v1", false],
    ["ftp://api.runcrate.ai/v1", false],
  ])(
    "resolves Runcrate credentials only for its HTTP host %s",
    (url, known) => {
      expect(expectedEnvKeyForUrl(url)).toBe(
        known ? "RUNCRATE_API_KEY" : CUSTOM_API_KEY_ENV,
      );
      expect(isKnownProviderUrl(url)).toBe(known);
      expect(hostDerivedEnvKeyForUrl(url)).toBe(
        known ? "RUNCRATE_API_KEY" : null,
      );
    },
  );
  // @lat: [[provider-setup#AI Stupid Level provider preset#Credential host boundary]]
  it.each([
    ["https://aistupidlevel.info/v1", true],
    ["https://AISTUPIDLEVEL.INFO:443/v1", true],
    ["aistupidlevel.info/v1", true],
    ["https://aistupidlevel.info.:443/v1", true],
    ["https://openai.com:password@aistupidlevel.info/v1", true],
    ["https://aistupidlevel.info/v1/api.openai.com", true],
    ["https://aistupidlevel.info:443@evil.example/v1", false],
    ["https://aistupidlevel.info.attacker.example/v1", false],
    ["https://evil.example/aistupidlevel.info/v1", false],
    ["https://www.aistupidlevel.info/v1", false],
    ["ftp://aistupidlevel.info/v1", false],
  ])(
    "resolves AI Stupid Level credentials only for its HTTP host %s",
    (url, known) => {
      expect(expectedEnvKeyForUrl(url)).toBe(
        known ? "AISTUPIDLEVEL_API_KEY" : CUSTOM_API_KEY_ENV,
      );
      expect(isKnownProviderUrl(url)).toBe(known);
      expect(hostDerivedEnvKeyForUrl(url)).toBe(
        known ? "AISTUPIDLEVEL_API_KEY" : null,
      );
    },
  );
  // @lat: [[provider-setup#Cheaper Inference provider preset#Credential host boundary]]
  it.each([
    ["https://user:pass@api.cheaperinference.com:443/v1", true],
    ["https://API.CHEAPERINFERENCE.COM:443/v1", true],
    ["api.cheaperinference.com/v1", true],
    ["https://api.cheaperinference.com.:443/v1", true],
    ["https://openai.com:password@api.cheaperinference.com/v1", true],
    ["https://api.cheaperinference.com/v1/api.openai.com", true],
    ["https://api.cheaperinference.com/api.deepseek.com/v1", true],
    ["https://api.cheaperinference.com:443@evil.example/v1", false],
    ["https://user:pass@api.cheaperinference.com.attacker.example/v1", false],
    ["https://evil.example/api.cheaperinference.com/v1", false],
    ["ftp://api.cheaperinference.com/v1", false],
  ])(
    "resolves Cheaper Inference credentials only for the parsed HTTP host %s",
    (url, known) => {
      expect(expectedEnvKeyForUrl(url)).toBe(
        known ? "CHEAPERINFERENCE_API_KEY" : CUSTOM_API_KEY_ENV,
      );
      expect(isKnownProviderUrl(url)).toBe(known);
      expect(hostDerivedEnvKeyForUrl(url)).toBe(
        known ? "CHEAPERINFERENCE_API_KEY" : null,
      );
    },
  );

  // @lat: [[provider-setup#Opper provider preset#Credential host boundary]]
  it.each([
    ["https://user:pass@api.opper.ai:443/v3/compat", true],
    ["https://API.OPPER.AI:443/v3/compat", true],
    ["api.opper.ai/v3/compat", true],
    ["https://api.opper.ai.:443/v3/compat", true],
    ["https://openai.com:password@api.opper.ai/v3/compat", true],
    ["https://api.opper.ai/v3/compat/api.openai.com", true],
    ["https://api.opper.ai/api.deepseek.com/v3/compat", true],
    ["https://api.opper.ai:443@evil.example/v3/compat", false],
    ["https://user:pass@api.opper.ai.attacker.example/v3/compat", false],
    ["https://evil.example/api.opper.ai/v3/compat", false],
    ["https://copper.ai/v3/compat", false],
    ["ftp://api.opper.ai/v3/compat", false],
  ])(
    "resolves Opper credentials only for the parsed HTTP host %s",
    (url, known) => {
      expect(expectedEnvKeyForUrl(url)).toBe(
        known ? "OPPER_API_KEY" : CUSTOM_API_KEY_ENV,
      );
      expect(isKnownProviderUrl(url)).toBe(known);
      expect(hostDerivedEnvKeyForUrl(url)).toBe(known ? "OPPER_API_KEY" : null);
    },
  );

  // @lat: [[provider-setup#TrustedRouter provider preset#Credential host boundary]]
  it.each([
    ["https://user:pass@api.trustedrouter.com:443/v1", true],
    ["https://API.TRUSTEDROUTER.COM:443/v1", true],
    ["api.trustedrouter.com/v1", true],
    ["https://api.trustedrouter.com.:443/v1", true],
    ["https://openai.com:password@api.trustedrouter.com/v1", true],
    ["https://api.trustedrouter.com/v1/api.openai.com", true],
    ["https://api.trustedrouter.com/api.deepseek.com/v1", true],
    ["https://api.trustedrouter.com:443@evil.example/v1", false],
    ["https://user:pass@api.trustedrouter.com.attacker.example/v1", false],
    ["https://evil.example/api.trustedrouter.com/v1", false],
    ["https://nottrustedrouter.com/v1", false],
    ["ftp://api.trustedrouter.com/v1", false],
  ])(
    "resolves TrustedRouter credentials only for the parsed HTTP host %s",
    (url, known) => {
      expect(expectedEnvKeyForUrl(url)).toBe(
        known ? "TRUSTEDROUTER_API_KEY" : CUSTOM_API_KEY_ENV,
      );
      expect(isKnownProviderUrl(url)).toBe(known);
      expect(hostDerivedEnvKeyForUrl(url)).toBe(
        known ? "TRUSTEDROUTER_API_KEY" : null,
      );
    },
  );

  // @lat: [[provider-setup#Requesty provider preset#Credential host boundary]]
  it.each([
    ["https://user:pass@router.requesty.ai:443/v1", true],
    ["https://ROUTER.EU.REQUESTY.AI:443/v1", true],
    ["router.requesty.ai/v1", true],
    ["https://router.requesty.ai.:443/v1", true],
    ["https://openai.com:password@router.requesty.ai/v1", true],
    ["https://router.requesty.ai/v1/api.openai.com", true],
    ["https://router.requesty.ai/api.deepseek.com/v1", true],
    ["https://router.requesty.ai:443@evil.example/v1", false],
    ["https://user:pass@requesty.ai.attacker.example/v1", false],
    ["https://evil.example/requesty.ai/v1", false],
    ["ftp://router.requesty.ai/v1", false],
  ])(
    "resolves Requesty credentials only for the parsed HTTP host %s",
    (url, known) => {
      expect(expectedEnvKeyForUrl(url)).toBe(
        known ? "REQUESTY_API_KEY" : CUSTOM_API_KEY_ENV,
      );
      expect(isKnownProviderUrl(url)).toBe(known);
      expect(hostDerivedEnvKeyForUrl(url)).toBe(
        known ? "REQUESTY_API_KEY" : null,
      );
    },
  );
  it("covers each known commercial OpenAI-compatible host", () => {
    const expected: Record<string, string> = {
      "https://openrouter.ai/api/v1": "OPENROUTER_API_KEY",
      "https://api.anthropic.com/v1": "ANTHROPIC_API_KEY",
      "https://api.openai.com/v1": "OPENAI_API_KEY",
      "https://api.aimlapi.com/v1": "AIMLAPI_API_KEY",
      "https://huggingface.co/api": "HF_TOKEN",
      "https://api.groq.com/openai/v1": "GROQ_API_KEY",
      "https://api.deepseek.com/v1": "DEEPSEEK_API_KEY",
      "https://api.together.xyz/v1": "TOGETHER_API_KEY",
      "https://api.fireworks.ai/inference/v1": "FIREWORKS_API_KEY",
      "https://api.cerebras.ai/v1": "CEREBRAS_API_KEY",
      "https://api.mistral.ai/v1": "MISTRAL_API_KEY",
      "https://api.perplexity.ai": "PERPLEXITY_API_KEY",
      "https://api.atlascloud.ai/v1": "ATLASCLOUD_API_KEY",
      "https://api.novita.ai/openai/v1": "NOVITA_API_KEY",
      "https://router.requesty.ai/v1": "REQUESTY_API_KEY",
      "https://global.api-route.com/v1": "API_ROUTE_API_KEY",
      "https://api.martllm.com/v1": "MARTLLM_API_KEY",
      "https://api.stdcmpt.com/v1": "STDCMPT_API_KEY",
      "https://api.runcrate.ai/v1": "RUNCRATE_API_KEY",
      "https://router.eu.requesty.ai/v1": "REQUESTY_API_KEY",
      "https://api.cheaperinference.com/v1": "CHEAPERINFERENCE_API_KEY",
      "https://api.opper.ai/v3/compat": "OPPER_API_KEY",
      "https://api.trustedrouter.com/v1": "TRUSTEDROUTER_API_KEY",
      "https://aistupidlevel.info/v1": "AISTUPIDLEVEL_API_KEY",
    };
    for (const [url, envKey] of Object.entries(expected)) {
      expect(expectedEnvKeyForUrl(url)).toBe(envKey);
    }
  });

  it("matches case-insensitively (URL the user typed may vary in case)", () => {
    expect(expectedEnvKeyForUrl("https://OpenRouter.ai/api/v1")).toBe(
      "OPENROUTER_API_KEY",
    );
    expect(expectedEnvKeyForUrl("HTTPS://API.OPENAI.COM/V1")).toBe(
      "OPENAI_API_KEY",
    );
  });

  it("falls back to CUSTOM_API_KEY for unknown hosts", () => {
    expect(expectedEnvKeyForUrl("https://www.arccodex.com/api/codex/v1")).toBe(
      CUSTOM_API_KEY_ENV,
    );
    expect(expectedEnvKeyForUrl("http://localhost:11434/v1")).toBe(
      CUSTOM_API_KEY_ENV,
    );
    expect(expectedEnvKeyForUrl("http://192.168.1.50:1234/v1")).toBe(
      CUSTOM_API_KEY_ENV,
    );
  });

  it("only gives the Requesty key to requesty.ai and its subdomains", () => {
    expect(expectedEnvKeyForUrl("https://requesty.ai/v1")).toBe(
      "REQUESTY_API_KEY",
    );
    expect(expectedEnvKeyForUrl("https://router.requesty.ai:443/v1")).toBe(
      "REQUESTY_API_KEY",
    );
    for (const url of [
      "https://requesty.ai.attacker.example/v1",
      "https://notrequesty.ai/v1",
      "https://attacker.example/requesty.ai/v1",
      "https://attacker.example/v1?host=router.requesty.ai",
      "https://router.requesty.ai@attacker.example/v1",
    ]) {
      expect(expectedEnvKeyForUrl(url)).toBe(CUSTOM_API_KEY_ENV);
    }
  });

  it("treats empty / null / undefined URL as CUSTOM_API_KEY", () => {
    expect(expectedEnvKeyForUrl("")).toBe(CUSTOM_API_KEY_ENV);
    expect(expectedEnvKeyForUrl(null)).toBe(CUSTOM_API_KEY_ENV);
    expect(expectedEnvKeyForUrl(undefined)).toBe(CUSTOM_API_KEY_ENV);
  });

  it("matches by hostname substring (path doesn't matter)", () => {
    expect(expectedEnvKeyForUrl("https://openrouter.ai")).toBe(
      "OPENROUTER_API_KEY",
    );
    expect(
      expectedEnvKeyForUrl("https://openrouter.ai/api/v1/chat/completions"),
    ).toBe("OPENROUTER_API_KEY");
  });
});

describe("isKnownProviderUrl", () => {
  it("returns true for hosts in URL_KEY_MAP", () => {
    expect(isKnownProviderUrl("https://api.openai.com/v1")).toBe(true);
    expect(isKnownProviderUrl("https://openrouter.ai/api/v1")).toBe(true);
  });

  it("returns false for unknown hosts and falsy inputs", () => {
    expect(isKnownProviderUrl("https://example.com")).toBe(false);
    expect(isKnownProviderUrl("http://localhost:11434")).toBe(false);
    expect(isKnownProviderUrl("")).toBe(false);
    expect(isKnownProviderUrl(null)).toBe(false);
    expect(isKnownProviderUrl(undefined)).toBe(false);
  });
});

describe("isLocalBaseUrl", () => {
  it("recognizes localhost, loopback, and private LAN base URLs", () => {
    const localUrls = [
      "http://localhost:11434/v1",
      "http://127.0.0.1:1234/v1",
      "http://0.0.0.0:1234/v1",
      "http://[::1]:1234/v1",
      "http://192.168.1.50:1234/v1",
      "http://10.0.0.12:1234/v1",
      "http://172.16.4.2:1234/v1",
      "http://172.31.4.2:1234/v1",
    ];
    for (const url of localUrls) {
      expect(isLocalBaseUrl(url)).toBe(true);
    }
  });

  it("does not treat public provider hosts as local", () => {
    expect(isLocalBaseUrl("https://api.openai.com/v1")).toBe(false);
    expect(isLocalBaseUrl("https://openrouter.ai/api/v1")).toBe(false);
    expect(isLocalBaseUrl("http://172.32.0.1:1234/v1")).toBe(false);
    expect(isLocalBaseUrl("")).toBe(false);
    expect(isLocalBaseUrl(null)).toBe(false);
    expect(isLocalBaseUrl(undefined)).toBe(false);
  });
});

describe("URL_KEY_MAP shape", () => {
  it("every entry has a unique env var name", () => {
    const envKeys = URL_KEY_MAP.map((m) => m.envKey);
    expect(new Set(envKeys).size).toBe(envKeys.length);
  });

  it("every pattern is case-insensitive", () => {
    for (const { pattern } of URL_KEY_MAP) {
      expect(pattern.flags).toContain("i");
    }
  });
});
