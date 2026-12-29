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

describe("Flatkey preset", () => {
  // @lat: [[provider-setup#Flatkey provider preset#Setup persistence]]
  it("keeps setup, saved model branding, discovery and credentials on the same route", () => {
    const preset = LOCAL_PRESETS.find((entry) => entry.id === "flatkey");
    expect(preset).toBeDefined();
    expect(preset?.group).toBe("remote");
    expect(preset?.baseUrl).toBe("https://router.flatkey.ai/v1");
    expect(preset?.envKey).toBe("FLATKEY_API_KEY");
    expect(OPENAI_COMPAT_PROVIDERS.has("flatkey")).toBe(true);
    expect(canonicalProviderBaseUrl("flatkey")).toBe(preset?.baseUrl);
    expect(OPENAI_COMPATIBLE_BASE_URLS.flatkey).toBe(preset?.baseUrl);
    expect(displayBrandFromConfig("custom", preset?.baseUrl || "")).toBe(
      "flatkey",
    );
    expect(expectedEnvKeyForUrl(preset?.baseUrl)).toBe(preset?.envKey);
    expect(
      SETTINGS_SECTIONS.flatMap((section) => section.items),
    ).toContainEqual({
      key: "FLATKEY_API_KEY",
      label: "constants.flatkeyApiKey",
      type: "password",
      hint: "constants.flatkeyHint",
    });
  });
});
