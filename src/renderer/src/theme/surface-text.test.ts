// @ts-expect-error Node built-ins are available to Vitest, but intentionally
// excluded from the renderer application's type environment.
import { readFileSync, readdirSync } from "node:fs";
// @ts-expect-error See the Vitest-only Node import above.
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio, parseHex, type RGBA } from "./color";

declare const __dirname: string;

const rendererRoot = join(__dirname, "..");

function collectFiles(directory: string, extensions: string[]): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFiles(path, extensions));
    } else if (extensions.some((extension) => entry.name.endsWith(extension))) {
      files.push(path);
    }
  }
  return files;
}

const displayPath = (file: string): string => relative(rendererRoot, file);
const cssFiles = collectFiles(rendererRoot, [".css"]).sort();
const sourceFiles = collectFiles(rendererRoot, [".ts", ".tsx"])
  .filter((file) => !file.includes(".test."))
  .sort();

interface Rule {
  selector: string;
  body: string;
  file: string;
}

const cssTexts = new Map<string, string>();
const rules: Rule[] = [];
for (const file of cssFiles) {
  const css = readFileSync(file, "utf8")
    .replace(/^@import[^;]+;/gm, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  cssTexts.set(file, css);
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = match[1].trim().replace(/\s+/g, " ");
    const body = match[2];
    if (selector.startsWith("@")) continue;
    if (/^(from|to|\d+(?:\.\d+)?%)$/.test(selector)) continue;
    rules.push({ selector, body, file });
  }
}

function backgroundValues(body: string): string[] {
  return [
    ...body.matchAll(/(?:^|;)\s*background(?:-color)?\s*:\s*([^;]+)/g),
  ].map((match) => match[1]);
}

function paintContext(body: string): "primary" | "secondary" | null {
  let primary = false;
  let secondary = false;
  for (const value of backgroundValues(body)) {
    // A status tint or background fallback that merely falls back to
    // bg-secondary inherits the primary context.
    const normalized = value
      .replace(
        /var\(--(?:error-bg|warning-bg|success-bg), *var\(--bg-secondary\)\)/g,
        "",
      )
      .replace(
        /var\(--bg-primary, *var\(--bg-secondary\)\)/g,
        "var(--bg-primary)",
      );
    if (normalized.includes("var(--bg-secondary")) secondary = true;
    if (normalized.includes("var(--bg-primary")) primary = true;
  }
  if (secondary) return "secondary";
  if (primary) return "primary";
  return null;
}

function themeBlock(selector: string): Record<string, string> | null {
  const rule = rules.find((candidate) => candidate.selector === selector);
  if (!rule) return null;
  const tokens: Record<string, string> = {};
  for (const match of rule.body.matchAll(/--([a-z-]+)\s*:\s*([^;]+);/g)) {
    tokens[match[1]] = match[2].trim();
  }
  return tokens;
}

const tooltipTextSelectors = [
  ".gateway-toggle-wrapper[data-tooltip]::before",
  ".kanban-card-action[data-tooltip]::after, .kanban-header .btn[data-tooltip]::after, .kanban-board-chip-add[data-tooltip]::after",
  ".schedules-action-btn[data-tooltip]::after",
  ".sidebar-footer-action[data-tooltip]::after",
];

const rawTextToken =
  /var\(--text-(?:primary|primary-muted|secondary|secondary-muted|muted)\)/g;
const bundleDeclaration =
  /--surface-text\s*:\s*var\(--text-(?:primary|secondary)\)\s*;|--surface-text-muted\s*:\s*var\(--text-(?:primary|secondary)-muted\)\s*;/g;

describe("surface text tokens across the renderer", () => {
  it("retires the old muted token", () => {
    const retired = /(?<![\w-])--text-muted(?![\w-])/;
    const offenders: string[] = [];
    for (const [file, css] of cssTexts) {
      if (retired.test(css)) offenders.push(displayPath(file));
    }
    for (const file of sourceFiles) {
      if (retired.test(readFileSync(file, "utf8"))) {
        offenders.push(displayPath(file));
      }
    }
    expect(offenders).toEqual([]);
  });

  it("only uses raw text tokens in surface bundles and tooltip exceptions", () => {
    const offenders: string[] = [];
    for (const rule of rules) {
      let body = rule.body.replace(bundleDeclaration, "");
      if (tooltipTextSelectors.includes(rule.selector)) {
        body = body.replace(/color\s*:\s*var\(--text-primary\)\s*;/g, "");
      }
      for (const match of body.matchAll(rawTextToken)) {
        offenders.push(
          `${displayPath(rule.file)} ${rule.selector}: ${match[0]}`,
        );
      }
    }
    for (const file of sourceFiles) {
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(rawTextToken)) {
        offenders.push(`${displayPath(file)}: ${match[0]}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("retires the bg-hover token", () => {
    const retired = /(?<![\w-])--bg-hover(?![\w-])/;
    const offenders: string[] = [];
    for (const [file, css] of cssTexts) {
      if (retired.test(css)) offenders.push(displayPath(file));
    }
    for (const file of sourceFiles) {
      if (retired.test(readFileSync(file, "utf8"))) {
        offenders.push(displayPath(file));
      }
    }
    expect(offenders).toEqual([]);
  });

  it("declares the matching context bundle on every primary/secondary surface", () => {
    const expected = {
      primary: {
        "--surface-bg": "var(--bg-primary)",
        "--surface-hover": "var(--primary-hover)",
        "--surface-text": "var(--text-primary)",
        "--surface-text-muted": "var(--text-primary-muted)",
      },
      secondary: {
        "--surface-bg": "var(--bg-secondary)",
        "--surface-hover": "var(--secondary-hover)",
        "--surface-text": "var(--text-secondary)",
        "--surface-text-muted": "var(--text-secondary-muted)",
      },
    } as const;
    const invalid: string[] = [];
    for (const rule of rules) {
      if (rule.selector.startsWith("[data-theme=")) continue;
      const context = paintContext(rule.body);
      const hasAnySurfaceVar =
        /--surface-(?:bg|text|text-muted|text-dim|hover)\s*:/.test(rule.body);
      if (!context && !hasAnySurfaceVar) continue;
      if (!context) {
        invalid.push(
          `${displayPath(rule.file)} ${rule.selector}: declares surface vars without a surface`,
        );
        continue;
      }
      const declarations = new Map<string, string>();
      for (const match of rule.body.matchAll(
        /--surface-(?:bg|text|text-muted|text-dim|hover)\s*:\s*([^;]+);/g,
      )) {
        declarations.set(
          match[0].split(":")[0].trim(),
          match[1].replace(/\s+/g, " ").trim(),
        );
      }
      const want = expected[context];
      for (const [name, value] of Object.entries(want)) {
        if (declarations.get(name) !== value) {
          invalid.push(
            `${displayPath(rule.file)} ${rule.selector}: ${name} = ${declarations.get(name)}`,
          );
        }
      }
      const dim = declarations.get("--surface-text-dim")?.replace(/\s+/g, "");
      if (
        dim !==
        "color-mix(insrgb,var(--surface-text)48%,var(--surface-text-muted))"
      ) {
        invalid.push(
          `${displayPath(rule.file)} ${rule.selector}: bad --surface-text-dim ${dim}`,
        );
      }
    }
    expect(invalid).toEqual([]);
  });

  it("applies the secondary text context to inherited sidebar text", () => {
    for (const selector of [".sidebar", ".sidebar-session-menu"]) {
      const rule = rules.find((candidate) => candidate.selector === selector);
      expect(rule, selector).toBeDefined();
      expect(rule?.body.replace(/\s+/g, " ")).toContain(
        "color: var(--surface-text);",
      );
    }
  });

  it("pairs accent text with secondary surfaces", () => {
    const declaresAlias = rules.some(
      (candidate) =>
        candidate.selector === ":root" &&
        candidate.body
          .replace(/\s+/g, " ")
          .includes("--secondary-accent-text: var(--primary-accent-text);"),
    );
    expect(declaresAlias).toBe(true);
    const accentRules = [
      ".schedule-inbox-unread-count",
      ".sidebar-nav-item.active",
      ".sidebar-recent-session-dot--active",
      ".sidebar-recent-session-dot--loading",
      ".sidebar-recent-session.active",
      ".sidebar-session-menu-item.active-project",
      ".sidebar-session-menu-item.active-project svg",
      ".sidebar-session-menu-check",
      ".sidebar-footer-action.active",
      ".discover-card-iconwrap",
      ".discover-card-badge",
      ];
    for (const selector of accentRules) {
      const rule = rules.find((candidate) => candidate.selector === selector);
      expect(rule, selector).toBeDefined();
      expect(rule?.body.replace(/\s+/g, " "), selector).toMatch(
        /color:\s*var\(--secondary-accent-text, var\(--primary-accent-text\)\)/,
      );
    }
  });

  it("uses primary-accent-text, never raw accent, for text and glyph colours", () => {
    const offenders: string[] = [];
    for (const rule of rules) {
      for (const match of rule.body.matchAll(/(?:^|;)\s*color:\s*([^;]+)/g)) {
        if (/var\(--accent\s*[,)]/.test(match[1])) {
          offenders.push(`${displayPath(rule.file)} ${rule.selector}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("keeps every built-in theme's text pairs at AA contrast", () => {
    const failures: string[] = [];
    for (const rule of rules) {
      if (!/^\[data-theme="[^"]+"\]$/.test(rule.selector)) continue;
      const tokens = themeBlock(rule.selector);
      if (!tokens) continue;
      const pairs: Array<[string, string, string]> = [
        ["text-primary", "bg-primary", "primary"],
        ["text-primary-muted", "bg-primary", "primary-muted"],
        ["text-secondary", "bg-secondary", "secondary"],
        ["text-secondary-muted", "bg-secondary", "secondary-muted"],
      ];
      for (const [textToken, bgToken, label] of pairs) {
        const text = parseHex(tokens[textToken] ?? "");
        const bg = parseHex(tokens[bgToken] ?? "");
        if (!text || !bg) {
          failures.push(`${rule.selector} ${label}: missing hex token`);
          continue;
        }
        const ratio = contrastRatio(text as RGBA, bg as RGBA);
        if (ratio < 4.5) {
          failures.push(`${rule.selector} ${label}: ${ratio.toFixed(2)} < 4.5`);
        }
      }
      const accentText = parseHex(tokens["primary-accent-text"] ?? "");
      const secondaryAccentText = parseHex(
        tokens["secondary-accent-text"] ?? tokens["primary-accent-text"] ?? "",
      );
      const bgPrimary = parseHex(tokens["bg-primary"] ?? "");
      const bgSecondary = parseHex(tokens["bg-secondary"] ?? "");
      if (!accentText || !secondaryAccentText || !bgPrimary || !bgSecondary) {
        failures.push(`${rule.selector}: missing accent tokens`);
        continue;
      }
      const accentRatio = contrastRatio(accentText as RGBA, bgPrimary as RGBA);
      if (accentRatio < 4.5) {
        failures.push(
          `${rule.selector} accent: ${accentRatio.toFixed(2)} < 4.5`,
        );
      }
      const secondaryAccentRatio = contrastRatio(
        secondaryAccentText as RGBA,
        bgSecondary as RGBA,
      );
      if (secondaryAccentRatio < 4.5) {
        failures.push(
          `${rule.selector} secondary-accent: ${secondaryAccentRatio.toFixed(2)} < 4.5`,
        );
      }
    }
    expect(failures).toEqual([]);
  });

  it("keeps the onboarding palette's text pairs at AA contrast", () => {
    const tokens = themeBlock(".onboard-screen");
    if (!tokens) throw new Error("onboarding palette missing");
    const pairs: Array<[string, string]> = [
      ["text-primary", "bg-primary"],
      ["text-primary-muted", "bg-primary"],
      ["text-secondary", "bg-secondary"],
      ["text-secondary-muted", "bg-secondary"],
    ];
    for (const [textToken, bgToken] of pairs) {
      const text = parseHex(tokens[textToken] ?? "");
      const bg = parseHex(tokens[bgToken] ?? "");
      if (!text || !bg) throw new Error(`missing ${textToken}/${bgToken}`);
      expect(contrastRatio(text as RGBA, bg as RGBA)).toBeGreaterThanOrEqual(
        4.5,
      );
    }
  });
});
