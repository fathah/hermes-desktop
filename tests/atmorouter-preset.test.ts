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

describe("AtmoRouter preset", () => {
  // @lat: [[provider-setup#AtmoRouter provider preset#Setup persistence]]
  it("keeps setup, saved model branding, discovery and credentials on the same route", () => {
    const preset = LOCAL_PRESETS.find((entry) => entry.id === "atmorouter");
    expect(preset).toBeDefined();
    expect(preset?.group).toBe("remote");
    expect(preset?.baseUrl).toBe("https://atmorouter.dev/v1");
    expect(preset?.envKey).toBe("ATMOROUTER_API_KEY");
    expect(OPENAI_COMPAT_PROVIDERS.has("atmorouter")).toBe(true);
    expect(canonicalProviderBaseUrl("atmorouter")).toBe(preset?.baseUrl);
    expect(OPENAI_COMPATIBLE_BASE_URLS.atmorouter).toBe(preset?.baseUrl);
    expect(displayBrandFromConfig("custom", preset?.baseUrl || "")).toBe(
      "atmorouter",
    );
    expect(expectedEnvKeyForUrl(preset?.baseUrl)).toBe(preset?.envKey);
    expect(
      SETTINGS_SECTIONS.flatMap((section) => section.items),
    ).toContainEqual({
      key: "ATMOROUTER_API_KEY",
      label: "constants.atmorouterApiKey",
      type: "password",
      hint: "constants.atmorouterHint",
    });
  });
});
