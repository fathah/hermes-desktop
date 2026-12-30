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

describe("Anubis Router preset", () => {
  // @lat: [[provider-setup#Anubis Router provider preset#Setup persistence]]
  it("keeps setup, saved model branding, discovery and credentials on the same route", () => {
    const preset = LOCAL_PRESETS.find((entry) => entry.id === "anubis-router");
    expect(preset).toBeDefined();
    expect(preset?.group).toBe("remote");
    expect(preset?.baseUrl).toBe("https://api.anubisrouter.com/v1");
    expect(preset?.envKey).toBe("ANUBIS_ROUTER_API_KEY");
    expect(OPENAI_COMPAT_PROVIDERS.has("anubis-router")).toBe(true);
    expect(canonicalProviderBaseUrl("anubis-router")).toBe(preset?.baseUrl);
    expect(OPENAI_COMPATIBLE_BASE_URLS["anubis-router"]).toBe(preset?.baseUrl);
    expect(displayBrandFromConfig("custom", preset?.baseUrl || "")).toBe(
      "anubis-router",
    );
    expect(expectedEnvKeyForUrl(preset?.baseUrl)).toBe(preset?.envKey);
    expect(
      SETTINGS_SECTIONS.flatMap((section) => section.items),
    ).toContainEqual({
      key: "ANUBIS_ROUTER_API_KEY",
      label: "constants.anubisRouterApiKey",
      type: "password",
      hint: "constants.anubisRouterHint",
    });
  });
});
