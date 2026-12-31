# Provider setup

The first-run screen where the user picks an AI provider and enters credentials before the app is usable. Rendered by [[src/renderer/src/screens/Setup/Setup.tsx]], it writes the chosen provider/base-URL via `setModelConfig` and any key via `setEnv`.

The provider list is data-driven from `PROVIDERS.setup` in [[src/renderer/src/constants.ts]]. Each entry carries an `envKey`, `configProvider`, `baseUrl`, and `needsKey`; selecting a card drives which form fields show (API key, or the Local server/base-URL flow).

## Setup profile credentials

Setup saves credentials and model configuration to the profile returned by the successful install check, keeping named profiles isolated from the default workspace.

The first-run gate is profile-aware: `checkInstall` decides whether setup is needed for the active profile, so [[src/renderer/src/App.tsx#App]] passes that profile into [[src/renderer/src/screens/Setup/Setup.tsx#Setup]]. Setup writes both `.env` and `config.yaml` to the same profile, preventing a named active profile from losing the key to the default workspace. Only the latest completed install check may update the setup profile, so an older check cannot overwrite the profile chosen by a newer startup attempt.

## OpenCode Zen and Go

Zen and Go are selectable native Agent providers in setup and model pickers, with distinct credentials and canonical endpoints.

[[src/renderer/src/constants.ts#PROVIDERS]] exposes both options and setup cards. Existing keyed provider cards and labels retain `OPENCODE_ZEN_API_KEY` / `OPENCODE_GO_API_KEY`; [[src/renderer/src/constants.ts#providerRouteForEnvKey]] preserves the native `opencode-zen` / `opencode-go` slugs. They never become generic `custom` providers.

[[src/main/provider-registry.ts#canonicalProviderBaseUrl]] supplies `https://opencode.ai/zen/v1` and `https://opencode.ai/zen/go/v1`. These match the current Agent registry and the official [Zen](https://opencode.ai/docs/zen/#endpoints) and [Go](https://opencode.ai/docs/go/#endpoints) APIs. [[src/main/installer.ts#expectedEnvKeyForModel]] resolves their separate keys for profile-scoped discovery/readiness. The Agent retains per-model API-mode selection; the desktop does not force every OpenCode model onto one protocol.

Setup leaves the model blank when the user has not selected one; there is no invented catalog/default model. Credentials and subsequent user-selected model writes stay on the selected default or named profile. Availability, billing, and service/client policy remain provider-owned; this integration performs no live credential validation.

### Profile-scoped setup and selection

Actual setup cards write their own credential and native provider to temporary default/named profiles, replace a stale provider endpoint, preserve a later explicit model choice, and leave the other profile's files untouched.

### Unrelated keys cannot authenticate OpenCode

Discovery without the selected profile's matching OpenCode key reports no-key and makes no HTTP request, even when an unrelated key or another profile's valid key exists.

## Hermes One is the first-priority provider

**Hermes One Inference** (`https://inference.hermesone.org/v1`) is Hermes One's own OpenAI-compatible gateway, listed **first** in `PROVIDERS.setup`, `PROVIDER_CARDS`, and the `SETTINGS_SECTIONS` "LLM Providers" items — so it leads the Add-provider picker.

It is not a canonical agent provider, so it routes through `custom` + `base_url` exactly like the `openai` card, with its key stored/host-derived as `HERMESONE_API_KEY` (`inference.hermesone.org` → `HERMESONE_API_KEY` in [[src/shared/url-key-map.ts]], and `hermesone` in `OPENAI_COMPAT_PROVIDERS`). It appears in `OPENAI_COMPATIBLE_BASE_URLS` so `displayProviderFromConfig` reverse-maps it back to the Hermes One card on reload, and its logo (`detectBrand` → `hermesone`, the `hermes-icon.svg` mark) shows in the grids. Users get a key from the console's Credits → API keys.

## Top grid mirrors the agent's native providers

The top provider grid shows only providers the upstream agent supports natively; generic OpenAI-compatible endpoints live in the Local presets instead.

The source of truth is `CANONICAL_PROVIDERS` in the bundled agent (`hermes-agent/hermes_cli/models.py`) — the registry of providers with first-class auth/base-URL handling (nous, openrouter, anthropic, openai-codex, openai-api, gemini, xai, xiaomi, ollama-cloud, deepseek, …). A card belongs in the top grid only if it maps to a canonical slug. `aimlapi` was removed from the grid because it has no canonical entry; it remains reachable as a **Local → Remote OpenAI-Compatible APIs** preset.

DashScope API-key traffic uses the agent's native `alibaba` provider. The agent itself aliases `qwen` (and `dashscope`, `aliyun`, `alibaba-cloud`) to `alibaba`; only `qwen-oauth` is the Qwen Portal OAuth provider. DashScope hosts resolve to `alibaba` and `DASHSCOPE_API_KEY`, and legacy configs that still say `provider: qwen` keep working: the install-gate env map covers every alias, and `displayProviderFromConfig` lands them on the DashScope card.

DashScope users choose between the mainland China and international endpoints during first-run setup ([[src/renderer/src/screens/Setup/Setup.tsx]]). Both choices keep `provider: alibaba`; only `base_url` changes. The **Setup picker** defaults to mainland China (`DEFAULT_DASHSCOPE_BASE_URL`) and always writes `base_url` explicitly, but the **canonical registry** ([[src/main/provider-registry.ts]] `PROVIDER_BASE_URLS`) stays on the international endpoint because it mirrors the agent's own default and is what `setModelConfig` fills into an empty `base_url` — a CN value there would silently repoint existing international users. The Providers tab has no endpoint field anymore (the active model is picked from configured providers), so `confirmModelPick` preserves the current `base_url` when re-picking an `alibaba` model — dropping it to empty would let the canonical fill flip a mainland user to the intl endpoint.

## OpenAI-compatible endpoints route through Local

Endpoints the agent does not natively support (Groq, DeepSeek, Together, Fireworks, Cerebras, AtlasCloud, Mistral, AIML, …) are offered as `LOCAL_PRESETS` chips under the `local` card, not as top-level cards.

Selecting a preset sets the base URL; the API-key env var is resolved by `resolveCustomEnvKey` — first an exact `LOCAL_PRESETS.envKey` match, then [[src/shared/url-key-map.ts]] by host. So a compatible provider configures correctly without a dedicated card (e.g. `api.aimlapi.com` → `AIMLAPI_API_KEY`).

## Active model is picked from configured providers

The Providers tab ([[src/renderer/src/screens/Providers/Providers.tsx]]) sets the default (active) model by choosing from what's already configured, not by free-form entry — there's no more provider chip grid, manual model/base-URL fields, or inline API-key input.

The screen is organized as two tabs: Providers and Auxiliary Tasks. There is no longer a standalone Models tab — models are managed only under each provider card (see "Models live under each provider" below), since the provider owns the base URL and key a per-model editor would otherwise duplicate. The Auxiliary Tasks tab renders [[src/renderer/src/components/AuxiliaryTasksSection.tsx]] (per-task model overrides), and a **Browse Registry** button in the model-section header opens [[src/renderer/src/components/RegistryBrowserModal.tsx]] to pick curated models into the library. A registry pick captures the model's context window/capabilities into a definition, then adds the attachment; its "already added" state is keyed by provider + endpoint + model id — matching [[src/main/models.ts#addModel]]'s dedup — so the same model id offered by two different custom endpoints can be added from each.

The **MODEL** section shows a read-only summary (logo + provider label + model). A **Change** button opens a picker modal with a **provider** picker (a custom `LogoSelect` — the brand logo renders inside the control and each option, which a native `<select>` can't do) and a native **model** dropdown. Confirming sets `modelProvider`/`modelName`/`modelBaseUrl`, which the existing debounced auto-save persists to `config.yaml` via `setModelConfig` (compat providers as `custom` + base_url). The **API key is resolved automatically** at runtime — the picker never asks for it.

That modal (`model-select-modal`) is styled **light-based** (no strokes): the container border, header/footer dividers, and control outlines are dropped in favor of filled controls (`--bg-elevated`, `--bg-hover` on hover/open) — matching the branded config modal's treatment. Crucially it sets `overflow: visible` (the base `.models-modal` clips with `overflow: hidden`), so the `LogoSelect` dropdown — which is absolutely positioned and can extend past the modal — isn't clipped; the menu itself caps at `max-height` and scrolls internally when the provider list is long. Without the override the lower providers were hidden and unreachable.

The provider list (`pickerProviders`) is sourced from the **configured providers**, NOT from which providers happen to have saved models: keyed FieldDef providers, authenticated OAuth plans, plus named custom providers whose `customProviderEnvKey(label)` is set. So a newly configured provider with no models yet still appears.

### Discovery request lifecycle

Model discovery results belong to the current provider, endpoint, credential, and profile. Changing that request clears previous models and pricing metadata before the replacement request completes.

[[src/renderer/src/hooks/useDiscoveredModels.ts#useDiscoveredModels]] invalidates pending responses when disabled or unmounted, so closing the picker cannot repopulate its idle state. It retains the debounce and can fetch again after reopening. [[src/renderer/src/hooks/useDiscoveredModels.test.ts]] verifies request changes, late responses, and restart behavior.

In Local mode, [[src/main/model-discovery.ts#discoverProviderModels|OpenRouter discovery]] queries `https://openrouter.ai/api/v1/models` with the configured key and includes every distinct nonempty model ID, including `:free` variants. The provider card's [[src/renderer/src/components/ProviderKeysSection.tsx#ProviderModelsManager|Add model ID]] also accepts an exact ID typed by the user. In Remote mode, [[src/main/remote-providers.ts#discoverModelsRemote|discovery]] uses the selected Agent's `/api/model/options` catalog for the active profile, so the models offered depend on that Agent.

### Authenticated OAuth providers are selectable

OAuth plans with usable `auth.json` credentials appear in the active-model picker even though they have no API-key environment variable.

Each picker open asks the main process for a boolean status per supported OAuth provider. Local mode uses [[src/main/config.ts#hasOAuthCredentials]] so both `providers` and `credential_pool` auth shapes and profile fallback work. Access and refresh tokens never enter renderer state. [[src/renderer/src/screens/Providers/provider-picker.ts#buildAuthenticatedOAuthPickerProviders]] merges authenticated plans with saved and discovered models, while deduplicating providers such as Nous that may also have an API key. [[tests/provider-picker.test.ts]] covers the keyless Codex-plan regression.

#### Connection-specific credential source

OAuth usability is read from the machine that owns the active model library, preventing a local token from leaking into Remote or SSH picker decisions.

Dashboard-backed Remote and SSH connections call the authenticated `/api/providers/oauth` endpoint through [[src/main/remote-provider-statuses.ts#remoteGetOAuthProviderStatuses]], scoped to the selected named profile when present, reduce its response to supported-provider booleans in the main process, and discard every token preview and metadata field. Legacy SSH reads the selected remote profile's `auth.json` through [[src/main/ssh-remote.ts#sshGetOAuthProviderStatuses]], with default-profile fallback and boolean-only output. Direct Remote legacy transport has no credential-status API and therefore fails closed instead of consulting desktop-local state. Status failures do not prevent the picker from opening; they only omit unverified OAuth entries. [[tests/remote-provider-statuses.test.ts]] covers dashboard authentication and profile scoping, boolean reduction, allowlisting, and malformed-response fail-closed behavior.

### Native keys without a setup card still route

Native-provider keys with no `PROVIDERS.setup` card carrying them (or only the OAuth variant, `envKey: ""`) must still resolve to their agent slug, or the picker silently drops them even with a key set — the Nous-missing-from-Change-modal bug.

[[src/renderer/src/constants.ts#providerRouteForEnvKey]] consults an explicit `NATIVE_ENV_KEY_ROUTES` table after the setup/preset lookups: `NOUS_API_KEY → nous`, `GLM_API_KEY → zai`, `KIMI_API_KEY → kimi-coding`, `MINIMAX_API_KEY → minimax`, `MINIMAX_CN_API_KEY → minimax-cn`, `NVIDIA_API_KEY → nvidia`, `OPENCODE_ZEN_API_KEY → opencode-zen`, `OPENCODE_GO_API_KEY → opencode-go`, `HF_TOKEN → huggingface`, and `PERPLEXITY_API_KEY → custom` + its compat base URL. Slugs and env vars mirror hermes-agent's own registry (`plugins/model-providers/*`). A test enforces the invariant that **no** LLM-section FieldDef falls through to the dead `custom` + empty-base-URL fallback (`tests/constants.test.ts`).

The **model** dropdown merges that provider's saved models with live discovery ([[src/renderer/src/hooks/useDiscoveredModels.ts#useDiscoveredModels]]) so a just-configured provider is immediately usable. On confirm, a discovered-only model is persisted via `addModel` first (so its key resolves and it reappears), and compat providers store `custom` + their `OPENAI_COMPATIBLE_BASE_URLS` base URL.

The debounced auto-save keeps a guard from the grid era that still applies: `saveModelConfig` skips persisting a `custom` selection whose `base_url` is empty (writing it would clobber config.yaml with a dead endpoint) — **unless** config.yaml already holds a custom endpoint, tracked by the `persistedCustomUrl` ref (refreshed on load and after each save). In that case the empty value IS persisted, so deliberately clearing a configured custom endpoint doesn't leave the UI (empty) and config.yaml (old URL) disagreeing after navigation/relaunch.

## LLM-provider keys are configured-only, via modals

The `SETTINGS_SECTIONS` "LLM Providers" section no longer renders a static key card for every known provider (an overwhelming wall of empty inputs). It shows only providers with a key set, plus an **Add provider** action.

[[src/renderer/src/components/ProviderKeysSection.tsx#ProviderKeysSection]] renders the configured cards + an Add tile; Add opens a searchable picker modal (logo per provider) → a per-provider config modal (key input with show/hide, **Remove provider**). It's a presentation layer over the same `env` state + `handleChange`/`handleBlur`/`handleRemove` handlers in [[src/renderer/src/screens/Providers/Providers.tsx]], so persistence is unchanged (`setEnv`); removing clears the env var.

Card and picker titles show the **plain provider name** ("Hermes One"), not the FieldDef's "… API Key" label — the section is a list of providers, and suffix-stripping the label isn't locale-safe. [[src/renderer/src/constants.ts#providerNameForEnvKey]] derives the display brand from the env key (via `providerRouteForEnvKey` + `displayBrandFromConfig`) and returns its `PROVIDERS.labels` entry, falling back to the FieldDef label for brandless keys; the picker search matches both the name and the full label. A test asserts every LLM-section key resolves to a name (`tests/constants.test.ts`).

### Branded config modal

The per-provider config modal (a keyed brand like Hermes One, not the custom flow) leads with the **provider logo tile + name + a verification pill** in the header, replacing the old key-icon-prefixed title.

The pill's text/tone comes from the same live discovery the models list uses, lifted out of the body: `ProviderModelsManager` takes `showStatus={false}` and reports `{tone,text}` + the saved-model count up via `onStatusChange`/`onModelCountChange`, so there's one discovery hook and no duplicate status line.

The **API key** shows as a masked preview (`maskKeyPreview` — leading scheme segment + last 4, dots between) with **Show** / **Replace** actions and a "used by N models" meta line, rather than a raw always-editable input. `replacingKey` state governs edit vs. preview: a keyed provider opens in preview (Replace swaps to the input), a fresh one opens straight in the input. Closing the modal (Done, ✕, or overlay click) flushes the key through `onBlur` first. The **Models** list drops the separate add row for a **+ Add model ID** pill that swaps to an inline autocomplete input (Enter/blur commits, Escape cancels), and each model chip's id is itself the click target for the definition editor. Only the first `MODELS_COLLAPSED` (10) chips render; the rest collapse behind a **+N more** toggle (`showAllModels`) so a large catalog doesn't flood the modal.

Visually the modal is **stroke-free**: the logo tile, status pill, API-key field, model chips, and the add/more pills are all differentiated by fill/elevation (`--bg-elevated`/`--bg-hover`), not borders — only the header/footer keep a hairline divider for structure. Chip and control fonts are small (11–13px).

The cards and picker are **ordered by display priority**, not the FieldDef declaration order (which groups providers by when they were added, surfacing niche endpoints like AIML API near the top). [[src/renderer/src/constants.ts#providerKeyRank]] ranks each env key: `PROVIDER_KEY_ORDER` front-loads the well-known providers (Hermes One first), unlisted keys keep their FieldDef order in the middle, and `PROVIDER_KEY_DEMOTED` (AIML API) sinks to the end. `ProviderKeysSection` sorts `keyItems` with a **stable** sort on the rank, so both the configured cards and the Add-provider picker share the ordering. A test pins Hermes One first and AIML last.

The section is rendered **standalone, above the credential pool** rather than in the `SETTINGS_SECTIONS.map` position — it's the primary surface for configuring providers and the models the top active-model selector picks from, so it sits before the advanced multi-key pool. The map skips the `constants.sectionLlmProviders` entry (an inline title check returning null); other `SETTINGS_SECTIONS` (non-LLM) still render inline in place, after the pool.

### Named custom providers

The picker offers a **Custom provider** tile (last) for any OpenAI-compatible endpoint not covered by a built-in card. You can add **multiple**, each with a distinct name, base URL, and its own key.

A custom provider's **identity** (name + base URL) is a first-class record in the desktop's per-profile store [[src/main/providers-store.ts]] (`providers.json`, plaintext — it holds no secrets, only name + base URL). Its **key** still lives in the profile `.env` and its **models** in `models.json`; the store is _additive_ so a provider renders as a card the moment it is saved, independent of whether any model has been added. This fixed the prior gap where a keyed-but-modelless provider was invisible.

The config modal collects **Name**, **Base URL**, and an API key. On save (modal close) the identity is upserted via `upsertCustomProvider` ([[src/main/providers-store.ts#upsertCustomProvider]]), deduped by the derived env-key anchor so a re-save updates in place. The key is stored under the provider's dedicated env var, [[src/shared/url-key-map.ts#customProviderEnvKey]]`(name)` → `CUSTOM_PROVIDER_<SANITISED_NAME>_KEY` — so two custom providers never share a key. Models are added through the same [[src/renderer/src/components/ProviderKeysSection.tsx#ProviderModelsManager]] with an explicit `{ provider: "custom", baseUrl }` route plus `providerLabel = name`; that label is persisted on each [[src/main/models.ts#SavedModel]] (`providerLabel`) via [[src/main/models.ts#addModel]] (whose dedup now includes base URL, so the same model id can exist under two endpoints).

Configured custom-provider cards are the **union** of three sources, deduped by env-key anchor (in [[src/renderer/src/components/ProviderKeysSection.tsx#ProviderKeysSection]]): (1) the authoritative `providers.json` records via `listCustomProviders`; (2) back-compat — `provider: "custom"` models in `models.json` whose host resolves to `CUSTOM_API_KEY` (known compat hosts like groq/hermesone are excluded — they own dedicated key cards), grouped by `providerLabel`; (3) **orphan recovery** — any `CUSTOM_PROVIDER_*_KEY` env var with a value but no record/model, surfaced with an empty base URL so the user can complete or remove it. The active-model picker in [[src/renderer/src/screens/Providers/Providers.tsx]] unions (1) with the models-derived labels too, so a keyed custom provider is selectable before a model is saved; it prefers the authoritative `providers.json` base URL over a saved model's URL, so editing an existing provider's endpoint reroutes newly picked models instead of pinning them to the stale URL (a saved model's URL is used only for legacy/orphan records whose stored base URL is blank). **Remove provider** deletes its models, drops its `providers.json` record (`removeCustomProvider`), and clears its `CUSTOM_PROVIDER_*` key. [[src/main/hermes.ts]] resolves each matching model’s `customProviderEnvKey(providerLabel || name)` from profile environment values or enumerated vault secrets. Endpoint comparison normalizes scheme/host case, default ports, and trailing slashes while preserving path and query case.

#### Model library failure preserves configured providers

Configured provider identities remain visible when the supplemental model library cannot be read; successful legacy reads still recover providers when the identity store is unavailable.

[[src/renderer/src/components/ProviderKeysSection.tsx#ProviderKeysSection]] keeps independent last-successful snapshots for provider identities and legacy models within the current profile. Failed reads retain only that source; successful empty reads clear it. Request sequencing rejects older refresh results, and profile changes or unmount invalidate pending work and discard the previous profile’s snapshots. A later change event retries discovery. [[src/renderer/src/components/ProviderKeysSection.test.tsx]] verifies failure and recovery through rendered cards.

#### Endpoint identity in model management

Provider model lists and removal preserve case-sensitive URL paths and query values, preventing a provider from claiming another endpoint's unlabeled legacy models.

[[src/renderer/src/components/ProviderKeysSection.tsx#ProviderModelsManager]] and provider removal use [[src/shared/model-endpoint.ts#normalizeModelEndpointUrl]] for fallback endpoint matching. Host case, default ports, and trailing slashes remain equivalent; explicit provider labels retain precedence. [[src/renderer/src/components/ProviderEndpointIdentity.test.tsx]] verifies rendered model membership and deletion calls across these boundaries.

#### Credential readiness

Config health and pre-send checks recognize per-label custom-provider keys only for matching endpoint identities and the selected profile, preventing false missing-key warnings without crossing host or path boundaries.

The model store resolves file paths at read/write time so the config-to-models import does not access the installer’s home path before its module has initialized.

#### Runtime credential parity

CLI launch uses the same normalized endpoint match, skips saved labels without credentials, and accepts keys from the selected profile’s environment or enumerated secret provider.

### Adding a curated partner provider

Sponsor/partner providers (and Hermes One itself) are OpenAI-compatible custom endpoints under the hood but are presented **first-class** — curated in-app, exactly like `hermesone`, with their own host-derived key and branding.

To add one, mirror the Hermes One entries: a card in `PROVIDERS.setup` + `PROVIDER_CARDS` + a base URL in `OPENAI_COMPATIBLE_BASE_URLS` ([[src/renderer/src/constants.ts]]), a `URL_KEY_MAP` entry giving it a dedicated `<PARTNER>_API_KEY` in [[src/shared/url-key-map.ts]], and a `detectBrand` rule + logo in [[src/renderer/src/components/common/BrandLogo.tsx]].

## Agent config sync for named providers

Named OpenAI-compatible providers sync both ways between the desktop and the agent's config.yaml — a CLI-added provider appears in the desktop UI, and a desktop-added one is visible to `hermes model` / `--provider <slug>`.

The agent reads two user-config shapes (`hermes-agent/hermes_cli/providers.py`): the `providers:` dict (`{slug: {name, base_url, key_env, transport}}`, resolved by `resolve_user_provider`) and the legacy `custom_providers:` list. [[src/main/agent-config-providers.ts]] is the bridge: it parses and text-edits those blocks with offset/line splicing (like `config.ts`), so user comments and unrelated keys survive round-trips.

The agent's config scaffold writes an inline empty dict (`providers: {}`), which the line-based block parser can't index — the upsert rewrites that line into block form instead of appending (a second `providers:` key would make the YAML ambiguous; this miss silently disabled the Hermes One mirror on real configs). Any other unparseable flow-dict form is left untouched rather than risking a duplicate key.

Sync is read-repair plus write-mirroring, all in the main process — the renderer needed no changes:

- **Import (terminal → desktop)**: every [[src/main/providers-store.ts#listCustomProviders]] read first runs the import — each config.yaml `providers:` entry is upserted into `providers.json` (skipping hosts that own a dedicated brand card), and a terminal `key_env`'s value is aliased additively to the derived `CUSTOM_PROVIDER_<NAME>_KEY` so the desktop key field and the runtime's label-derived lookup resolve unchanged. Similarly [[src/main/models.ts#syncAgentConfigModels]] merges `custom_providers:` model entries into `models.json` on every [[src/main/models.ts#listModels]] call (not just first seed), deduped by provider + model id + base URL, tagging rows with `providerLabel` so cards group correctly.
- **Mirror (desktop → terminal)**: [[src/main/providers-store.ts#upsertCustomProvider]] upserts a matching `providers:` entry (`name`/`base_url`/`key_env: CUSTOM_PROVIDER_<NAME>_KEY`) via [[src/main/agent-config-providers.ts#upsertAgentUserProvider]] — matching an existing entry by `key_env` then slug, and patching field values in place so a terminal user's extra fields (e.g. `transport:`) survive. [[src/main/providers-store.ts#removeCustomProvider]] removes the entry from **both** config.yaml shapes so the next read can't re-import a deleted provider.

Config.yaml is effectively the shared source of truth: desktop edits land there, and imports copy it back into the desktop stores. All writes are best-effort (an unwritable config.yaml never breaks the desktop store) and idempotent (unchanged content is never rewritten).

### Parses the agent's providers dict

`listAgentUserProviders` reads `providers:` entries with the same `base_url`/`api`/`url` alias precedence and `key_env` handling as the agent's `resolve_user_provider`, scoped by indentation so nested maps can't shadow the identity fields.

### Desktop saves mirror into config.yaml

`upsertAgentUserProvider` appends a `providers:` block (creating config.yaml or the block when missing) and round-trips through the parser; unrelated top-level keys are untouched.

### Store upserts propagate to the agent config

A desktop `upsertCustomProvider` leaves a terminal-visible `providers:` entry carrying the provider's derived `CUSTOM_PROVIDER_<NAME>_KEY` as `key_env`.

### Terminal-added providers import on read

A config.yaml `providers:` entry surfaces as a desktop provider card/record on the next list read, with its custom `key_env` value aliased additively into the derived env var; entries pointing at dedicated-brand hosts (e.g. Groq) are skipped.

### Model library merges custom_providers on every read

`custom_providers:` entries added from the terminal **after** the library was first seeded appear via `listModels`, exactly once (idempotent dedup), with their API key persisted under the derived env var.

### Desktop deletion cleans the agent config

Removing a provider in the desktop also deletes its `providers:` entry, so it stays deleted instead of re-importing on the next read.

### Legacy custom_providers removal

`removeAgentCustomProviderEntry` drops a `custom_providers:` list item by display name while leaving sibling items and following top-level blocks intact.

### First-party brands mirror as user providers

A keyed Hermes One is mirrored into config.yaml as `providers: hermesone:` ([[src/main/agent-config-providers.ts#mirrorFirstPartyAgentProviders]], run on every model-library / provider-list read) — without creating a custom card, since the brand owns a dedicated key card.

This exists because desktop models on `inference.hermesone.org` are saved as bare `custom` + base URL, and the agent resolves `/model … --provider custom` against the **session's current** base URL — a session sitting on another provider (e.g. Nous) would send the Hermes One model to the wrong endpoint (the hermesone-swift → Nous-proxy 404). The named entry gives the switch a slug that always carries the right URL and `HERMESONE_API_KEY`; the dashboard transport's [[src/renderer/src/screens/Chat/hooks/useDashboardChatTransport.ts#resolveDashboardProviderForModel]] correspondingly matches **any** gateway provider row by base URL (named user providers included, not just `custom:*` rows) before ever falling back to bare `custom`.

After a named provider switch, the agent may report the live provider as `custom` or `custom:<slug>`. [[src/renderer/src/screens/Chat/hooks/useDashboardChatTransport.ts#dashboardModelMatches]] accepts that alias only when the model ID matches exactly and the requested named provider's row is marked `is_current`; a row that merely lists the model cannot validate the switch. [[tests/dashboard-chat-transport.test.ts]] covers both current-row acceptance and rejection when another provider owns the live selection.

## Models live under each provider (OpenCode-style)

A provider's config modal manages the models it serves — the **only** place models are added/edited, since there is no standalone Models screen. The provider→models hierarchy lives in one place instead of a separate flat list.

### Transport-consistent attachment identity

Local, Dashboard, and legacy SSH model-library writes identify an attachment by provider + model id + normalized base URL.

URL schemes and hosts are case-insensitive and trailing path slashes are ignored, while case-sensitive path, query, credential, and fragment components remain distinct. This lets two custom endpoints expose the same model id without collapsing separate routes.

[[src/renderer/src/components/ProviderKeysSection.tsx#ProviderModelsManager]] renders below the key field in the config modal: a key-status line, the model pills, and an add-input. It reads/writes the same `models.json` library the chat picker reads (`listModels`/`addModel`/`removeModel`, and re-syncs on `onModelLibraryChanged`), so added models immediately appear in the chat model picker. Models show as chips with a remove button and a **pencil** that opens a small editor for the model's shared definition (display name + context window — see [[model-context]]); because the definition is keyed by model id, editing it under one provider reflects under every provider serving that id. The add-input autocompletes off live discovery and strips whitespace as typed/pasted (model IDs never contain spaces, so `"hello there"` can't be saved).

The single [[src/renderer/src/hooks/useDiscoveredModels.ts#useDiscoveredModels]] call does double duty: it feeds the add-input's `<datalist>` **and** drives the "Connected · key verified" status line — a `status: "ok"` means the endpoint accepted the key and returned a model list, so the "verified" claim is truthful. `unsupported`/`unknown-host` degrade to a plain "Connected" (key set, list not exposed), `error` to "Couldn't verify key", and an empty key to "Add a key to connect".

The env key is the only anchor the modal has, so persistence routing is derived from it by [[src/renderer/src/constants.ts#providerRouteForEnvKey]]: it scans `PROVIDERS.setup` (returning `{provider: configProvider ?? id, baseUrl}`) then `LOCAL_PRESETS` (always `custom` + `baseUrl`), falling back to a bare `custom` route. Native providers keep their agent slug (the gateway hardcodes the base URL); OpenAI-compatible providers save as `provider: "custom"` + explicit `baseUrl` — the same routing the Providers tab's active-model picker applies, so entries stay consistent regardless of where they were added.

DashScope is a native provider rather than a compatible/custom endpoint, but it follows the same inline editing pattern: the endpoint selector writes either `dashscope.aliyuncs.com` or `dashscope-intl.aliyuncs.com` to `base_url`, and the key field writes `DASHSCOPE_API_KEY`.

Ids the agent can't resolve by id are listed in `OPENAI_COMPATIBLE_BASE_URLS` ([[src/renderer/src/constants.ts]]) — openai, perplexity, and every `LOCAL_PRESETS` chip (local servers + remote endpoints like groq, deepseek, atlascloud, mistral, …). This map MUST contain every preset id, or selecting that chip mis-routes; a test in `tests/constants.test.ts` enforces it. Selecting one autofills its base URL and shows the base-URL field; on save it is persisted as `provider: custom` + `base_url`, which the gateway accepts and uses to host-derive the API key (`runtime_provider._host_derived_api_key`, e.g. `api.groq.com` → `GROQ_API_KEY`). `displayProviderFromConfig` reverse-maps a stored `custom` + known base URL back to the brand id so the dropdown re-selects it on load. Native providers (the gateway hardcodes their base URL) clear the field instead.

#### Explicit endpoint ports

An explicit non-default port, including zero, remains part of endpoint identity in desktop and injected Dashboard comparisons. Only the default HTTP and HTTPS ports are omitted.

[[tests/hermes-agent-compat.test.ts]] executes the injected Python normalizer against [[src/shared/model-endpoint.ts#normalizeModelEndpointUrl]] to verify that a port is never discarded merely because its numeric value is falsey.

## Switching providers rewrites the transport (`api_mode`)

Activating a model must rewrite or clear `model.api_mode`, or a stale protocol from the previous model routes the new endpoint over the wrong transport — dropping connections when switching OpenAI- and Anthropic-compatible custom endpoints.

The gateway's runtime-provider resolver honors a persisted `model.api_mode` (`anthropic_messages` vs `chat_completions`, …) for `custom`/compatible providers, and only auto-detects from the base URL (`/anthropic` suffix, `api.openai.com`, …) when the key is absent. So a leftover `anthropic_messages` would keep an OpenAI-compatible endpoint pointed at `/v1/messages` (404 / lost connection).

[[src/main/config.ts#setModelConfig]] takes an optional `apiMode` argument, handled exactly like `context_length`: a non-empty string sets `model.api_mode`, `null`/empty removes it (so auto-detection resumes), `undefined` leaves it untouched. The `set-model-config` IPC handler ([[src/main/ipc/register.ts]]) resolves it from the activated model's `apiMode` library field ([[src/main/models.ts#SavedModel]]) — `null` when the entry has none — alongside the `contextLength` mirror, on both the pure-local and remote-fallback local writes. Custom-provider library entries carry `apiMode` because `loadCustomProviders` reads `api_mode` from each `custom_providers:` block.

The library lookup runs through [[src/main/ipc/register.ts#resolveLibraryModelEntry]], which disambiguates by base URL when several entries share the same provider+model — e.g. two `custom` endpoints exposing the same model id over different transports. A bare provider+model match would return the first entry and persist its `api_mode` for the other endpoint, routing it over the wrong protocol; matching the base URL too keeps each endpoint's transport correct. Single-entry activations are unaffected.

## Provider icons

Each card's logo is resolved by [[src/renderer/src/components/common/BrandLogo.tsx]] from the provider id, falling back to a generic robot for unknown ids.

`detectBrand` matches the provider/model string to a `BrandKey`, and `matchTheme` flattens every logo to a single white/black tint so colored and `currentColor` SVGs render uniformly in the grid's logo tiles.

The Local/Remote preset chips are also branded: each renders the same `BrandLogo` (by preset id) to the left of its name in a row. `llama.cpp` is mapped off the Meta logo to the generic API mark (the `/llama/` substring would otherwise tag it, and Ollama, as Meta); any preset without a bundled logo falls back to the generic mark.

## OAuth discovery profile scope

OAuth catalogue subprocesses use the requested profile home. Their model lists and free-model annotations are cached per provider and normalized profile home, so another profile cannot reuse them.

[[src/main/model-discovery.ts#discoverProviderModels]] uses [[src/main/utils.ts#profileHome]] for both subprocess configuration and cache identity. Default and omitted profiles share the root home. [[tests/oauth-model-discovery.test.ts]] verifies the subprocess boundary with platform-native path separators and checks switching back to a previously cached profile.

## MiniMax text model choices

New MiniMax text choices prefer Flash on direct APIs, retain runtime-supported OAuth models, and preserve saved selections and media models.

[[src/main/minimax-models.ts]] supplies `MiniMax-M3.1-Flash` first followed by `MiniMax-M4` and `MiniMax-M3` for direct global and China API suggestions. [[src/main/model-discovery.ts#discoverProviderModels]] returns these with `unsupported` status because a curated list does not verify credentials. [[src/main/registry.ts#fetchModelRegistry]] refreshes the same choices after the pinned registry snapshot passes integrity verification. All three models have a 1,000,000-token context window; these catalog values are not per-request generation budgets.

OAuth remains constrained by Hermes Agent's provider metadata. Its current catalog explicitly lists M3; the fallback therefore offers only `MiniMax-M3`. A successful runtime list containing Flash offers it before M3, without inventing Flash entitlement for global or China OAuth accounts. Known legacy text models and the Flash preview alias are omitted from MiniMax's own choices. Other IDs reported by MiniMax remain available.

HTTP discovery retains the IDs returned by each endpoint. The registry refresh visits only MiniMax's own provider rows; gateway rows keep their verified order, IDs, and metadata. Loopback discovery tests exercise the original HTTP path, and the registry regression verifies gateway records with repeated names retain their distinct metadata.

Saved model-library entries, manually entered IDs, profile selections, session overrides, and conversation history are never migrated or filtered. Speech, image, video, and music model choices are unaffected. HTTP transport tests capture the actual Hermes Agent request with dummy credentials and verify selected current, legacy, and custom IDs survive serialization; they do not claim to validate the separately installed Agent's provider SDK or account entitlement.

Sources checked for this refresh: [MiniMax model overview](https://platform.minimax.io/docs/guides/models-intro.md), [Anthropic-compatible API](https://platform.minimax.io/docs/api-reference/text-anthropic-api.md), and [Hermes Agent's OAuth catalog at dfe7874](https://github.com/NousResearch/hermes-agent/blob/dfe787496a0ace8f3163c3bf86261c5bdf432253/hermes_cli/models_catalog_static.py).

## Novita provider preset

Novita is available as a remote OpenAI-compatible preset, with a dedicated API-key field and the same endpoint used by Hermes Agent.

The desktop stores the model as `custom` at `https://api.novita.ai/openai/v1`. Setup, the configured-provider picker, installer readiness, and runtime key lookup use `NOVITA_API_KEY`; provider branding identifies the endpoint as NovitaAI. The shared URL mapping is covered alongside the other supported commercial endpoints.

## Cheaper Inference provider preset

Cheaper Inference is available as a remote OpenAI-compatible preset, with a dedicated API-key field. Each model costs 15–60% less than the list price of its lab.

The desktop stores the model as `custom` at `https://api.cheaperinference.com/v1`. Setup, the provider picker, installer readiness and key lookup use `CHEAPERINFERENCE_API_KEY`. Hermes Agent derives the same name from the endpoint host. The shared URL mapping is covered alongside the other supported commercial endpoints.

### Credential host boundary

Cheaper Inference key lookup matches the parsed HTTP(S) hostname exactly. Credentials, ports and paths do not identify the provider, so valid credential-bearing URLs retain their key and unrelated hosts cannot select it through userinfo.

Strict hostname entries precede legacy URL-substring mappings, so credentials or paths naming another vendor cannot shadow the Cheaper Inference host.

[[src/shared/url-key-map.ts#matchesProviderUrl]] applies this boundary to shared lookup, runtime environment hydration and installer readiness. Tests cover valid credentials and default ports, DNS trailing dots, lookalikes and userinfo spoofs.

### Vault credentials reach CLI

Cheaper Inference CLI fallback accepts the selected profile's enumerated vault key without writing it to plaintext. Profile-file and process values retain precedence over the vault.

[[src/main/hermes.ts#sendMessageViaCli]] reuses the single secret-provider enumeration for the host-derived key, then supplies both `CHEAPERINFERENCE_API_KEY` and the legacy `OPENAI_API_KEY` to the child. Spawn regressions cover URL credentials, default ports and credential precedence.

## Opper provider preset

Opper is available as a remote OpenAI-compatible preset, with a dedicated API-key field. It is an EU-hosted gateway that serves models from many providers behind one key.

The desktop stores the model as `custom` at `https://api.opper.ai/v3/compat`. Setup, the provider picker, installer readiness and key lookup use `OPPER_API_KEY`, which matches the name Hermes Agent derives from the endpoint host. Model ids are pool names such as `claude-sonnet-4-6`; a `provider/model` id such as `anthropic/claude-sonnet-4-6` pins one route.

### Credential host boundary

Opper key lookup matches the parsed HTTP(S) hostname exactly. Credentials, ports and paths do not identify the provider, so unrelated hosts cannot select its saved key through userinfo or lookalike names.

Strict hostname entries precede legacy URL-substring mappings, so credentials or paths naming another vendor cannot shadow the Opper host.

[[src/shared/url-key-map.ts#matchesProviderUrl]] applies this boundary to shared lookup, runtime environment hydration and installer readiness. Tests cover valid credentials and default ports, DNS trailing dots, lookalikes and userinfo spoofs.

### Vault credentials reach CLI

Opper CLI fallback accepts the selected profile's enumerated vault key without writing it to plaintext. Profile-file and process values retain precedence over the vault.

[[src/main/hermes.ts#sendMessageViaCli]] reuses the single secret-provider enumeration for the host-derived key, then supplies both `OPPER_API_KEY` and the legacy `OPENAI_API_KEY` to the child. Spawn regressions cover URL credentials, default ports and credential precedence.

## Auxiliary credential ownership

Auxiliary credentials belong to the selected provider and endpoint. Switching either clears stale task-level secrets and pointers; model-only changes preserve them.

[[src/main/auxiliary-config.ts#setAuxiliaryTask]] clears `api_key`, `key_env`, `api_key_env`, legacy `api`, and `api_mode` when routing identity changes or returns to `auto`. A named provider contributes its raw declared `key_env` through [[src/main/agent-config-providers.ts#listAgentUserProviders]] only when the selected endpoint matches that provider or uses its default. Secret values are never expanded into YAML. Native providers resolve their own credentials after old overrides are removed.

[[src/main/auxiliary-config.ts#resetAuxiliaryToAuto]] clears the same overrides for every task. The text editor changes only direct task fields, preserving nested `extra_body`, other tasks, comments, and line endings; unsupported flow mappings fail before writing. Quoted credential keys and multiline values are removed completely, including content after blank lines.

### Provider and endpoint changes

Switching providers or changing an endpoint removes the prior credential aliases and transport override, and a named provider uses only its own declared key variable.

### Model-only changes

Changing the model under the same effective provider and endpoint preserves task-specific credentials and transport settings. Named-provider aliases and omitted versus explicit default URLs resolve to the same route.

### Reset persistence

Resetting to the main model persists `auto` routing without stale task-level credentials, while leaving unrelated settings intact after reload.

### YAML field boundaries

Routing updates and credential removal address direct task children only, preserving nested options, comments, empty task maps, and CRLF line endings.

## Requesty provider preset

Requesty is available as a remote OpenAI-compatible preset, with a dedicated API-key field. It is an LLM gateway that serves many vendors behind one key.

The desktop stores the model as `custom` at `https://router.requesty.ai/v1` because Hermes Agent has no native `requesty` provider id. Setup, the configured-provider picker, installer readiness, and runtime key lookup use `REQUESTY_API_KEY`, which matches the key the agent host-derives from `router.requesty.ai`. Model ids use the `vendor/model` form, for example `openai/gpt-4o-mini`. Regional endpoints such as `https://router.eu.requesty.ai/v1` map to the same key.

### Credential host boundary

Requesty key lookup matches the parsed HTTP(S) hostname, including regional subdomains. URL credentials, ports and paths never identify the provider, so unrelated hosts cannot select its saved key by embedding the provider name in userinfo.

Strict hostname entries precede legacy URL-substring mappings, so credentials or paths naming another vendor cannot shadow the Requesty host.

[[src/shared/url-key-map.ts#matchesProviderUrl]] applies this boundary to shared lookup, runtime environment hydration and installer readiness. Tests retain valid credential-bearing URLs and default ports while rejecting lookalikes and userinfo spoofs.

### Vault credentials reach CLI

Requesty CLI fallback accepts the selected profile's enumerated vault key without writing it to plaintext. Profile-file and process values retain precedence over the vault.

[[src/main/hermes.ts#sendMessageViaCli]] reuses the single secret-provider enumeration for the host-derived key, then supplies both `REQUESTY_API_KEY` and the legacy `OPENAI_API_KEY` to the child. Spawn regressions cover primary and regional endpoints plus credential precedence.

## API Route provider preset

API Route is an optional paid OpenAI-compatible gateway preset, with a dedicated API-key field and authenticated model discovery.

Select **Local / OpenAI-Compatible** during setup, then **API Route** under remote APIs. Get a key from https://www.api-route.com/api-keys, paste it, fetch models and select a chat model available to your account. The preset uses https://global.api-route.com/v1 and stores models as `custom` with that base URL. Model IDs are preserved. Pricing and setup are at https://www.api-route.com/pricing and https://www.api-route.com/docs/quickstart.

The key is stored as `API_ROUTE_API_KEY`, matching Hermes Agent's hostname-derived variable (the hyphen in `api-route` becomes an underscore). The existing CLI path forwards the selected endpoint's resolved key to this variable and the legacy `OPENAI_API_KEY` slot; no native agent provider id is required.

### Credential host boundary

API Route key lookup uses the parsed HTTP(S) hostname and accepts only global.api-route.com. URL credentials, paths, lookalike hosts and unrelated subdomains cannot identify the provider.

[[src/shared/url-key-map.ts#matchesProviderUrl]] applies this boundary to shared key lookup and runtime hydration. Tests preserve valid ports, credentials and trailing DNS dots while rejecting userinfo spoofs and misleading paths.

### Installer readiness

API Route configurations stored as custom or auto resolve to their dedicated key at the configured endpoint, so a saved key is recognized on restart.

[[src/main/installer.ts#expectedEnvKeyForModel]] uses the same strict hostname boundary. Tests cover the supported endpoint and reject misleading paths and lookalike hosts.

### Setup persistence

The API Route preset keeps its endpoint, credential field, discovery URL and display identity consistent after a model is saved as custom.

Registry tests verify the preset against both endpoint registries, the compatible runtime provider set, the dedicated settings field and reverse branding.

### Vault credentials reach CLI

API Route CLI fallback forwards the selected profile's resolved key from its vault, profile or process environment using the existing compatible-provider path.

[[src/main/hermes.ts#sendMessageViaCli]] supplies API_ROUTE_API_KEY and the legacy OPENAI_API_KEY slot. Tests verify credential precedence, URL credentials and paths, and a single vault enumeration.

### Rendered setup save and reload

The real Setup form saves API Route credentials and the chosen custom model to its selected profile, then real config readers reopen the files without changing another profile.

An isolated fixture selects the preset and enters a model ID and fake key. Actual config writers persist `custom`, the unchanged model ID, the endpoint and `API_ROUTE_API_KEY`; fresh readers recover them and reverse branding remains API Route.

## Quoted configuration values

Configuration reads decode YAML quoted scalars, preserving escaped quotes, backslashes, newlines and intentional quoted whitespace. Invalid quoted values remain unavailable instead of returning truncated text.

[[src/main/yaml-path.ts#getYamlPath]] uses the existing YAML parser for quoted leaf values while retaining indentation-aware traversal. [[tests/config-value-paths.test.ts]] verifies real writer-to-reader round trips, and [[tests/yaml-path.test.ts]] covers single quotes, comments and malformed input.

## Direct nested setting insertion

Adding a direct nested setting expands an existing empty mapping, follows its sibling indentation and inserts a missing line break. Unsupported scalar or flow-map parents are rejected without changing the file.

[[src/main/config.ts#appendDirectNestedYamlValue]] preserves parent comments and sibling values instead of appending duplicate parent keys. [[tests/config-value-paths.test.ts]] parses real saved files and verifies empty maps with adjacent comments, CRLF, missing final newlines, nondefault indentation after unindented comments and refusal paths.

### Nested insertion ownership validation

Before inserting a missing direct setting, YAML parsing verifies the parent is a mapping and the child does not already belong to it. Lists fail without writes; quoted grandchildren and scalar text do not block unrelated direct settings.

The existing text splice preserves comments and layout. Regression tests parse the saved document and cover unindented sequences, quoted direct children, grandchildren, block scalars and multiline quoted strings.

### Nested settings preserve document boundaries

The config reader and writer recognize a leading UTF-8 byte order mark. Adding a missing parent keeps the start marker outside the inserted mapping and the closing marker and its trailing comments after it.

The regression opens the saved file with both the YAML parser and the desktop configuration reader and verifies that UTF-8 markers, comments and CRLF remain intact. An existing parent found by the parser is never appended again when its key spelling cannot be edited in place.

## MartLLM provider preset

MartLLM is an optional paid OpenAI-compatible gateway preset, with a dedicated API-key field and model discovery. One key reaches text, image, video and speech models.

Select **Local / OpenAI-Compatible** during setup, then **MartLLM** under remote APIs. Get a key from https://martllm.com/signup, paste it and enter a chat model ID such as `deepseek/deepseek-v4-flash`. To fetch the catalog, finish setup and open the model picker under Providers. The preset uses https://api.martllm.com/v1 and stores models as `custom` with that base URL. Model IDs use the `vendor/model` form and are preserved. Prices per model are at https://martllm.com/models and setup is at https://martllm.com/docs/quickstart.

The key is stored as `MARTLLM_API_KEY`, matching Hermes Agent's hostname-derived variable for `api.martllm.com`. The existing CLI path forwards the selected endpoint's resolved key to this variable and the legacy `OPENAI_API_KEY` slot; no native agent provider id is required.

### Credential host boundary

MartLLM key lookup uses the parsed HTTP(S) hostname and accepts only api.martllm.com. URL credentials, paths, lookalike hosts and the bare martllm.com site cannot identify the provider.

[[src/shared/url-key-map.ts#matchesProviderUrl]] applies this boundary to shared key lookup and runtime hydration. Tests preserve valid ports, credentials and trailing DNS dots while rejecting userinfo spoofs and misleading paths.

### Installer readiness

MartLLM configurations stored as custom or auto resolve to their dedicated key at the configured endpoint, so a saved key is recognized on restart.

[[src/main/installer.ts#expectedEnvKeyForModel]] uses the same strict hostname boundary. Tests cover the supported endpoint and reject misleading paths and lookalike hosts.

### Setup persistence

The MartLLM preset keeps its endpoint, credential field, discovery URL and display identity consistent after a model is saved as custom.

Registry tests verify the preset against both endpoint registries, the compatible runtime provider set, the dedicated settings field and reverse branding.

### Vault credentials reach CLI

MartLLM CLI fallback forwards the selected profile's resolved key from its vault, profile or process environment using the existing compatible-provider path.

[[src/main/hermes.ts#sendMessageViaCli]] supplies MARTLLM_API_KEY and the legacy OPENAI_API_KEY slot. Tests verify credential precedence, URL credentials and paths, and a single vault enumeration.

### Rendered setup save and reload

The real Setup form saves MartLLM credentials and the chosen custom model to its selected profile, then real config readers reopen the files without changing another profile.

An isolated fixture selects the preset and enters a model ID and fake key. Actual config writers persist `custom`, the unchanged model ID, the endpoint and `MARTLLM_API_KEY`; fresh readers recover them and reverse branding remains MartLLM.

## Standard Compute provider preset

Standard Compute is an optional paid OpenAI-compatible gateway preset, with a dedicated API-key field and authenticated model discovery.

Select **Local / OpenAI-Compatible** during setup, then **Standard Compute** under remote APIs. Get a key from https://standardcompute.com/dashboard/api-keys, paste it and enter a chat model ID available to your account. To fetch the model catalog, finish setup and open the model picker under Providers. The preset uses https://api.stdcmpt.com/v1 and stores models as `custom` with that base URL. Model IDs are preserved. Setup is documented at https://docs.standardcompute.com.

The key is stored as `STDCMPT_API_KEY`, matching Hermes Agent's hostname-derived variable for `api.stdcmpt.com`. The existing CLI path forwards the selected endpoint's resolved key to this variable and the legacy `OPENAI_API_KEY` slot; no native agent provider id is required.

### Credential host boundary

Standard Compute key lookup uses the parsed HTTP(S) hostname and accepts only api.stdcmpt.com. URL credentials, paths, lookalike hosts and unrelated subdomains cannot identify the provider.

[[src/shared/url-key-map.ts#matchesProviderUrl]] applies this boundary to shared key lookup and runtime hydration. Tests preserve valid ports, credentials and trailing DNS dots while rejecting userinfo spoofs and misleading paths.

### Installer readiness

Standard Compute configurations stored as custom or auto resolve to their dedicated key at the configured endpoint, so a saved key is recognized on restart.

[[src/main/installer.ts#expectedEnvKeyForModel]] uses the same strict hostname boundary. Tests cover the supported endpoint and reject misleading paths and lookalike hosts.

### Setup persistence

The Standard Compute preset keeps its endpoint, credential field, discovery URL and display identity consistent after a model is saved as custom.

Registry tests verify the preset against both endpoint registries, the compatible runtime provider set, the dedicated settings field and reverse branding.

### Vault credentials reach CLI

Standard Compute CLI fallback forwards the selected profile's resolved key from its vault, profile or process environment using the existing compatible-provider path.

[[src/main/hermes.ts#sendMessageViaCli]] supplies STDCMPT_API_KEY and the legacy OPENAI_API_KEY slot. Tests verify credential precedence, URL credentials and paths, and a single vault enumeration.

### Rendered setup save and reload

The real Setup form saves Standard Compute credentials and the chosen custom model to its selected profile, then real config readers reopen the files without changing another profile.

An isolated fixture selects the preset and enters a model ID and fake key. Actual config writers persist `custom`, the unchanged model ID, the endpoint and `STDCMPT_API_KEY`; fresh readers recover them and reverse branding remains Standard Compute.

## Runcrate provider preset

Runcrate is an optional OpenAI-compatible preset for a GPU cloud that serves open models, with a dedicated API-key field and authenticated model discovery.

Select **Local / OpenAI-Compatible** during setup, then **Runcrate** under remote APIs. Get a key from https://www.runcrate.ai/dashboard/api-keys, paste it and enter a chat model ID such as `deepseek-ai/DeepSeek-V4.1-Flash`. To fetch the catalog, finish setup and open the model picker under Providers. The preset uses https://api.runcrate.ai/v1 and stores models as `custom` with that base URL. Model IDs are preserved. Runcrate lists eligible models and usage limits at https://www.runcrate.ai/inference/free.

The key is stored as `RUNCRATE_API_KEY`, matching Hermes Agent's hostname-derived variable (the host label `runcrate` upper-cased). The existing CLI path forwards the selected endpoint's resolved key to this variable and the legacy `OPENAI_API_KEY` slot; no native agent provider id is required.

### Credential host boundary

Runcrate key lookup uses the parsed HTTP(S) hostname and accepts only api.runcrate.ai. URL credentials, paths, lookalike hosts and unrelated subdomains cannot identify the provider.

[[src/shared/url-key-map.ts#matchesProviderUrl]] applies this boundary to shared key lookup and runtime hydration. Tests preserve valid ports, credentials and trailing DNS dots while rejecting userinfo spoofs and misleading paths.

### Installer readiness

Runcrate configurations stored as custom or auto resolve to their dedicated key at the configured endpoint, so a saved key is recognized on restart.

[[src/main/installer.ts#expectedEnvKeyForModel]] uses the same strict hostname boundary. Tests cover the supported endpoint and reject misleading paths and lookalike hosts.

### Setup persistence

The Runcrate preset keeps its endpoint, credential field, discovery URL and display identity consistent after a model is saved as custom.

Registry tests verify the preset against both endpoint registries, the compatible runtime provider set, the dedicated settings field and reverse branding.

### Vault credentials reach CLI

Runcrate CLI fallback forwards the selected profile's resolved key from its vault, profile or process environment using the existing compatible-provider path.

[[src/main/hermes.ts#sendMessageViaCli]] supplies RUNCRATE_API_KEY and the legacy OPENAI_API_KEY slot. Tests verify credential precedence, URL credentials and paths, and a single vault enumeration.

### Rendered setup save and reload

The real Setup form saves Runcrate credentials and the chosen custom model to its selected profile, then real config readers reopen the files without changing another profile.

An isolated fixture selects the preset and enters a model ID and fake key. Actual config writers persist `custom`, the unchanged model ID, the endpoint and `RUNCRATE_API_KEY`; fresh readers recover them and reverse branding remains Runcrate.

## AI Stupid Level provider preset

AI Stupid Level is an optional OpenAI-compatible router preset, with a dedicated API-key field and authenticated model discovery. Routing modes pick a model per request from measured benchmark results.

Select **Local / OpenAI-Compatible** during setup, then **AI Stupid Level** under remote APIs. Create a router key at https://aistupidlevel.info/router/keys and add your own provider keys to that account. Paste the router key and enter a routing mode such as `auto-tooling` or a known model ID. To fetch the catalog, finish setup and open the model picker under Providers. The preset uses https://aistupidlevel.info/v1 and stores models as `custom` with that base URL. Model IDs are preserved. Routing modes are described at https://aistupidlevel.info/router/docs#strategies. The router accepts text input only.

The key is stored as `AISTUPIDLEVEL_API_KEY`, matching Hermes Agent's hostname-derived variable for `aistupidlevel.info`. The existing CLI path forwards the selected endpoint's resolved key to this variable and the legacy `OPENAI_API_KEY` slot; no native agent provider id is required.

### Credential host boundary

AI Stupid Level key lookup uses the parsed HTTP(S) hostname and accepts only aistupidlevel.info. URL credentials, paths, lookalike hosts and subdomains cannot identify the provider.

[[src/shared/url-key-map.ts#matchesProviderUrl]] applies this boundary to shared key lookup and runtime hydration. Tests preserve valid ports, credentials and trailing DNS dots while rejecting userinfo spoofs and misleading paths.

### Installer readiness

AI Stupid Level configurations stored as custom or auto resolve to their dedicated key at the configured endpoint, so a saved key is recognized on restart.

[[src/main/installer.ts#expectedEnvKeyForModel]] uses the same strict hostname boundary. Tests cover the supported endpoint and reject misleading paths and lookalike hosts.

### Setup persistence

The AI Stupid Level preset keeps its endpoint, credential field, discovery URL and display identity consistent after a model is saved as custom.

Registry tests verify the preset against both endpoint registries, the compatible runtime provider set, the dedicated settings field and reverse branding.

### Vault credentials reach CLI

AI Stupid Level CLI fallback forwards the selected profile's resolved key from its vault, profile or process environment using the existing compatible-provider path.

[[src/main/hermes.ts#sendMessageViaCli]] supplies AISTUPIDLEVEL_API_KEY and the legacy OPENAI_API_KEY slot. Tests verify credential precedence, URL credentials and paths, and a single vault enumeration.

### Rendered setup save and reload

The real Setup form saves AI Stupid Level credentials and the chosen custom model to its selected profile, then real config readers reopen the files without changing another profile.

An isolated fixture selects the preset and enters `auto-tooling` and a fake key. Actual config writers persist `custom`, the unchanged model ID, the endpoint and `AISTUPIDLEVEL_API_KEY`; fresh readers recover them and reverse branding remains AI Stupid Level.

## AI API (aiapi.network) provider preset

AI API (aiapi.network) is an optional paid OpenAI-compatible gateway preset, with a dedicated API-key field and authenticated model discovery.

Select **Local / OpenAI-Compatible** during setup, then **AI API (aiapi.network)** under remote APIs. Create a key as described at https://docs.aiapi.network/quickstart, paste it and enter a chat model ID such as `deepseek-v4.1-flash`. To fetch the catalog, finish setup and open the model picker under Providers. The preset uses https://api.aiapi.network/v1 and stores models as `custom` with that base URL. Model IDs are preserved. The catalog also lists image, video and audio models. Setup is described at https://aiapi.network/apps/hermes-desktop.

The key is stored as `AIAPI_API_KEY`, matching Hermes Agent's hostname-derived variable for `api.aiapi.network`. The existing CLI path forwards the selected endpoint's resolved key to this variable and the legacy `OPENAI_API_KEY` slot; no native agent provider id is required.

### Credential host boundary

AI API key lookup uses the parsed HTTP(S) hostname and accepts only api.aiapi.network. URL credentials, paths, lookalike hosts and the bare aiapi.network site cannot identify the provider.

[[src/shared/url-key-map.ts#matchesProviderUrl]] applies this boundary to shared key lookup and runtime hydration. Tests preserve valid ports, credentials and trailing DNS dots while rejecting userinfo spoofs and misleading paths.

### Installer readiness

AI API configurations stored as custom or auto resolve to their dedicated key at the configured endpoint, so a saved key is recognized on restart.

[[src/main/installer.ts#expectedEnvKeyForModel]] uses the same strict hostname boundary. Tests cover the supported endpoint and reject misleading paths and lookalike hosts.

### Setup persistence

The AI API preset keeps its endpoint, credential field, discovery URL and display identity consistent after a model is saved as custom.

Registry tests verify the preset against both endpoint registries, the compatible runtime provider set, the dedicated settings field and reverse branding.

### Vault credentials reach CLI

AI API CLI fallback forwards the selected profile's resolved key from its vault, profile or process environment using the existing compatible-provider path.

[[src/main/hermes.ts#sendMessageViaCli]] supplies AIAPI_API_KEY and the legacy OPENAI_API_KEY slot. Tests verify credential precedence, URL credentials and paths, and a single vault enumeration.

### Other keys stay out of CLI

Without its own key, AI API never receives `CUSTOM_API_KEY` or `OPENAI_API_KEY`, because those can belong to another service.

The readiness check in [[src/main/config.ts#customEndpointKeyResolvable]] follows the same rule, so Send reports the missing `AIAPI_API_KEY`.

### Health check asks for its own key

When `AIAPI_API_KEY` is empty, the config health check does not offer to copy another saved key into it. It reports the missing key instead.

[[src/main/config-health.ts#checkRuntimeEnvKeyMismatch]] skips this host. Tests cover three other saved keys, and that other providers keep the repair.

### Rendered setup save and reload

The real Setup form saves AI API credentials and the chosen custom model to its selected profile, then real config readers reopen the files without changing another profile.

An isolated fixture selects the preset and enters a model ID and fake key. Actual config writers persist `custom`, the unchanged model ID, the endpoint and `AIAPI_API_KEY`; fresh readers recover them and reverse branding remains AI API.

## OAuth plan cards

Subscription cards and the default model picker share the same boolean credential status. A confirmed plan shows Signed in with a secondary Reconnect action. Signing in leaves the selected model unchanged.

[[src/renderer/src/components/OAuthLoginModal.tsx#OAuthLoginModal]] requests a fresh status read on successful CLI completion. [[src/renderer/src/screens/Providers/Providers.tsx#ProvidersScreen]] takes the result from the active profile and connection. The indicator reflects stored credentials and does not make a live subscription or billing check.

### Plan refresh and target changes

Reopening Providers or the model picker refreshes the cards. Only the latest response for the current target can update the grid, including after a profile change or a connection edit.

### Plan status recovery

A rejected status read offers Retry. Cancelled or denied login attempts do not mark a subscription signed in or erase a previously confirmed sign-in.

### SSH plan credentials

SSH cards show status from the host. Sign-in instructions point to that host because [[src/main/hermes-auth.ts#runHermesAuthLogin]] starts the CLI on the desktop.

## Configuration write comment boundaries

Replacing a configuration value removes the entire old scalar, including hashes inside plain URL fragments or quoted strings. Only a whitespace-separated comment outside the scalar is preserved.

[[src/main/config.ts#inlineYamlValueLength]] handles escaped double quotes and doubled YAML single quotes for both nested and top-level updates. [[tests/config-value-paths.test.ts]] validates the resulting document with the YAML parser and checks sibling/comment preservation.
