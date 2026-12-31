import { describe, expect, it } from "vitest";
import {
  LOCAL_PRESETS,
  OPENAI_COMPATIBLE_BASE_URLS,
  SETTINGS_SECTIONS,
  displayBrandFromConfig,
} from "../src/renderer/src/constants";
import { canonicalProviderBaseUrl } from "../src/main/provider-registry";
import {
  OPENAI_COMPAT_PROVIDERS,
  expectedEnvKeyForUrl,
} from "../src/shared/url-key-map";

describe("AI API preset", () => {
  // @lat: [[provider-setup#AI API (aiapi.network) provider preset#Setup persistence]]
  it("keeps setup, saved model branding, discovery and credentials on the same route", () => {
    const preset = LOCAL_PRESETS.find((entry) => entry.id === "aiapi-network");
    expect(preset).toBeDefined();
    expect(preset?.group).toBe("remote");
    expect(preset?.baseUrl).toBe("https://api.aiapi.network/v1");
    expect(preset?.envKey).toBe("AIAPI_API_KEY");
    expect(OPENAI_COMPAT_PROVIDERS.has("aiapi-network")).toBe(true);
    expect(canonicalProviderBaseUrl("aiapi-network")).toBe(preset?.baseUrl);
    expect(OPENAI_COMPATIBLE_BASE_URLS["aiapi-network"]).toBe(preset?.baseUrl);
    expect(displayBrandFromConfig("custom", preset?.baseUrl || "")).toBe(
      "aiapi-network",
    );
    expect(expectedEnvKeyForUrl(preset?.baseUrl)).toBe(preset?.envKey);
    expect(
      SETTINGS_SECTIONS.flatMap((section) => section.items),
    ).toContainEqual({
      key: "AIAPI_API_KEY",
      label: "constants.aiapiNetworkApiKey",
      type: "password",
      hint: "constants.aiapiNetworkHint",
    });
  });
});
