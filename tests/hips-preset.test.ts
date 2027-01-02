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

describe("HIPS preset", () => {
  // @lat: [[provider-setup#HIPS provider preset#Setup persistence]]
  it("keeps setup, saved model branding, discovery and credentials on the same route", () => {
    const preset = LOCAL_PRESETS.find((entry) => entry.id === "hips");
    expect(preset).toBeDefined();
    expect(preset?.group).toBe("remote");
    expect(preset?.baseUrl).toBe("https://ai.hips.com/v1");
    expect(preset?.envKey).toBe("HIPS_API_KEY");
    expect(OPENAI_COMPAT_PROVIDERS.has("hips")).toBe(true);
    expect(canonicalProviderBaseUrl("hips")).toBe(preset?.baseUrl);
    expect(OPENAI_COMPATIBLE_BASE_URLS.hips).toBe(preset?.baseUrl);
    expect(displayBrandFromConfig("custom", preset?.baseUrl || "")).toBe(
      "hips",
    );
    expect(expectedEnvKeyForUrl(preset?.baseUrl)).toBe(preset?.envKey);
    expect(
      SETTINGS_SECTIONS.flatMap((section) => section.items),
    ).toContainEqual({
      key: "HIPS_API_KEY",
      label: "constants.hipsApiKey",
      type: "password",
      hint: "constants.hipsHint",
    });
  });
});
