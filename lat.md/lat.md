This directory defines the high-level concepts, business logic, and architecture of this project using markdown. It is managed by [lat.md](https://www.npmjs.com/package/lat.md) — a tool that anchors source code to these definitions. Install the `lat` command with `npm i -g lat.md` and run `lat --help`.

> **Hermes One** is a community-maintained project. This desktop app is a wrapper around **Hermes Agent** — it is **not affiliated with, endorsed by, or supported by Nous Research**. "Hermes One" is the name of this community project; "Hermes"/"Hermes Agent" refer to the upstream agent it builds on.

- [[chat-commands]] — how typed slash commands are routed through the gateway's `slash.exec`/`command.dispatch` pipeline instead of being sent as prompt text.
- [[bot-groups]] — experimental, local-only Agent group UI over the Hermes-owned groups protocol; no second coordination runtime.
- [[chat-routing]] — the opt-in Hermes One Decision Model picks tools and skills locally and can ask a cloud provider about a shortlist.
- [[chat-input]] — the unified chat composer surface and its theme-aware animated border treatment.
- [[chat-media]] — image URL classification, signed query preservation, and download filenames.
- [[chat-performance]] — how chat rendering stays responsive through contained transcript rows, batched textarea resizing, and fixed-row slash-command virtualization.
- [[chat-experience-preferences]] — user-message Markdown plus persisted completion-sound and native multi-language spell-check preferences.
- [[settings-select-menu]] — reusable language picker with keyboard navigation and focus restoration.
- [[shared-pets]] — the official Hermes pet gateway contract shared across profiles, gallery selection, sprite rendering, and live activity.
- [[model-context]] — the per-model context-window override that drives the context gauge and the agent's auto-compaction.
- [[model-selection]] — the session-scoped in-chat model override that switches the model (and provider) for one conversation without touching the global default.
- [[reasoning-effort]] — the composer's draggable slider with Off at zero, Auto and seven levels from Minimal through Ultra. The popover stays open across changes.
- [[web-preview]] — the in-app split-screen webview and the `partition`-based gate that lets only it load remote HTTPS while staying sandboxed.
- [[code-blocks]] — collapsible long code blocks, and why expansion state is keyed on source position to survive react-markdown's streaming remounts.
- [[chat-math-rendering]] — KaTeX for `$$…$$` only, and why a lone `$` stays literal.
- [[rtl-chat]] — per-block message direction, LTR code isolation, and Persian locale registration with English fallback.
- [[localization]] — shared translation resources and Korean locale registration.
- [[loading-indicators]] — the thinking-orbs dotted-orb loaders behind every loading state, and the OrbLoader wrapper that pins dark/light from the Hermes theme registry instead of the library's auto-detection.
- [[theme-tokens]] — surface-paired text tokens (`text-primary`/`text-secondary` and their muted levels), the derived `--surface-text-dim` level, and how surface context propagates through `main.css`.
- [[window-chrome]] — the browser-style title bar where open-conversation tabs sit on top of the window drag region, clickable while empty space still drags.
- [[desktop-updates]] — GitHub release checks, startup upgrade button behavior, and the Settings auto-upgrade preference.
- [[installer-runtime]] — installation-bound managed Python discovery, upstream bootstrap delegation, legacy fallback and the reviewed installer baseline.
- [[desktop-security]] — verified Unix bootstrap execution and safe rendering of runtime provider names.
- [[agent-capabilities]] — capability-based compatibility between the independent desktop and system-installed Hermes Agent, including bounded runtime evidence and update gating.
- [[connections]] — the versioned main-process connection registry, stable active connection identity, and lossless migration from the legacy singleton configuration.
- [[subagents]] — the in-chat roster of a conversation's delegated children, fed by relayed `subagent.*` events and the `subagent.list` roster.
- [[session-title-generation]] — Unicode-safe automatic titles for untitled local sessions.
- [[sidebar-navigation]] — paged sidebar history, project groups, row actions and the Search Sessions modal opened with Cmd/Ctrl+K.
- [[context-folder]] — the per-session linked working folder, persisted in a desktop-owned state.db table so a re-opened conversation restores its folder.
- [[main-process]] — the Electron main-process entrypoint, app lifecycle modules, and centralized IPC registry.
- [[remote-dashboard-oauth]] — direct Remote dashboard browser authentication, main-process cookie isolation, and single-use WebSocket ticket handling.
- [[onboarding]] — the shared cinematic first-run chrome (OnboardHero): aurora backdrop, animated Hermes emblem with the big-centre → fly-up intro, and the Welcome / Install redesign built on it.
- [[provider-setup]] — the first-run provider picker; its top grid mirrors the agent's native `CANONICAL_PROVIDERS` while OpenAI-compatible endpoints route through the Local presets.
- [[hermes-account-login]] — desktop sign-in to a Hermes account via the RFC 8628 device grant; secure token storage, IPC, and the Providers-screen entry point.
- [[agent-sync]] — bidirectional sync of desktop profiles with the signed-in account's cloud agents (persona, memory, color, model/provider) via the backend's `/api/agents`; hash-based per-part conflict handling, no deletion propagation.
- [[kanban]] — the JIRA-style multi-agent board tab; a thin client over the `hermes kanban` CLI with canonical status columns, an archived toggle, and focus/poll refresh.
- [[analytics]] — privacy-first, opt-out usage analytics that POST anonymous events to the in-house Hermes analytics service, keyed by a per-install localStorage UUID; replaces the former PostHog integration.
- [[speech-playback]] — selected Local speech authority, bounded MiniMax synthesis and shared playback lifecycle.
- [[speech-playback-tests]] — actual speech IPC and message lifecycle regressions.
- [[wallet-token-balances]] — profile-scoped Base mainnet wallets with encrypted recovery phrases, and on-chain ERC-20 token balance reads via ethers v6.
- [[office-3d-traffic]] — the Office tab's backdrop traffic: car-following and junction-yielding simulation, per-model nose orientation, and instanced fleet rendering in a dozen draw calls.
- [[office-rendering]] — pause the retained Office Canvas while its pane or document is hidden.
- [[office-rendering-tests]] — verify Office render, retained scene and visibility-listener lifetimes.
- [[world-preview]] — explore a stylized 3D Earth and share locations for participating agents in the Hermes One World map.
- [[office-3d-interiors]] — enterable office/bank/showroom interiors: per-location conditional mounting (city unmounts while indoors), camera fly-in rig, interactable objects (ATM → wallet, desk → agent, car → spec card), and idle-agent walking trips between buildings.
- [[office-3d-walk-mode]] — GTA-style walk mode: glass roofs over the enterable buildings, the user's own third-person avatar (WASD + chase camera, shared crowd/collision), doorway-driven interior loading, and proximity Press-E interactions.
- [[office-interactions]] — space representatives: interactive bank tellers whose menu runs account status, balances, and account creation against the hermes-one backend for a chosen agent; the extensible pattern for future spaces (showroom sales, building space).
- [[office-world-actions]] — chat-commanded errands: the agent's LLM emits world-action blocks from the office chat, its avatar walks the trip route to the bank/showroom, and the rep modal auto-opens running the requested action on arrival.
- [[mcp-servers]] — add / edit / remove / enable / test MCP servers from the Capabilities → MCP tab; the shared add+edit modal and the in-place atomic `updateMcpServer` upsert (config.yaml locally, gateway REST in Remote/SSH).
- [[discover]] — community catalog browsing, remote installed markers, browse-only controls, and connection/profile lifetimes.
- [[scheduled-jobs]] — schedule state normalization across local files, remote API responses, and named SSH profiles.
- [[config-health-navigation]] — Configuration details navigation, profile isolation, and audit/fix recovery tests.

- [[ssh-session-delete]] — Native SSH session deletion, transaction integrity and UI recovery tests.
- [[dashboard-clarify]] — Interactive WebSocket clarification cards and answer delivery tests.

- [[dashboard-shutdown]] — Local dashboard ownership and profile-independent app shutdown.

- [[approval-completion]] — In-flight approval replies remain valid across early turn completion, with failure and lifecycle isolation.

- [[profile-editors]] — captured profile targets, Soul autosave isolation, read-only Remote Memory and global modal lifetimes.
- [[remote-providers]] — Remote provider credential ownership and supported dashboard operations.

- [[remote-profiles]] — Remote profile list/create, desktop selection ownership and Agents authority lifetimes.

- [[external-memory-providers]] — Optional external memory discovery and Local Graphnosis registration.
- [[external-memory-providers-tests]] — Isolated discovery and captured-registration tests.
- [[backup-import]] — Native consent, explicit captured Local profile and diagnostic preservation for backup restore.
- [[server-requests]] — Current Agent blocking-request replies, cancellation, replay and batch clarification.
- [[main-server-requests]] — Main-process request correlation, native secret collection, cancellation and safe replay restoration.
- [[compatibility-validation]] — Current and legacy Agent evidence with Local, SSH and Remote validation boundaries.
- [[native-release-acceptance]] — Disposable native installer, launch, SQLite and actual updater acceptance across shipping platforms.
- [[release-storyline]] — AI-guided desktop release checks, conditional UI coverage and a separate results sheet for each candidate.
