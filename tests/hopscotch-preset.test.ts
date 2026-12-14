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

describe("Hopscotch preset", () => {
  // @lat: [[provider-setup#Hopscotch provider preset#Setup persistence]]
  it("keeps setup, saved model branding, discovery and credentials on the same route", () => {
    const preset = LOCAL_PRESETS.find((entry) => entry.id === "hopscotch");
    expect(preset).toBeDefined();
    expect(preset?.group).toBe("remote");
    expect(preset?.baseUrl).toBe("https://api.hopscotchlabs.ai/v1");
    expect(preset?.envKey).toBe("HOPSCOTCHLABS_API_KEY");
    expect(OPENAI_COMPAT_PROVIDERS.has("hopscotch")).toBe(true);
    expect(canonicalProviderBaseUrl("hopscotch")).toBe(preset?.baseUrl);
    expect(OPENAI_COMPATIBLE_BASE_URLS.hopscotch).toBe(preset?.baseUrl);
    expect(displayBrandFromConfig("custom", preset?.baseUrl || "")).toBe(
      "hopscotch",
    );
    expect(expectedEnvKeyForUrl(preset?.baseUrl)).toBe(preset?.envKey);
    expect(
      SETTINGS_SECTIONS.flatMap((section) => section.items),
    ).toContainEqual({
      key: "HOPSCOTCHLABS_API_KEY",
      label: "constants.hopscotchApiKey",
      type: "password",
      hint: "constants.hopscotchHint",
    });
  });
});
