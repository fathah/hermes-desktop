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

describe("Atlara preset", () => {
  // @lat: [[provider-setup#Atlara provider preset#Setup persistence]]
  it("keeps setup, saved model branding, discovery and credentials on the same route", () => {
    const preset = LOCAL_PRESETS.find((entry) => entry.id === "atlara");
    expect(preset).toBeDefined();
    expect(preset?.group).toBe("remote");
    expect(preset?.baseUrl).toBe("https://api.atlara.ai/v1");
    expect(preset?.envKey).toBe("ATLARA_API_KEY");
    expect(OPENAI_COMPAT_PROVIDERS.has("atlara")).toBe(true);
    expect(canonicalProviderBaseUrl("atlara")).toBe(preset?.baseUrl);
    expect(OPENAI_COMPATIBLE_BASE_URLS.atlara).toBe(preset?.baseUrl);
    expect(displayBrandFromConfig("custom", preset?.baseUrl || "")).toBe(
      "atlara",
    );
    expect(expectedEnvKeyForUrl(preset?.baseUrl)).toBe(preset?.envKey);
    expect(
      SETTINGS_SECTIONS.flatMap((section) => section.items),
    ).toContainEqual({
      key: "ATLARA_API_KEY",
      label: "constants.atlaraApiKey",
      type: "password",
      hint: "constants.atlaraHint",
    });
  });
});
