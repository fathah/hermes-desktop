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

describe("Sidehop preset", () => {
  // @lat: [[provider-setup#Sidehop provider preset#Setup persistence]]
  it("keeps setup, saved model branding, discovery and credentials on the same route", () => {
    const preset = LOCAL_PRESETS.find((entry) => entry.id === "sidehop");
    expect(preset).toBeDefined();
    expect(preset?.group).toBe("remote");
    expect(preset?.baseUrl).toBe("https://api.sidehop.com/v1");
    expect(preset?.envKey).toBe("SIDEHOP_API_KEY");
    expect(OPENAI_COMPAT_PROVIDERS.has("sidehop")).toBe(true);
    expect(canonicalProviderBaseUrl("sidehop")).toBe(preset?.baseUrl);
    expect(OPENAI_COMPATIBLE_BASE_URLS.sidehop).toBe(preset?.baseUrl);
    expect(displayBrandFromConfig("custom", preset?.baseUrl || "")).toBe(
      "sidehop",
    );
    expect(expectedEnvKeyForUrl(preset?.baseUrl)).toBe(preset?.envKey);
    expect(
      SETTINGS_SECTIONS.flatMap((section) => section.items),
    ).toContainEqual({
      key: "SIDEHOP_API_KEY",
      label: "constants.sidehopApiKey",
      type: "password",
      hint: "constants.sidehopHint",
    });
  });
});
