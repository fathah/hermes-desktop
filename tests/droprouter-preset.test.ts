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

describe("DropRouter preset", () => {
  // @lat: [[provider-setup#DropRouter provider preset#Setup persistence]]
  it("keeps setup, saved model branding, discovery and credentials on the same route", () => {
    const preset = LOCAL_PRESETS.find((entry) => entry.id === "droprouter");
    expect(preset).toBeDefined();
    expect(preset?.group).toBe("remote");
    expect(preset?.baseUrl).toBe("https://droprouter.com/v1");
    expect(preset?.envKey).toBe("DROPROUTER_API_KEY");
    expect(OPENAI_COMPAT_PROVIDERS.has("droprouter")).toBe(true);
    expect(canonicalProviderBaseUrl("droprouter")).toBe(preset?.baseUrl);
    expect(OPENAI_COMPATIBLE_BASE_URLS.droprouter).toBe(preset?.baseUrl);
    expect(displayBrandFromConfig("custom", preset?.baseUrl || "")).toBe(
      "droprouter",
    );
    expect(expectedEnvKeyForUrl(preset?.baseUrl)).toBe(preset?.envKey);
    expect(
      SETTINGS_SECTIONS.flatMap((section) => section.items),
    ).toContainEqual({
      key: "DROPROUTER_API_KEY",
      label: "constants.droprouterApiKey",
      type: "password",
      hint: "constants.droprouterHint",
    });
  });
});
