import { describe, expect, it } from "vitest";
import { contrastRatio, mix, parseHex, rgbaToHsva, type HSVA } from "./color";
import {
  ALPHA_TOKENS,
  SEED_TOKENS,
  THEME_CREATOR_HIDDEN_TOKENS,
  THEME_TOKENS,
  createInitialTokenState,
  resolvePalette,
  resolveToken,
  tokenLabel,
  type ThemeToken,
  type TokenState,
  type TokenStates,
} from "./tokens";

function hsva(hex: string, alpha = 1): HSVA {
  const rgba = parseHex(hex);
  if (!rgba) throw new Error(`Bad fixture: ${hex}`);
  return rgbaToHsva({ ...rgba, a: alpha });
}

function states(
  entries: Partial<Record<ThemeToken, TokenState>> = {},
): Map<ThemeToken, TokenState> {
  const map = new Map<ThemeToken, TokenState>();
  for (const token of SEED_TOKENS) {
    map.set(token, { auto: false, manual: hsva("#000000") });
  }
  for (const [token, state] of Object.entries(entries)) {
    if (state) map.set(token as ThemeToken, state);
  }
  return map;
}

function darkStates(
  entries: Partial<Record<ThemeToken, TokenState>> = {},
): Map<ThemeToken, TokenState> {
  const map = states(entries);
  map.set("bg-primary", { auto: false, manual: hsva("#212121") });
  map.set("bg-secondary", { auto: false, manual: hsva("#171717") });
  map.set("accent", { auto: false, manual: hsva("#003F7A") });
  return map;
}

function lightStates(): Map<ThemeToken, TokenState> {
  const map = states();
  map.set("bg-primary", { auto: false, manual: hsva("#FFFFFF") });
  map.set("bg-secondary", { auto: false, manual: hsva("#F8F8F8") });
  map.set("accent", { auto: false, manual: hsva("#003F7A") });
  return map;
}

describe("theme token registry", () => {
  it("keeps all 34 main.css tokens with labels", () => {
    expect(THEME_TOKENS).toHaveLength(34);
    expect(new Set(THEME_TOKENS).size).toBe(34);
    expect(THEME_TOKENS).not.toContain("bg-hover");
    expect(tokenLabel("bg-primary")).toBe("App background");
    expect(tokenLabel("primary-hover")).toBe("Primary hover background");
    expect(tokenLabel("secondary-hover")).toBe("Secondary hover background");
    expect(tokenLabel("primary-accent-text")).toBe("Primary accent text");
    expect(tokenLabel("secondary-accent-text")).toBe("Secondary accent text");
    expect(tokenLabel("text-primary-muted")).toBe("Primary muted text");
    expect(tokenLabel("text-secondary")).toBe("Secondary text");
    expect(tokenLabel("text-secondary-muted")).toBe("Secondary muted text");
    expect(tokenLabel("selection")).toBe("Selection");
    expect([...THEME_CREATOR_HIDDEN_TOKENS].sort()).toEqual([
      "error-bg",
      "primary-accent-text",
      "secondary-accent-text",
      "success-bg",
      "warning-bg",
    ]);
  });

  it("marks the seven tint tokens", () => {
    expect([...ALPHA_TOKENS].sort()).toEqual(
      [
        "accent-subtle",
        "border",
        "border-bright",
        "error-bg",
        "selection",
        "success-bg",
        "warning-bg",
      ].sort(),
    );
  });

  it("creates the right initial auto state per token", () => {
    const map = darkStates();
    expect(createInitialTokenState("bg-tertiary", map).auto).toBe(true);
    expect(createInitialTokenState("success", map)).toMatchObject({
      auto: false,
    });
    expect(createInitialTokenState("border", map).auto).toBe(true);
  });
});

describe("auto-set derivation", () => {
  it("derives the dark palette from the three seeds", () => {
    const { appearance, colors } = resolvePalette(darkStates());
    expect(appearance).toBe("dark");
    expect(colors["bg-tertiary"].r).toBeCloseTo(33 + (236 - 33) * 0.07, 4);
    expect(colors["bg-elevated"]).toEqual(colors["bg-tertiary"]);
    expect(colors["text-primary"]).toEqual({ r: 236, g: 236, b: 236, a: 1 });
    expect(colors["border"].a).toBeCloseTo(0.06);
    expect(colors["border-bright"].a).toBeCloseTo(0.11);
    expect(colors["accent-subtle"].a).toBeCloseTo(0.15);
    expect(colors["selection"].a).toBeCloseTo(0.7);
  });

  it("switches to the light branch when the seed background is light", () => {
    const { appearance, colors } = resolvePalette(lightStates());
    expect(appearance).toBe("light");
    expect(colors["text-primary"]).toEqual({ r: 17, g: 17, b: 17, a: 1 });
    expect(colors["border"].a).toBe(1);
    expect(colors["border-bright"].a).toBe(1);
    expect(colors["accent-subtle"].a).toBeCloseTo(0.08);
    expect(colors["selection"].a).toBeCloseTo(0.3);
    expect(colors["accent-hover"].b).toBeLessThan(colors.accent.b);
  });

  it("keeps accent text readable against both surfaces while preserving hue", () => {
    for (const map of [darkStates(), lightStates()]) {
      const { colors } = resolvePalette(map);
      const accentText = colors["primary-accent-text"];
      const secondaryAccentText = colors["secondary-accent-text"];
      expect(
        contrastRatio(accentText, colors["bg-primary"]),
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(secondaryAccentText, colors["bg-secondary"]),
      ).toBeGreaterThanOrEqual(4.5);

      const accentHue = rgbaToHsva(colors.accent).h;
      const textHue = rgbaToHsva(accentText).h;
      const surfaceHue = rgbaToHsva(secondaryAccentText).h;
      const hueDistance = (a: number, b: number): number => {
        const distance = Math.abs(a - b) % 360;
        return Math.min(distance, 360 - distance);
      };
      expect(hueDistance(accentHue, textHue)).toBeLessThanOrEqual(1);
      expect(hueDistance(accentHue, surfaceHue)).toBeLessThanOrEqual(1);
    }
  });

  it("derives each accent foreground independently from its own surface", () => {
    const base = resolvePalette(darkStates());

    const primaryStates = darkStates();
    primaryStates.set("bg-primary", {
      auto: false,
      manual: hsva("#000000"),
    });
    const primaryBackgroundChanged = resolvePalette(primaryStates);
    expect(primaryBackgroundChanged.colors["primary-accent-text"]).not.toEqual(
      base.colors["primary-accent-text"],
    );
    expect(primaryBackgroundChanged.colors["secondary-accent-text"]).toEqual(
      base.colors["secondary-accent-text"],
    );

    const secondaryStates = darkStates();
    secondaryStates.set("bg-secondary", {
      auto: false,
      manual: hsva("#3A3A3A"),
    });
    const secondaryBackgroundChanged = resolvePalette(secondaryStates);
    expect(
      secondaryBackgroundChanged.colors["secondary-accent-text"],
    ).not.toEqual(base.colors["secondary-accent-text"]);
    expect(secondaryBackgroundChanged.colors["primary-accent-text"]).toEqual(
      base.colors["primary-accent-text"],
    );
  });

  it("picks the higher-contrast user bubble text", () => {
    const { colors } = resolvePalette(darkStates());
    expect(
      contrastRatio(colors["user-bubble-text"], colors["user-bubble"]),
    ).toBeGreaterThanOrEqual(
      contrastRatio(colors["bg-primary"], colors["user-bubble"]),
    );
  });

  it("derives each text pair independently from its own surface", () => {
    const base = resolvePalette(darkStates());
    const primaryOverride = resolvePalette(
      darkStates({
        "text-primary": { auto: false, manual: hsva("#FF0000") },
      }),
    );
    expect(primaryOverride.colors["text-primary-muted"]).not.toEqual(
      base.colors["text-primary-muted"],
    );
    expect(primaryOverride.colors["agent-bubble-text"]).toEqual(
      primaryOverride.colors["text-primary"],
    );
    expect(primaryOverride.colors["text-secondary"]).toEqual(
      base.colors["text-secondary"],
    );
    expect(primaryOverride.colors["text-secondary-muted"]).toEqual(
      base.colors["text-secondary-muted"],
    );

    const secondaryOverride = resolvePalette(
      darkStates({
        "text-secondary": { auto: false, manual: hsva("#00FF00") },
      }),
    );
    expect(secondaryOverride.colors["text-secondary-muted"]).not.toEqual(
      base.colors["text-secondary-muted"],
    );
    expect(secondaryOverride.colors["text-primary-muted"]).toEqual(
      base.colors["text-primary-muted"],
    );
  });

  it("pairs light primary and dark secondary text with opposite-polarity palettes", () => {
    const map = darkStates();
    map.set("bg-primary", { auto: false, manual: hsva("#FFFFFF") });
    map.set("bg-secondary", { auto: false, manual: hsva("#171717") });
    const { colors } = resolvePalette(map);
    expect(colors["text-primary"]).toEqual({ r: 17, g: 17, b: 17, a: 1 });
    expect(colors["text-secondary"]).toEqual({ r: 236, g: 236, b: 236, a: 1 });
    expect(
      contrastRatio(colors["text-primary"], colors["bg-primary"]),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrastRatio(colors["text-secondary"], colors["bg-secondary"]),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it("derives surface-paired hover tokens from their own surface and text", () => {
    for (const map of [darkStates(), lightStates()]) {
      const { colors } = resolvePalette(map);
      expect(colors["primary-hover"]).toEqual(
        mix(colors["bg-primary"], colors["text-primary"], 0.1),
      );
      expect(colors["secondary-hover"]).toEqual(
        mix(colors["bg-secondary"], colors["text-secondary"], 0.1),
      );
      expect(colors["primary-hover"].a).toBe(1);
      expect(colors["secondary-hover"].a).toBe(1);
    }

    const base = resolvePalette(darkStates());
    const secondaryOverride = resolvePalette(
      darkStates({
        "text-secondary": { auto: false, manual: hsva("#00FF00") },
      }),
    );
    expect(secondaryOverride.colors["secondary-hover"]).not.toEqual(
      base.colors["secondary-hover"],
    );
    expect(secondaryOverride.colors["primary-hover"]).toEqual(
      base.colors["primary-hover"],
    );
  });

  it("keeps auto-set text pairs at AA on normal, mid-tone and extreme surfaces", () => {
    const pairs: Array<[string, string]> = [
      ["#212121", "#171717"],
      ["#FFFFFF", "#F8F8F8"],
      ["#FFFFFF", "#171717"],
      ["#171717", "#FFFFFF"],
      ["#808080", "#7F7F7F"],
    ];
    for (const [primary, secondary] of pairs) {
      const map = darkStates();
      map.set("bg-primary", { auto: false, manual: hsva(primary) });
      map.set("bg-secondary", { auto: false, manual: hsva(secondary) });
      const { colors } = resolvePalette(map);
      expect(
        contrastRatio(colors["text-primary"], colors["bg-primary"]),
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(colors["text-primary-muted"], colors["bg-primary"]),
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(colors["text-secondary"], colors["bg-secondary"]),
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(colors["text-secondary-muted"], colors["bg-secondary"]),
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("defaults status colours and tints them with the accent", () => {
    const off = resolvePalette(darkStates());
    expect(off.colors.success).toEqual({ r: 34, g: 197, b: 94, a: 1 });
    expect(off.colors.error).toEqual({ r: 239, g: 68, b: 68, a: 1 });
    expect(off.colors.warning).toEqual({ r: 245, g: 158, b: 11, a: 1 });

    const on = resolvePalette(
      darkStates({
        success: { auto: true, manual: hsva("#22C55E") },
        error: { auto: true, manual: hsva("#EF4444") },
        warning: { auto: true, manual: hsva("#F59E0B") },
      }),
    );
    expect(on.colors.success).not.toEqual(off.colors.success);
    expect(on.colors.error).not.toEqual(off.colors.error);
    expect(on.colors.warning).not.toEqual(off.colors.warning);
    expect(on.colors.success.b).toBeGreaterThan(off.colors.success.b);
  });

  it("derives status backgrounds from their foreground, including tinted statuses", () => {
    const { colors } = resolvePalette(darkStates());
    expect(colors["success-bg"]).toMatchObject({
      r: colors.success.r,
      g: colors.success.g,
      b: colors.success.b,
    });
    expect(colors["success-bg"].a).toBeCloseTo(0.14);
    expect(colors["error-bg"].a).toBeCloseTo(0.12);
    expect(colors["warning-bg"].a).toBeCloseTo(0.14);

    const tinted = resolvePalette(
      darkStates({
        success: { auto: true, manual: hsva("#22C55E") },
        error: { auto: true, manual: hsva("#EF4444") },
        warning: { auto: true, manual: hsva("#F59E0B") },
      }),
    ).colors;
    for (const [bg, status, alpha] of [
      ["success-bg", "success", 0.14],
      ["error-bg", "error", 0.12],
      ["warning-bg", "warning", 0.14],
    ] as const) {
      expect(tinted[bg]).toMatchObject({
        r: tinted[status].r,
        g: tinted[status].g,
        b: tinted[status].b,
      });
      expect(tinted[bg].a).toBeCloseTo(alpha);
      expect(tinted[bg]).not.toEqual(colors[bg]);
    }
  });

  it("makes primary yellow follow warning, including manual edits", () => {
    const { colors } = resolvePalette(
      darkStates({
        warning: { auto: false, manual: hsva("#123456") },
      }),
    );
    expect(colors["primary-yellow"]).toEqual(colors.warning);
  });

  it("keeps structural aliases in step", () => {
    const { colors } = resolvePalette(darkStates());
    expect(colors["code-bg"]).toEqual(colors["bg-secondary"]);
    expect(colors["agent-bubble"]).toEqual(colors["bg-tertiary"]);
    expect(colors["scrollbar-thumb"]).toEqual(colors["bg-active"]);
    expect(colors["scrollbar-hover"]).toEqual(colors["text-primary-muted"]);
    expect(colors["border-focus"]).toEqual(colors.accent);
    expect(colors["user-bubble"]).toEqual(colors.accent);
  });

  it("forces opacity on tokens without alpha", () => {
    const map = darkStates({
      accent: { auto: false, manual: hsva("#003F7A", 0.25) },
      border: { auto: false, manual: hsva("#FFFFFF", 0.2) },
    });
    const { colors } = resolvePalette(map);
    expect(colors.accent.a).toBe(1);
    expect(colors.border.a).toBeCloseTo(0.2);
  });

  it("supports the single-token resolver", () => {
    const map: TokenStates = darkStates();
    expect(resolveToken("bg-primary", map)).toEqual({
      r: 33,
      g: 33,
      b: 33,
      a: 1,
    });
  });
});
