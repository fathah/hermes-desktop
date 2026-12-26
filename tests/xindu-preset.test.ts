// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import BrandLogo from "../src/renderer/src/components/common/BrandLogo";
import {
  LOCAL_PRESETS,
  OPENAI_COMPATIBLE_BASE_URLS,
  SETTINGS_SECTIONS,
  displayBrandFromConfig,
  providerKeyUrlForEnvKey,
  providerNameForEnvKey,
  providerRouteForEnvKey,
} from "../src/renderer/src/constants";
import { canonicalProviderBaseUrl } from "../src/main/provider-registry";
import { APP_LOCALES, t } from "../src/shared/i18n";
import {
  OPENAI_COMPAT_PROVIDERS,
  expectedEnvKeyForUrl,
} from "../src/shared/url-key-map";

describe("Xindu preset", () => {
  // @lat: [[provider-setup#Xindu provider preset#Setup persistence]]
  it("keeps setup, key-creation URL, saved model branding, discovery and credentials on the same route", () => {
    const preset = LOCAL_PRESETS.find((entry) => entry.id === "xindu");
    expect(preset).toBeDefined();
    expect(preset?.group).toBe("remote");
    expect(preset?.baseUrl).toBe("https://xindu.xyz/v1");
    expect(preset?.envKey).toBe("XINDU_API_KEY");
    expect(preset?.url).toBe("https://xindu.xyz");
    expect(OPENAI_COMPAT_PROVIDERS.has("xindu")).toBe(true);
    expect(canonicalProviderBaseUrl("xindu")).toBe(preset?.baseUrl);
    expect(OPENAI_COMPATIBLE_BASE_URLS.xindu).toBe(preset?.baseUrl);
    expect(displayBrandFromConfig("custom", preset?.baseUrl || "")).toBe(
      "xindu",
    );
    expect(expectedEnvKeyForUrl(preset?.baseUrl)).toBe(preset?.envKey);
    expect(providerRouteForEnvKey("XINDU_API_KEY")).toEqual({
      provider: "custom",
      baseUrl: "https://xindu.xyz/v1",
    });
    expect(providerNameForEnvKey("XINDU_API_KEY")).toBe("Xindu");
    expect(providerKeyUrlForEnvKey("XINDU_API_KEY")).toBe("https://xindu.xyz");
    expect(
      SETTINGS_SECTIONS.flatMap((section) => section.items),
    ).toContainEqual({
      key: "XINDU_API_KEY",
      label: "constants.xinduApiKey",
      type: "password",
      hint: "constants.xinduHint",
    });
  });

  it("resolves dedicated Xindu brand logos across preset, env key and native model ids", () => {
    const first = render(createElement(BrandLogo, { provider: "xindu" }));
    expect(screen.getByAltText("xindu")).toBeInTheDocument();
    first.unmount();

    const second = render(
      createElement(BrandLogo, { provider: "XINDU_API_KEY" }),
    );
    expect(screen.getByAltText("xindu")).toBeInTheDocument();
    second.unmount();

    const third = render(
      createElement(BrandLogo, { provider: "custom", modelId: "xindu-1" }),
    );
    expect(screen.getByAltText("xindu")).toBeInTheDocument();
    third.unmount();
  });

  it("provides translated preset and key labels across all app locales", () => {
    for (const locale of APP_LOCALES) {
      expect(t("constants.xindu", locale)).toBe("Xindu");
      expect(t("setup.localPresets.xindu", locale)).toBe("Xindu");
      expect(t("constants.xinduApiKey", locale)).not.toBe(
        "constants.xinduApiKey",
      );
      expect(t("constants.xinduHint", locale)).not.toBe("constants.xinduHint");
    }
  });
});
