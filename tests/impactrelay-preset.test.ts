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

describe("Impact Relay preset", () => {
  // @lat: [[provider-setup#Impact Relay provider preset#Setup persistence]]
  it("keeps setup, saved model branding, discovery and credentials on the same route", () => {
    const preset = LOCAL_PRESETS.find((entry) => entry.id === "impactrelay");
    expect(preset).toBeDefined();
    expect(preset?.group).toBe("remote");
    expect(preset?.baseUrl).toBe("https://api.impact-relay.com/v1");
    expect(preset?.envKey).toBe("IMPACT_RELAY_API_KEY");
    expect(OPENAI_COMPAT_PROVIDERS.has("impactrelay")).toBe(true);
    expect(canonicalProviderBaseUrl("impactrelay")).toBe(preset?.baseUrl);
    expect(OPENAI_COMPATIBLE_BASE_URLS.impactrelay).toBe(preset?.baseUrl);
    expect(displayBrandFromConfig("custom", preset?.baseUrl || "")).toBe(
      "impactrelay",
    );
    expect(expectedEnvKeyForUrl(preset?.baseUrl)).toBe(preset?.envKey);
    expect(
      SETTINGS_SECTIONS.flatMap((section) => section.items),
    ).toContainEqual({
      key: "IMPACT_RELAY_API_KEY",
      label: "constants.impactrelayApiKey",
      type: "password",
      hint: "constants.impactrelayHint",
    });
  });
});
