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

describe("Voight preset", () => {
  // @lat: [[provider-setup#Voight provider preset#Setup persistence]]
  it("keeps setup, saved model branding, discovery and credentials on the same route", () => {
    const preset = LOCAL_PRESETS.find((entry) => entry.id === "voight");
    expect(preset).toBeDefined();
    expect(preset?.group).toBe("remote");
    expect(preset?.baseUrl).toBe("https://gateway.voight.xyz/v1");
    expect(preset?.envKey).toBe("VOIGHT_API_KEY");
    expect(OPENAI_COMPAT_PROVIDERS.has("voight")).toBe(true);
    expect(canonicalProviderBaseUrl("voight")).toBe(preset?.baseUrl);
    expect(OPENAI_COMPATIBLE_BASE_URLS.voight).toBe(preset?.baseUrl);
    expect(displayBrandFromConfig("custom", preset?.baseUrl || "")).toBe(
      "voight",
    );
    expect(expectedEnvKeyForUrl(preset?.baseUrl)).toBe(preset?.envKey);
    expect(
      SETTINGS_SECTIONS.flatMap((section) => section.items),
    ).toContainEqual({
      key: "VOIGHT_API_KEY",
      label: "constants.voightApiKey",
      type: "password",
      hint: "constants.voightHint",
    });
  });
});
