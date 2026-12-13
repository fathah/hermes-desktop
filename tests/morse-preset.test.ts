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

describe("Morse preset", () => {
  // @lat: [[provider-setup#Morse provider preset#Setup persistence]]
  it("keeps setup, saved model branding, discovery and credentials on the same route", () => {
    const preset = LOCAL_PRESETS.find((entry) => entry.id === "morse");
    expect(preset).toBeDefined();
    expect(preset?.group).toBe("remote");
    expect(preset?.baseUrl).toBe("https://inference.trymorse.ai/v1");
    expect(preset?.envKey).toBe("TRYMORSE_API_KEY");
    expect(OPENAI_COMPAT_PROVIDERS.has("morse")).toBe(true);
    expect(canonicalProviderBaseUrl("morse")).toBe(preset?.baseUrl);
    expect(OPENAI_COMPATIBLE_BASE_URLS.morse).toBe(preset?.baseUrl);
    expect(displayBrandFromConfig("custom", preset?.baseUrl || "")).toBe(
      "morse",
    );
    expect(expectedEnvKeyForUrl(preset?.baseUrl)).toBe(preset?.envKey);
    expect(
      SETTINGS_SECTIONS.flatMap((section) => section.items),
    ).toContainEqual({
      key: "TRYMORSE_API_KEY",
      label: "constants.morseApiKey",
      type: "password",
      hint: "constants.morseHint",
    });
  });
});
