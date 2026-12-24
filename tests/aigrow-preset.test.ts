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

describe("AIGROW preset", () => {
  // @lat: [[provider-setup#AIGROW provider preset#Setup persistence]]
  it("keeps setup, saved model branding, discovery and credentials on the same route", () => {
    const preset = LOCAL_PRESETS.find((entry) => entry.id === "aigrow");
    expect(preset).toBeDefined();
    expect(preset?.group).toBe("remote");
    expect(preset?.baseUrl).toBe("https://aigrow.gg/v1");
    expect(preset?.envKey).toBe("AIGROW_API_KEY");
    expect(OPENAI_COMPAT_PROVIDERS.has("aigrow")).toBe(true);
    expect(canonicalProviderBaseUrl("aigrow")).toBe(preset?.baseUrl);
    expect(OPENAI_COMPATIBLE_BASE_URLS.aigrow).toBe(preset?.baseUrl);
    expect(displayBrandFromConfig("custom", preset?.baseUrl || "")).toBe(
      "aigrow",
    );
    expect(expectedEnvKeyForUrl(preset?.baseUrl)).toBe(preset?.envKey);
    expect(
      SETTINGS_SECTIONS.flatMap((section) => section.items),
    ).toContainEqual({
      key: "AIGROW_API_KEY",
      label: "constants.aigrowApiKey",
      type: "password",
      hint: "constants.aigrowHint",
    });
  });
});
