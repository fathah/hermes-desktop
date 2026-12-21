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

describe("WorldRouter preset", () => {
  // @lat: [[provider-setup#WorldRouter provider preset#Setup persistence]]
  it("keeps setup, saved model branding, discovery and credentials on the same route", () => {
    const preset = LOCAL_PRESETS.find((entry) => entry.id === "worldrouter");
    expect(preset).toBeDefined();
    expect(preset?.group).toBe("remote");
    expect(preset?.baseUrl).toBe("https://inference-api.worldrouter.ai/v1");
    expect(preset?.envKey).toBe("WORLDROUTER_API_KEY");
    expect(OPENAI_COMPAT_PROVIDERS.has("worldrouter")).toBe(true);
    expect(canonicalProviderBaseUrl("worldrouter")).toBe(preset?.baseUrl);
    expect(OPENAI_COMPATIBLE_BASE_URLS.worldrouter).toBe(preset?.baseUrl);
    expect(displayBrandFromConfig("custom", preset?.baseUrl || "")).toBe(
      "worldrouter",
    );
    expect(expectedEnvKeyForUrl(preset?.baseUrl)).toBe(preset?.envKey);
    expect(
      SETTINGS_SECTIONS.flatMap((section) => section.items),
    ).toContainEqual({
      key: "WORLDROUTER_API_KEY",
      label: "constants.worldrouterApiKey",
      type: "password",
      hint: "constants.worldrouterHint",
    });
  });
});
