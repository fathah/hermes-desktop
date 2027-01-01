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

describe("QuickSilver Pro preset", () => {
  // @lat: [[provider-setup#QuickSilver Pro provider preset#Setup persistence]]
  it("keeps setup, saved model branding, discovery and credentials on the same route", () => {
    const preset = LOCAL_PRESETS.find((entry) => entry.id === "quicksilverpro");
    expect(preset).toBeDefined();
    expect(preset?.group).toBe("remote");
    expect(preset?.baseUrl).toBe("https://api.quicksilverpro.io/v1");
    expect(preset?.envKey).toBe("QUICKSILVERPRO_API_KEY");
    expect(OPENAI_COMPAT_PROVIDERS.has("quicksilverpro")).toBe(true);
    expect(canonicalProviderBaseUrl("quicksilverpro")).toBe(preset?.baseUrl);
    expect(OPENAI_COMPATIBLE_BASE_URLS.quicksilverpro).toBe(preset?.baseUrl);
    expect(displayBrandFromConfig("custom", preset?.baseUrl || "")).toBe(
      "quicksilverpro",
    );
    expect(expectedEnvKeyForUrl(preset?.baseUrl)).toBe(preset?.envKey);
    expect(
      SETTINGS_SECTIONS.flatMap((section) => section.items),
    ).toContainEqual({
      key: "QUICKSILVERPRO_API_KEY",
      label: "constants.quicksilverproApiKey",
      type: "password",
      hint: "constants.quicksilverproHint",
    });
  });
});
