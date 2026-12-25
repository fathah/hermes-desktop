# Theme text tokens

Text colours are paired with the surface they sit on so light and dark foregrounds can be derived independently for `bg-primary` and `bg-secondary`.

## Surface-paired tokens

The 34 editable tokens include two independent text pairs: `text-primary` / `text-primary-muted` calibrate against `bg-primary`, while `text-secondary` / `text-secondary-muted` calibrate against `bg-secondary`.

The paired hover tokens derive independently too: `primary-hover` mixes 10% of `text-primary` into `bg-primary`, and `secondary-hover` mixes 10% of `text-secondary` into `bg-secondary`; both stay opaque. Built-in palettes set `primary-hover` to their old `--bg-hover` hex and `secondary-hover` to their old `--bg-tertiary` hex, and `.onboard-screen` follows the same mapping.

`text-primary` and `text-secondary` are the main foregrounds for their surfaces; the `-muted` tokens are derived by mixing the pair's main text toward its surface. [[src/renderer/src/theme/tokens.ts#deriveForeground]] falls back to pure black or white on mid-tone surfaces where the near-neutral cannot reach AA, and [[src/renderer/src/theme/tokens.ts#deriveMuted]] pulls the muted mix back toward the main text until it reaches 4.5:1. Built-in palettes and the onboarding palette ship hand-tuned values that meet the same contrast target. Manual values in the Theme Creator remain unrestricted (soft enforcement).

`primary-accent-text` derives from `accent` through [[src/renderer/src/theme/color.ts#ensureContrast]], which solves brightness by monotone binary search until it reaches 4.5:1 against `bg-primary` while preserving hue and keeping saturation as high as possible. When brightness reaches its limit it unlocks saturation down to the `minSaturation` floor; if neither can reach the target, it returns the candidate at that variable's endpoint. Built-in palettes ship hand-tuned values that meet the same target (Dark uses `#0888ff`, Solarized Light uses `#2076b3`); manual values in the Theme Creator remain unrestricted. [[src/renderer/src/theme/tokens.ts#derive]] independently derives `secondary-accent-text` right beneath it from `accent` against `bg-secondary`, so changing either background does not shift the accent foreground on the other surface. Both accent-text tokens are editable but hidden from the Theme Creator style dropdowns through [[src/renderer/src/theme/tokens.ts#THEME_CREATOR_HIDDEN_TOKENS]].

The status backgrounds `success-bg`, `error-bg`, and `warning-bg` are also hidden through [[src/renderer/src/theme/tokens.ts#THEME_CREATOR_HIDDEN_TOKENS]]. They remain in [[src/renderer/src/theme/tokens.ts#THEME_TOKENS]] and always derive from the resolved `success`, `error`, and `warning` colours with their light/dark alpha formulas, including when Auto-set tints those status colours with the accent.

`text-secondary` no longer carries the old dimmed role. Old dimmed text is represented by `--surface-text-dim`, a derived context colour rather than an editable token:

```
color-mix(in srgb, var(--surface-text) 48%, var(--surface-text-muted))
```

With the default 42% muted mix, the 48/52 split reproduces the old 22% dim level. `scrollbar-hover` follows `text-primary-muted`.

## Surface context

Every rule that paints `bg-primary` or `bg-secondary` declares a complete bundle: `--surface-bg`, `--surface-hover`, `--surface-text`, `--surface-text-muted`, and `--surface-text-dim`.

Primary bundles map `--surface-hover` to `var(--primary-hover)`; secondary bundles map it to `var(--secondary-hover)`. `body` starts in the primary context. Secondary surfaces switch to the secondary pair; nested primary controls inside them reset to the primary pair. Descendants with no background of their own inherit the nearest surface context, so their `color` declarations use `var(--surface-text)`, `var(--surface-text-muted)`, or `var(--surface-text-dim)`, and hover/focus rules use `var(--surface-hover)`.

Context boundaries also declare `color: var(--surface-text)` on the element that owns the surface, so inherited text and `currentColor` icons consume that context rather than the computed color inherited from `body`.

Secondary surfaces also pair the accent foreground with an independent theme token, `--secondary-accent-text`. `:root` aliases it to `--primary-accent-text` so built-in themes inherit unless overridden (Solarized Light sets `#1f71ab`); [[src/renderer/src/theme/tokens.ts#derive]] derives the custom value from `accent` against `bg-secondary` with [[src/renderer/src/theme/color.ts#ensureContrast]], independently of `--primary-accent-text`. **Planned, not implemented in this branch:** [[src/renderer/src/components/ThemeProvider.tsx#ThemeProvider]] applying every editable token inline and clearing them for built-in themes. Today ThemeProvider only sets `data-theme`; `resolvedAppearance` reads the built-in registry, and the token resolver has no production caller. Accented sidebar elements (selected nav pills, recent-session rows, footer actions, session-menu checks) and Discover card accents (icon tiles and category badges) consume `var(--secondary-accent-text, var(--primary-accent-text))`. Primary surfaces such as the Discover detail modal continue to use `--primary-accent-text` through that fallback. The pairing does not calibrate accent text against the `--accent-subtle` fill.

Text and glyph colours always use `--primary-accent-text` or `--secondary-accent-text`; raw `--accent` is reserved for fills, borders, and control accents.

`bg-tertiary`, `bg-elevated`, `bg-active`, and `code-bg` are not context boundaries in this change; they inherit the enclosing primary/secondary context. Static resting fills and tracks that once reused `--bg-hover` now use `--bg-tertiary`; standalone tertiary/active styles and translucent `color-mix(..., var(--surface-text) ..., transparent)` overlay hovers keep their own colours. Exception surfaces keep explicit tokens: user and agent bubbles, accent controls, status accents, syntax highlighting, media/3D/onboarding overlays, and the four tooltips that paint `bg-elevated`.

[[src/renderer/src/theme/surface-text.test.ts]] scans every renderer stylesheet and TS/TSX module to enforce that retired token references (`--text-muted` and `--bg-hover`) are gone, raw text-token colours only appear in surface bundle declarations or the tooltip exceptions, every painted primary/secondary surface has a complete bundle with the matching `--surface-hover` alias, paired secondary surfaces alias and consume `--secondary-accent-text`, text and glyph colours never use raw `--accent`, and all built-in and onboarding text pairs including accent text on both surfaces meet AA contrast.
