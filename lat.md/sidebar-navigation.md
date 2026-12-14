# Sidebar recent sessions

The sidebar starts with New Chat, keeps app destinations pinned, then gives conversations and projects their own scroll area.

[[src/renderer/src/screens/Layout/Layout.tsx#Layout]] renders a New Chat action before Discover, Office, Kanban, and Schedules from `PINNED_NAV_ITEMS`, then renders [[src/renderer/src/screens/Layout/SidebarRecentSessions.tsx]] inside a flexible `.sidebar-chat-section`. New Chat is active when the visible Chat view has no session id yet. The standalone `sessions` view is still absent from the `View` union; the full list opens from the Cmd/Ctrl+K menu action.

Layout passes the selected connection ID and profile into both session surfaces. Cache reads, sync, pagination, search, rename, and deletion therefore remain on that machine/profile instead of consulting a later global selection; see [[connections#Session locations]].

## Collapse toggle brand mark

The sidebar header's collapse control doubles as the brand mark: collapsed it shows a circular dot that swaps to the expand icon on hover; expanded it is just the collapse icon, parked top-right for a clean, logo-free header.

[[src/renderer/src/screens/Layout/Layout.tsx#Layout]] renders `.sidebar-collapse-toggle`. Collapsed, it holds a fixed-size `.sidebar-collapse-swap` box stacking a `.sidebar-collapse-mark` circle (filled with `--text-primary`, so white on dark themes and dark on light) over the `PanelLeftOpen` icon; only opacity toggles on hover/focus, so the button never reflows. Expanded, the `.sidebar-brand` row holds only the `PanelLeftClose` collapse toggle (`justify-content: flex-end`); the wordmark was removed so the top reads clean below the traffic lights.

On macOS, the full toggle sits below the [[window-chrome|window drag strip]] in both sidebar states. The centre and upper edge accept pointer clicks while the unused title bar still drags the window.

## Infinite sidebar list

The inline list lazily loads cached sessions in pages as the user scrolls, so the sidebar can expose the full chat history without a fixed inline cap.

[[src/renderer/src/screens/Layout/SidebarRecentSessions.tsx]] fetches `RECENT_SESSIONS_PAGE_SIZE + 1` rows from the `sessions.json` cache to detect whether another page exists. [[src/renderer/src/screens/Layout/Layout.tsx#Layout]] passes the chat scroll container ref down, and the sidebar loads the next page when that container nears the bottom. The initial sync still refreshes `state.db`, then paints the first page.

Session titles in the inline list are constrained to the sidebar width and truncate with ellipses, while the chat section only scrolls vertically. This keeps long generated titles from creating a horizontal scrollbar.

The native sidebar scrollbar is hidden to avoid layout shifts. [[src/renderer/src/screens/Layout/Layout.tsx#Layout]] measures the chat scroll container and renders an absolutely positioned overlay thumb only while the user is scrolling, so showing or hiding the scrollbar never changes row width.

## Native archive visibility

Local lists follow the Agent's native archive flag. Archiving hides a conversation without deleting its messages or linked project folder; restoring it makes it visible on the next sync.

[[src/main/db.ts#sessionVisibilityPredicate]] detects whether the selected profile's database has an `archived` column. [[src/main/sessions.ts#listSessions]] filters `archived = 0` before pagination, while legacy databases without that column remain readable.

## Conversations, not child sessions

The list shows conversations. A delegated child's session belongs to the turn that spawned it, and internal sources are not chats at all, so neither is a sidebar row.

[[src/main/db.ts#conversationListPredicate]] and [[src/main/session-conversation.ts#conversationPredicate]] combine native archive and hidden visibility, durable `_delegate_from` exclusion, branch/reset child classification and the internal `kanban`, `tool`, `oneshot` sources. Local listing and cache sync apply the same rule before pagination. Legacy SSH listing uses the shared SQL clauses through [[src/main/session-conversation.ts#SSH_SESSION_LIST_SCRIPT]]. Missing optional columns remain readable; malformed `model_config` is treated as lacking markers.

Filtering changes list membership only; delegated history stays in the database for explicit session access. It does not depend on a separate in-chat roster feature.

### Native hidden visibility

Local lists and cache sync respect the Agent's `hidden` flag, including hosted-room sessions and hidden branches. Real SQLite tests preserve visible chats, legacy schemas, profile isolation, pagination and hidden history through visibility changes.

### SSH native hidden visibility

The actual SSH Python listing applies `hidden = 0` before pagination when the column exists. Real SQLite fixtures retain ordinary and branch conversations, legacy databases without the column and hidden messages without affecting another profile.

### Durable native provenance

Native `_delegate_from` markers keep delegated sessions hidden even after parent links disappear. Marker precedence and invalid legacy JSON are verified with real SQLite.

### Branch and reset conversations

User-visible branch/reset children remain listable through `_branched_from`, `_reset_from` or the Agent's pre-marker parent lifecycle evidence; a parent link alone is not delegation evidence.

### Local deletion and cache reconciliation

Actual single/batch deletion preserves unselected child history and branch/reset rows, while list and cache reconciliation never promote previously hidden children into conversations.

[[src/main/db.ts#preserveHiddenSessionChildren]] records the classification of hidden legacy children in a desktop-owned exclusion table before detaching them. This avoids rewriting Agent `model_config` or schema versions. Child deletion removes its exclusion through a foreign key; selected-profile isolation and messages are preserved.

### SSH deletion and listing

The production Python deletion and listing scripts share the native SQL rules. Disposable named-profile SQLite fixtures verify hidden-child retention, visible branches and unrelated-profile isolation.

### Visibility rollback

A failed parent deletion rolls back child detachment and the exclusion overlay in the same SQLite transaction, so a retry observes the original history and visibility.

[[src/main/session-cache.ts#syncSessionCache]] reconciles the complete visible metadata set rather than using `started_at` as a change cursor: archive and restore do not change creation time. Cached titles are reused, and message bodies are read only to generate missing titles for newly visible rows. Successful sync replaces the cached membership, including an empty set. Read failures retain only a provenance-verified cache; missing, replaced or unstamped sources require a successful sync — see [[sidebar-navigation#Session cache provenance]]. [[src/main/session-cache.ts#listCachedSessions]] remains DB-free, so a verified cached paint can be stale until sync finishes. Message history and search are unchanged.

[[src/renderer/src/screens/Sessions/Sessions.tsx]] accepts an empty quiet-refresh result for the explicitly selected local connection, allowing the last archived row to disappear. Network-backed lists retain their transient-empty guard. Failed connection checks retain visible rows, and request identity prevents a delayed empty result from clearing a newer profile's list.

[[tests/session-archive.test.ts]] executes real SQLite queries for cold and warm caches, archive/restore without timestamp changes, pagination, equal IDs across profiles, legacy schema upgrades, read failure and recovery, and retained history/project folders. [[src/renderer/src/screens/Sessions/Sessions.test.tsx]] covers the last local row disappearing and returning, failed refresh recovery, and stale responses after profile switches.

## Session cache provenance

The `sessions.json` cache records which `state.db` it was built from, so the DB-free initial paint can reject rows belonging to a database that is gone or has been replaced.

The cache is a denormalised mirror of a profile's visible sessions, but a cached row carries nothing identifying its origin. When `state.db` is deleted or swapped — a reinstall, a profile reset, a restored backup, a `HERMES_HOME` pointed somewhere new — the rows describe sessions that can no longer be opened, and [[src/main/session-cache.ts#listCachedSessions]] has no way to tell them from live ones. With no database there is also no sync able to rebuild the visible set, so they survive every restart and reappear in the sidebar on launch.

Successful sync supplies [[src/main/session-cache.ts#writeCache]] with a `source`: the profile, its `state.db` path, and that file's device, inode and nanosecond birth time. Size and mtime are deliberately excluded because normal SQLite writes change them. [[src/main/db.ts#stateDbFileIdentity]] also prevents [[src/main/db.ts#getDbConnection]] from reusing an open handle after its file is replaced. Sync captures the source before reading and verifies it afterward; a replacement during the query cannot stamp old rows as the new database.

The stamped session set uses [[src/main/db.ts#conversationListPredicate]], so file-generation checks and native hidden/delegated visibility apply together. Replacement and offline-cache tests run alongside actual local and SSH conversation/deletion fixtures.

[[src/main/session-cache.ts#readCache]] verifies that stamp with a single `stat` and no database open, so validation holds for every consumer: the fast path, [[src/main/session-cache.ts#syncSessionCache]]'s success path, and both of its fallbacks, which return the existing cache when the database cannot be read. Guarding one path alone — or guarding in the renderer — leaves the others free to paint the same rejected rows. The stamp is resolved per profile, matching `cacheFilePath`, so one profile's cache is never validated against another's database.

An unavailable database retains cached history only when its existing source stamp still matches the selected physical file generation. Missing or mismatched stamps never paint and never bypass a failed sync. An unstamped upgrade file is preserved on disk until successful database reads rebuild and stamp the authoritative session set; title text and ID shapes do not establish provenance.

Provenance is a property of where a row came from, not of what it looks like. Session ids are `desk-<ms>-<uuid>` for authenticated desktop chats and `api-<hash>` for the gateway's fingerprint fallback, so judging a cached row by the shape of its id or the text of its title hides real history. [[tests/session-cache-sync.test.ts]] covers both invalidation cases, per-profile scoping, an unreadable-database startup, and the prefixed id formats.

### Unverified legacy outage

An unstamped cache cannot restore stale rows when the existing SQLite file is unreadable. Both cached paint and synchronization return empty without rewriting the legacy file.

### First successful upgrade

A successful real SQLite sync replaces unverified legacy rows with current history, including legitimate prefixed identifiers and Ping-pong titles, and records the source for later cached reads.

### Proven offline generation

A stamped cache remains available during database-open failure when its selected profile, path and physical file generation are unchanged; no session title or identifier heuristic is used.

### Open connection replacement

A database swapped at the same path invalidates the cache and cached SQLite handle, so the next sync reads the replacement rather than republishing the old connection's rows.

[[tests/db.test.ts]] preserves the existing path, read-only mode and close checks with file-generation fixtures; the SQLite replacement regression above verifies the behavior against an actual database.

### Mid-sync replacement

Replacing state.db during an actual row query discards that query result, leaves the old stamp untouched, and allows the next successful sync to rebuild from the new file generation.

### Profile generation isolation

Identical session identifiers and cache copies cannot transfer provenance between profiles; each selected profile validates its own database path and generation.

## Project grouping

Workspace-linked conversations are grouped under project rows so repository chats stay together without hiding ordinary chats.

[[src/main/session-cache.ts#syncSessionCache]] attaches each row's context folder in one batched [[src/main/session-context-folder-store.ts#getSessionContextFolders]] read and persists `contextFolder` into the `sessions.json` cache. [[src/main/session-cache.ts#listCachedSessions]] stays a DB-free cache read — it returns the persisted `contextFolder` without re-querying the store. The sidebar groups rows with a `contextFolder` under a Projects section by folder basename, while rows without one remain under Chats.

When [[src/renderer/src/screens/Chat/Chat.tsx#Chat]] saves a session context folder, it emits a renderer event that [[src/renderer/src/screens/Layout/SidebarRecentSessions.tsx]] uses to force-refresh the cache. This keeps project grouping visible immediately after a workspace is linked.

Projects and Chats are top-level collapsible sections, and each project folder can also be expanded or collapsed. [[src/renderer/src/screens/Layout/SidebarRecentSessions.tsx]] persists those disclosure states in `localStorage`; the sidebar CSS keeps section and folder rows on the same left rail, keeps disclosure arrows right-aligned, animates each disclosure with grid-row transitions, and removes hidden rows from keyboard tab order.

## Row context menu

Each sidebar session row exposes a ChatGPT-style options menu — Pin, Rename, Copy session ID, Move to project, and Delete — opened from a hover-revealed `…` button or by right-clicking the row.

[[src/renderer/src/screens/Layout/SidebarRecentSessions.tsx]] renders each row as a `div role="button"` (so the trailing `.sidebar-recent-session-options` button is valid nested markup) and tracks the open row in `menuTarget`. [[src/renderer/src/screens/Layout/SidebarSessionMenu.tsx#SidebarSessionMenu]] renders the menu in a `document.body` portal at clamped viewport coordinates so it escapes the sidebar's clipped scroll container, and closes on outside click, Escape, a scroll of the sidebar list's own `scrollContainer`, or window blur. The scroll listener is scoped to that one container (not a global capture listener) so the chat's streaming auto-scroll — which fires window-level scroll events on every chunk — no longer dismisses the menu mid-stream. "Move to project" swaps the menu to a second in-place page listing every distinct context folder (`projectChoices`) plus **New folder…** ([[src/preload/index.ts]] `selectFolder`) and **Remove from project**, rather than a hover flyout.

Transitions are `motion/react`-driven (the same library as [[src/renderer/src/components/modal/AppModal.tsx#AppModal]]): the whole menu fades/scales/blurs from its top-left anchor on open, and an internal `open` flag plays the exit before the parent unmounts it (`AnimatePresence onExitComplete` → `onClose`). Switching between the main and project pages cross-slides them (direction-aware) inside a `.sidebar-session-menu-body` wrapper whose `layout` prop animates the height difference; the wrapper clips the sliding pages. Viewport clamping measures the offset box, not `getBoundingClientRect`, so an in-flight scale/height animation doesn't skew positioning.

The menu is styled light-based and stroke-free (`.sidebar-session-menu`): no 1px border — depth comes from the shared frosted material (`--bg-secondary` at 97% + `backdrop-filter` blur), a top inset highlight, and layered ambient shadow. Dividers are a soft `--text-primary` 7% hairline rather than a hard `--border-bright` line. In the "Move to project" page each row carries a `Folder` icon and the current location gets an `.active-project` accent-subtle fill (not an outline).

Each action calls an existing desktop API with an optimistic local update and rollback on failure: Copy session ID writes the target's stable id through the preload clipboard bridge; Rename → `updateSessionTitle` (inline `.sidebar-recent-session-rename` input); Move → [[src/main/session-context-folder-store.ts#setSessionContextFolder]] then a `hermes-session-context-folder-changed` event so other surfaces re-group; Delete → a confirmation dialog (portal overlay) then [[src/main/sessions.ts#deleteSessionRows|deleteSession]]. Deleting the open chat calls `onSessionDeleted`, which [[src/renderer/src/screens/Layout/Layout.tsx#Layout]] uses to drop to a fresh New Chat.

Pointer focus suppresses Chromium's host-accent ring, but keyboard focus remains visible app-wide through a subtle inset edge and luminance lift that follow each control's own shape. Increased-contrast mode strengthens the inset edge, while forced-colour mode restores the OS Highlight outline because shadows may be unavailable. Sidebar rows and menu items additionally use the same quiet background fill as hover. [[tests/focus-outline.test.ts]] protects these input-mode and accessibility distinctions, while [[src/renderer/src/screens/Layout/SidebarSessionMenu.test.tsx]] verifies that the copy action receives the selected row's stable id.

Pinned rows are a desktop-only affordance: their ids live in `localStorage` (`hermes.sidebar.pinnedSessions`), and pinned sessions are pulled out of the normal grouping into a collapsible **Pinned** section at the top of the list.

### Rename persistence

Session renames must survive `syncSessionCache`, so the durable `state.db` write happens before the JSON cache is updated.

Title policy lives in [[src/shared/session-title.ts]] (`normalizeSessionTitle`, `MAX_SESSION_TITLE_LENGTH`) so the renderer optimistic path and [[src/main/session-cache.ts#updateSessionTitle]] cannot diverge. Main writes the selected profile’s `state.db` first, recording `title_source = user` when supported, then mirrors into `sessions.json`. Database errors throw; a failed cache mirror remains recoverable from the committed title on the next full sync. Both the sidebar and Sessions modal call [[src/renderer/src/screens/Sessions/confirmSessionRename.ts#confirmSessionRename]] for optimistic update, toast/rollback, and keep-editor-on-failure. Each editor allows one save at a time; late responses from a previous connection or profile cannot roll back the current list. Normalization strips Agent-disallowed controls and counts Unicode characters for the 100-character limit.

#### User title provenance

Modern Agent schemas record explicit renames as user-authored so late automatic title generation cannot overwrite them; older schemas remain writable without migrations.

#### Cache mirror recovery

If mirroring a committed rename to JSON fails, the next full metadata sync restores the durable database title even for sessions older than the incremental sync window.

#### Overlapping rename protection

The editor prevents overlapping saves and restores editing after failures. Results from a previous connection or profile cannot roll back a different session list.

## Full-list modal

The Cmd/Ctrl+K menu action opens an 80%×80% modal that reuses the existing Sessions screen rather than a separate route.

The modal in [[src/renderer/src/screens/Layout/Layout.tsx#Layout]] renders [[src/renderer/src/screens/Sessions/Sessions.tsx]] inside a `.sessions-modal` over the shared `.models-modal-overlay` backdrop. Resuming a session or starting a new chat from the modal closes it; Esc and a backdrop click also close it. Because the Sessions screen owns its own fetching gated on `visible`, it loads only while the modal is open.

The full list defaults to **Chats**, with **Automations** and **All** as type choices, plus a multi-select source menu. [[src/renderer/src/screens/Sessions/Sessions.tsx#sessionCategoryForSource]] classifies automation-like sources from metadata, and [[src/renderer/src/screens/Sessions/Sessions.tsx#matchesSessionFilters]] applies type and selected-source filters to both cached rows and full-text results. Both selections persist locally, source badges remain visible, and [[src/renderer/src/screens/Sessions/Sessions.filters.test.ts]] locks the metadata-only mapping.

## Profile switch and active chat

The footer profile control keeps the selected shell profile aligned with the visible chat run, while preserving older conversations under their original profiles.

[[src/renderer/src/screens/Layout/ProfileSwitcher.tsx#ProfileSwitcher]] is two affordances, not a popover: the chip (avatar + name) opens the **current** profile's edit modal via `openProfile` ([[src/renderer/src/components/profile/ProfileModalContext.ts]]), and a dedicated switch button opens a **command-palette-style picker** — picking a profile calls `setActiveProfile` and `onSwitch`, and a "Manage profiles" row jumps to the Agents screen. Collapsed, the lone avatar opens the picker.

The picker is a fixed size (fixed width and height, capped to the viewport), so filtering the list never resizes the panel — the list scrolls or leaves empty space instead. It is styled light-based and stroke-free like the row context menu: the frosted material, a top inset highlight, and layered shadow carry the edge (no outer border), and the search field / list / manage row are separated by soft `--text-primary` 7% hairlines rather than hard `--border` strokes. It has a search field on top that fuzzy-filters by user-facing name, stable id, and model; below it, profiles split into a running group and a **Stopped** group (each row shows a monospace model, a gateway dot — green when running — and a check on the active profile). The active profile floats to the top of its group. It is keyboard-first: **Cmd/Ctrl+P toggles it open from anywhere** (P is unbound in the app menu, so the renderer keydown reliably fires; `preventDefault` suppresses the browser print dialog), the search field auto-focuses, ↑/↓ move a highlight across the flattened running+stopped order, and Enter selects. The `mod` symbol (`⌘` on macOS via `window.electron.process.platform`, else `Ctrl`) is shown both in the search-field hint and the switch button's tooltip.

That switch persists the selected profile through main-process profile switching, then [[src/renderer/src/screens/Layout/Layout.tsx#Layout]] applies [[src/renderer/src/screens/Layout/chatRuns.ts#selectProfileRunTransition]] before rendering Chat. A blank run is re-homed or reused only when it belongs to the current connection; otherwise the shell creates a fresh run for the exact connection and selected profile. This prevents the footer, Settings, recent sessions, and chat transport from disagreeing about which agent or machine is active.

Opening a sidebar session after switching profiles consumes that blank selected-profile run instead of appending beside it. [[src/renderer/src/screens/Layout/chatRuns.ts#openSessionRunTransition]] replaces the active scratch run only when connection and profile both match the resumed session, so equal Agent session IDs on different machines cannot collapse into one tab.

The profile chip preserves the old app-brand label for an unrenamed default profile: when `listProfiles` returns the fallback `name === id === "default"`, the chip shows `common.appName`; once a custom name is stored, it shows that user-facing name.

The same per-profile appearance also drives the agent avatar inside the transcript. [[src/renderer/src/screens/Layout/Layout.tsx#Layout]] passes `getAppearance(run.profile, run.connectionId)` to each [[src/renderer/src/screens/Chat/Chat.tsx]] as `agentAppearance`, which forwards `{ name, color, avatar }` through [[src/renderer/src/screens/Chat/MessageList.tsx]] to every [[src/renderer/src/screens/Chat/MessageRow.tsx#HermesAvatar]] (and the reasoning/tool-activity rows in [[src/renderer/src/screens/Chat/HistoryRow.tsx]]). `HermesAvatar` shows the animated thinking-orb ([[loading-indicators]]) only while a turn is generating (`active`); once generation stops it swaps straight to the agent's [[src/renderer/src/components/common/ProfileAvatar.tsx]] so idle turns are identified by who produced them. The live typing indicator has no resolved agent yet, so it falls back to the orb.

### Empty chat profile identity

The empty chat uses the same run-owned profile appearance as transcript rows, so the selected agent is visible before its first reply.

[[src/renderer/src/screens/Chat/Chat.tsx]] passes its existing `agentAvatar` to [[src/renderer/src/screens/Chat/ChatEmptyState.tsx#ChatEmptyState]]. Named profiles display their colored initial or custom image; an uncustomized default retains the Hermes wordmark. Existing transcript orbs and scoped run routing remain authoritative.

An actual Chat regression switches the visible run's profile appearance and checks the empty-state image follows it, then restores the default wordmark without retaining the previous agent image.

### Retained run appearance

Appearance belongs to a connection and profile together, so retained conversations cannot borrow a same-named agent's avatar from another machine.

The Layout caches admitted profile appearances by connection identity and passes the run's owner to Chat and ActiveSessionsBar. Selecting another machine retains the known appearance of earlier runs; a changed selected configuration clears only that machine's cache. Existing captured-target checks reject old appearance replies. An actual Layout regression navigates A and B with different `work` images and checks both the empty chat and retained tab.

### SSH tunnel profile routing

Each SSH dashboard forward is bound to its saved machine. Profiles share a dashboard port. The selected-only gateway fallback uses the chosen profile’s api_server port.

The primary path tunnels to the remote **unified machine dashboard** (see [[main-process#SSH dashboard transport]]): ONE dashboard on a single port serves every profile (scoped via `?profile=`), so [[src/main/ipc/register.ts#getSshDashboardSessionConfig]] / [[src/main/dashboard.ts#sshDashboardConnectionFromConfig]] / the send-message preamble all call [[src/main/ssh-tunnel.ts#ensureSshTunnel]] with that **same** port regardless of profile. Changing the active machine leaves forwards for previously connected dashboards running. Distinct saved machines can request the same preferred local port and obtain independent loopback endpoints. On the gateway-only fallback (no dashboard), the tunnel instead targets the profile's `platforms.api_server.extra.port` via [[src/main/ssh-remote.ts#sshResolveApiServerPort]], which auto-allocates and persists a remote profile port when one is missing. Tunnel starts are serialized by target, and stale SSH process exit/error callbacks cannot clear a newer retargeted tunnel.

### Remote launcher profile resolution

Managed SSH installs can store Hermes outside the SSH user's home or under a different `HERMES_HOME`, so Office/Agents must read profiles from the actual remote runtime rather than a `~/.hermes` filesystem scan.

[[src/main/ssh-remote.ts#buildRemoteHermesCmd]] probes per-user launcher hooks (`$HOME/.config/hermes-desktop/remote-hermes`, `$HOME/.hermes/desktop-remote-hermes`) before the default venv/PATH locations, letting a deployment supply its own wrapper that sets the right command, service user, and `HERMES_HOME`. [[src/main/ssh-remote.ts#sshListProfiles]] detects whether such a launcher actually exists in one round trip, then [[src/main/ssh-remote.ts#selectSshProfiles]] treats a present launcher as authoritative — preferring its profiles over the scan even on an equal count, so a managed `default`-only install shows live gateway state instead of stale home-directory data. Named-profile Schedules route the same way through [[src/main/ssh-remote.ts#sshRunCron]], while the default profile keeps the existing HTTP `/api/jobs` path.

Every SSH-invoked `hermes` command resolves the CLI through `buildRemoteHermesCmd`, never a bare `hermes` — a non-interactive SSH shell does not source the profile that puts the CLI on PATH, so a bare invocation fails with "command not found" on otherwise-healthy remotes. This covers gateway lifecycle ([[src/main/ssh-remote.ts#buildGatewayStartCommand]] / [[src/main/ssh-remote.ts#buildGatewayStopCommand]] non-systemd branch, for both named and default profiles), skills ([[src/main/ssh-remote.ts#sshInstallSkill]], [[src/main/ssh-remote.ts#sshUninstallSkill]], [[src/main/ssh-remote.ts#sshSearchSkills]]), and profile create/delete ([[src/main/ssh-remote.ts#sshCreateProfile]] / [[src/main/ssh-remote.ts#sshDeleteProfile]], which also use the **singular** `profile` subcommand). The systemd branch still prefers `systemctl` when a `hermes.service` unit exists, and [[src/main/ssh-remote.ts#buildGatewayStatusCommand]] remains a pid-file liveness check. The non-systemd branch launches the gateway with `gateway run` (foreground, backgrounded via `nohup`), **not** `gateway start` — `gateway start` drives the systemd/launchd service and fails with "Gateway service is not installed" on a bare VPS that never ran `hermes gateway install`, whereas `gateway run` launches the gateway and its api_server directly and writes the pid file the status/stop commands read.

### Remote-mode skills routing

In remote (HTTP) mode the Skills surface must read and mutate the REMOTE machine's skills — the handlers used to fall through to the local CLI, showing (and installing into!) the wrong machine's skills.

[[src/main/remote-skills.ts]] routes the four skills IPC handlers to the dashboard API when `conn.mode === "remote"`: list via `GET /api/skills`, content via `GET /api/skills/content?name=`, install/uninstall via `POST /api/skills/hub/install|uninstall`. Remote skills are keyed by NAME + PROFILE on the API but the desktop keys content lookups by path alone, so listed skills carry a `remote-skill:<profile>:<name>` marker path ([[src/main/remote-skills.ts#remoteSkillPath]]) that [[src/main/remote-skills.ts#remoteGetSkillContent]] unwraps. The profile MUST ride in the path (mirroring how local/SSH paths carry the full location) — the content IPC has no profile argument, and falling back to the globally active profile would query the wrong profile whenever the Skills screen is scoped to a named one. Named profiles ride as `?profile=` (the unified-dashboard scoping convention); `default` sends no param. All query params go through `URL.searchParams` so encoding stays consistent whether or not a profile param is appended.

Two deliberate asymmetries: bundled skills stay local in remote mode (that list is the shipped catalog, not per-machine state), and the hub install/uninstall endpoints SPAWN the CLI on the remote and return `{ok, pid}` immediately — success means "started", not "completed", unlike the local/SSH paths which await and classify the CLI output.

#### Embedded Skills connection edits

Tools scopes installed Skills to the selected connection, profile and main-issued settings token. It blocks interaction while the target is being revalidated, then clears the previous skill list and detail when the scope changes.

[[src/renderer/src/screens/Layout/Layout.tsx#Layout]] holds the confirmed pane while the settings read is pending. The Layout regression verifies that neither a queued click nor a click during revalidation can uninstall the old skill. The old detail and its pending reply cannot appear after the same-ID edit is confirmed.

#### MCP drafts survive connection renames

A connection label change preserves the confirmed settings token and mode. The same Tools pane retains its open MCP editor and unsaved URL while the target is revalidated.

The Layout regression defers the target and mode reads after a rename, then verifies that the same editor resumes with its unsaved value and existing server list.

## Profiles page

The Profiles page lists every workspace as table-style rows and creates new ones from a modal that can clone a chosen source profile.

[[src/renderer/src/screens/Agents/Agents.tsx]] renders one `agents-row` per profile (avatar, user-facing `name`, stable `id` when it differs, `provider · skills`, a monospace model chip, and a `Running`/`Off` gateway pill), marking the active profile with a left green bar. Selecting a row switches by profile `id` ([[src/main/ipc/register.ts#registerIpcHandlers]]'s `set-active-profile`), which starts that profile's gateway asynchronously — so the status reads from a pid file that isn't written yet at switch time. In **SSH mode** this persists the selection to the local `~/.hermes/active_profile` (so it survives relaunch instead of resetting to `default`) and starts the profile's gateway on the remote via [[src/main/ssh-remote.ts#sshStartGateway]] (previously SSH was a no-op, so named-profile gateways never started and the selection never stuck). [[src/main/profiles.ts#setActiveProfile]] guarantees that persistence with a read-back fallback: the local `hermes profile use` CLI raises when the profile exists only on the remote (or there is no local install) and that error is swallowed, so when the CLI didn't move `active_profile`, the desktop writes the file directly — otherwise the selection silently never persisted and `activeSshProfile()` scoped the unified dashboard's data to `default`. `list-profiles` over SSH also overrides `isActive` from the local active profile (not the remote CLI's `◆` marker) so the persisted selection is the one highlighted. The page therefore polls `listProfiles` (~700ms, capped near 10s) after a switch until the selected profile reports running, flipping its pill to `Running` on its own rather than only after a manual refresh or revisit. While that poll runs (and the gateway wasn't already up), the switched row shows a `Starting…` pill with a spinner; it settles on the real `Running`/`Off` status once the gateway reports in or the poll gives up. **New Agent** opens an [[src/renderer/src/components/modal/AppModal.tsx#AppModal]] with a user-facing agent-name field, a "clone config & API keys" toggle, and — when cloning — a source-profile `<select>` defaulting to the active profile id. Create calls `window.hermesAPI.createProfile(name, cloneFrom)` where `name` is the user-facing label and `cloneFrom` is the chosen source id or `null` for a fresh profile; the modal stays open on failure so the error is visible and the user can retry. [[src/main/profiles.ts#createProfile]] generates a CLI-safe internal id from that label, stores the label as profile metadata, then maps a non-null `cloneFrom` to the agent CLI's `hermes profile create <id> --clone-from <source>` (which implies `--clone`), validating the source as `default` or a valid named profile. Once the CLI create succeeds, metadata write failures are logged and treated as display-only degradation so the desktop does not report a false create failure or nudge a retry that would generate a second id. [[src/main/ssh-remote.ts#sshCreateProfile]] keeps the remote create path's `{ success, error }` shape and surfacing behavior. [[src/main/registry.ts]] installs a published agent by cloning from `default`.

The profile modal's inline name editor saves on Enter/blur, but Escape is a real cancel path: it restores the current saved name and suppresses the blur-save that browsers fire as the input unmounts.

Long profile lists scroll within the Profiles page. The table keeps its full content height so its rounded-corner clipping cannot hide rows below the viewport; wheel and keyboard scrolling can reach the final profile and its actions.

## Office profile labels

The Office scene shows each profile's user-facing name while keeping profile ids stable for routing.

[[src/renderer/src/screens/Office/Office.tsx]] loads profiles through `listProfiles()` and maps them with [[src/renderer/src/screens/Office/office3d/agents.ts#profileToOfficeAgent]]. The mapped Office agent keeps `id = profile.id` for selection, CEO persistence, and One Chat routing, but uses `profile.name` as `agent.name`, so the 3D speech bubble, details sidebar, and One Chat labels match the renamed agent. The visible-tab poll uses [[src/renderer/src/screens/Office/office3d/agents.ts#officeAgentsChanged]] so name changes refresh without requiring a manual Office reload.

## Profile detail modal

A single global modal (80vw × 80vh) with a left-section nav views and edits a profile, opened from anywhere via a context hook so future profile features share one surface.

[[src/renderer/src/components/profile/ProfileModalProvider.tsx#ProfileModalProvider]] mounts [[src/renderer/src/components/profile/ProfileModal.tsx#ProfileModal]] at the app root and exposes `openProfile(id, opts)` through [[src/renderer/src/components/profile/ProfileModalContext.ts#useProfileModal]]. The sidebar popover's active profile (a button in [[src/renderer/src/screens/Layout/ProfileSwitcher.tsx#ProfileSwitcher]]) and each profile row's edit control in [[src/renderer/src/screens/Agents/Agents.tsx]] both call `openProfile`, passing `onChanged` to refresh their lists and `onDeleted` to fall back to the default profile when the active one is removed. `opts.initialSection` deep-links to a specific left-nav section on open — the Office tab's bank ATMs use it to jump straight to **Wallet** (see [[office-3d-interiors#Office 3D Interiors#Interactables]]). The header shows the profile avatar and user-facing name; the icon'd left nav (`PROFILE_SECTIONS`) switches the right pane between **Profile** (inline name editing in the identity title, avatar upload/remove, colour, and lucide provider/model/skills/gateway chips), **Persona** (a profile-scoped copy of [[src/renderer/src/screens/Soul/Soul.tsx#Soul]]), **Agent Memory** (a profile-scoped copy of [[src/renderer/src/screens/Memory/MemoryEntries.tsx#MemoryEntries]] loaded through `readMemory(profile.id)`), **Wallet** (a profile-scoped Base wallet pane in [[src/renderer/src/components/profile/ProfileWalletPane.tsx#ProfileWalletPane]]), and **Advanced** (the delete danger zone). Every profile — including default — is editable; only the default profile can't be deleted, so its Advanced pane just says so. The modal self-loads via `listProfiles()` and re-reads after every mutation, replacing the former inline `agents-appearance` modal. Deletion waits for the main-process result, disables duplicate requests, and keeps errors visible for retry, including rejected IPC calls. Local deletion honors [[agent-sync#Local deletion exclusions]] so cloud sync does not restore the removed profile.

Agent names are desktop metadata in `profile-meta.json`, surfaced as `ProfileInfo.name` from [[src/main/profiles.ts#listProfiles]] and mutated through [[src/main/profile-meta.ts#setProfileName]]. They do not rename the stable profile id or directory, so profile-scoped memory, wallets, sessions, active profile selection, and gateway routing continue to use `profile.id`. If the save IPC rejects, the inline editor remains open, clears its Saving tag, and shows the name-update error instead of trapping the user in a pending state.

Legacy renderer state can still contain a run without a profile id during upgrades. Profile avatars and the active-session strip treat a missing profile as `default`, and profile-name IPC handlers accept omitted names as an empty value, so stale state cannot trip a `.trim()` exception and black-screen the app.

### Profile wallets

Profile wallets are local Base-network Ethereum wallets, capped per profile and kept separate from chat/provider credentials.

[[src/renderer/src/components/profile/ProfileWalletPane.tsx#ProfileWalletPane]] lists public wallet metadata from `listWallets(profile)`, opens a create/import modal, and only displays a recovery phrase in the one-time success state after `createWallet` or `importWallet`. [[src/main/wallet-store.ts#createWallet]] generates a BIP-39 recovery phrase with Node crypto entropy, derives the Ethereum address with `ethers`, and stores public metadata plus an encrypted recovery phrase in `wallets.json` under the profile home. [[src/main/wallet-store.ts#importWallet]] validates an existing recovery phrase, rejects duplicate addresses in the same profile, and uses the same Base wallet metadata shape from [[src/shared/wallets.ts#ProfileWallet]].

### Shared modal shell

Reusable modals use a single animated shell so dialogs open and close consistently.

[[src/renderer/src/components/modal/AppModal.tsx#AppModal]] wraps Radix Dialog with Motion's `AnimatePresence`, keeping focus trapping, escape/outside-close behavior, and exit transitions in one memoized component. The shell keeps its Radix portal present through the exit phase and animates the backdrop plus content with visible fade, scale, slide, and blur. Profile modal is the first consumer: [[src/renderer/src/components/profile/ProfileModalProvider.tsx#ProfileModalProvider]] keeps its target profile mounted until `AppModal` finishes the close animation, then clears the modal state.

The shell forwards Radix's `onCloseAutoFocus` for callers that supply their own focus target. The [[shared-pets#Gallery and preferences#Pet details dialog|pet detail dialog]] uses it to restore focus inside the enclosing Settings dialog.

#### Return focus after dismissal

Controlled dialogs remember the focused element before Radix moves focus inside. After exit, [[src/renderer/src/components/modal/AppModal.tsx#AppModal]] restores the connected opener without scrolling if focus fell back to the page body.

An explicit close handler can choose another target by preventing the default. Moving focus elsewhere during exit also takes precedence. [[src/renderer/src/components/modal/AppModal.test.tsx]] exercises the animated shell and [[settings-select-menu#Escape inside a modal]] together.

## Footer action row

Administrative destinations sit beside the profile switcher so the conversation nav stays short.

[[src/renderer/src/screens/Layout/Layout.tsx#Layout]] keeps Providers, Gateway, Tools, and Memory out of the main sidebar list and renders them as icon-only footer actions immediately above [[src/renderer/src/screens/Layout/ProfileSwitcher.tsx#ProfileSwitcher]]. Each button exposes a styled hover/focus tooltip and accessible label, preserving discoverability while freeing vertical room for recent conversations. Settings is no longer a `View`: its footer gear button opens the global settings modal (below) instead of switching panes.

When the sidebar is collapsed, those footer actions stay in a single centered icon rail anchored to the bottom of the 64px sidebar, with the compact profile switcher below them and no divider line above the footer.

## Settings modal

A single global modal (80vw × 80vh) with a grouped left nav presents every app/agent setting, opened from anywhere rather than as a sidebar tab.

[[src/renderer/src/components/settings/SettingsModalProvider.tsx#SettingsModalProvider]] mounts [[src/renderer/src/components/settings/SettingsModal.tsx]] at the app root (inside `ProfileModalProvider`) and exposes `openSettings(section?, { profile })` through [[src/renderer/src/components/settings/SettingsModalContext.ts#useSettingsModal]]. Three entry points call it: the sidebar-footer gear, the `/settings` command's `onOpenDiagnose` path, and a global **Cmd/Ctrl+,** keydown handler in [[src/renderer/src/screens/Layout/Layout.tsx#Layout]] — each passes the active profile so the modal reads/writes the right config. The modal reuses the shared [[src/renderer/src/components/modal/AppModal.tsx#AppModal]] shell (see [[sidebar-navigation#Profile detail modal#Shared modal shell]]).

The left nav is two labelled groups — **General** (Appearance, Pets, Language, Notifications, Privacy, Connection, Data) and **Hermes One** (About & Updates, Community, Logs & Diagnostics) — and `SETTINGS_NAV`/`resolveSection` in [[src/renderer/src/components/settings/SettingsModal.tsx]] map ids to panes. Language also owns native spell-check selection, while Notifications owns the response-completion sound; both use the shared preferences described in [[chat-experience-preferences]]. Connection begins with the named-record selector and management controls described in [[connections#Named connection management]], then reuses the active record's Local/Remote/SSH editor. Network settings (Force IPv4 + proxy) are not a separate tab: they apply to every outgoing connection, so they live as a `Network` subsection at the bottom of [[src/renderer/src/components/settings/ConnectionPane.tsx]], and `resolveSection` aliases the legacy `/settings network` argument to the Connection pane. Shared config state, its load effect, and its mutation handlers live in [[src/renderer/src/components/settings/useSettingsData.ts#useSettingsData]] (relocated wholesale from the former `Settings` screen) and reach each pane through [[src/renderer/src/components/settings/SettingsDataContext.ts#useSettings]], so the panes (`AppearancePane`, `ConnectionPane`, `AboutPane`, …) stay purely presentational. `AppearancePane` reads per-launch GPU status through the preload bridge (see [[main-process#GPU Fallback#User preference]]). The [[shared-pets#Gallery and preferences|Pets pane]] reads and writes through the selected machine and profile’s gateway. The modal's chrome is `user-select: none` (drag-selection highlighting nav labels and field captions read as broken UI); form fields and `pre`/`code` output — notably the Logs pane — opt back into text selection so they stay copyable.

The grouped Appearance preferences use one shared logical text/control grid in [[src/renderer/src/components/settings/AppearancePane.tsx]], so translated labels, wrapped hints, and differently sized controls keep a stable column and vertical alignment. The control column wraps long segment labels, stacks below the copy in narrow containers, and follows document direction for Arabic and Hebrew instead of relying on physical left/right positioning.

### Migration path rendering

Migration banners display filesystem paths as text inside trusted localized markup, preserving the exact path without interpreting it as HTML.

[[src/main/installer.ts#checkOpenClawExists]] returns the raw discovered path; filesystem names may contain HTML-significant characters. [[src/renderer/src/components/settings/DataPane.tsx#DataPane]] escapes that value at the HTML rendering boundary before translation interpolation. The path used for filesystem operations remains unchanged.

[[src/renderer/src/components/settings/DataPane.test.tsx]] exercises the production translations across every supported locale, checking markup-shaped paths, literal entities, whitespace, and translation-like text. [[tests/installer-utils.test.ts]] confirms that a real populated POSIX install with HTML-significant path characters reaches discovery unchanged.

### Long translated preference layout

The Appearance preference markup and stylesheet must retain a shared responsive grid, shrinkable text/control cells, and wrapping segmented controls so long translations cannot restore the original independent-row flex behavior.

### RTL and narrow preference layout

Appearance rows must use logical spacing and separators for RTL mirroring, while the narrow-container rule changes the shared grid to a stacked row and aligns controls at the logical start.

### Shared animated toggle

Settings boolean preferences use one accessible controlled switch with consistent motion, sizing, disabled behavior, and switch semantics.

[[src/renderer/src/components/common/Toggle.tsx#Toggle]] exposes `role="switch"` and `aria-checked`, gates the bounce until interaction so initial hydration stays still, and disables keyframes for reduced-motion users. Settings panes pass their existing localized labels and state mutations through `onCheckedChange`.

The thumb starts at the logical leading edge when off. Its travel and overshoot reverse in right-to-left layouts so the thumb stays inside the track.

## Provisional fresh sessions

Fresh chat session ids are provisional until a turn produces output or completes successfully, so provider errors do not create visible recent-session rows.

The main-process transports still send a generated `X-Hermes-Session-Id` on fresh requests to avoid gateway fingerprint collisions, but [[src/main/hermes.ts#sendMessageViaApi]] and the runs transport announce that id to the renderer only after visible output, tool/reasoning activity, or successful completion. Resumed sessions are announced immediately because the renderer already knows they are existing conversations. This keeps [[src/renderer/src/screens/Chat/hooks/useChatIPC.ts#useChatIPC]] from binding a failed first turn to a new sidebar entry.

### Live first-turn rows

The gateway transport now un-provisions a fresh session id at that same moment, so a long first run is listed in the sidebar while it is still generating instead of only after it finishes.

[[src/main/hermes.ts#sendMessageViaTuiGateway]] funnels the three signals that mean the turn is really under way (a message delta, a reasoning delta, and a tool event) through one helper that both records that output was seen and announces the stored session id. The stored id is the one announced because it is what `finish` reports and what `state.db` is keyed by, so the renderer and the session cache agree on which row to create.

[[src/renderer/src/screens/Layout/SidebarRecentSessions.tsx#needsForcedSessionSync]] grants one immediate sync to an unlisted live or newly-created session in the selected connection and profile. Created identity survives completion, so a batched fast first turn cannot lose its refresh. Existing resumed conversations beyond the loaded page retain the normal throttle.

[[src/renderer/src/screens/Layout/SidebarRecentSessions.test.tsx]] locks both directions (a live run with no loaded row forces an immediate sync and the row then renders; a listed or merely unlisted resumed session does not), and [[tests/gateway-session-announce.test.ts]] covers the gateway announcing once, on first activity rather than at session creation.

### Fast first-turn completion

A new session receives an immediate sidebar sync even when its announcement and completion are batched into one render with no loading session left.

### Created-session scope

[[src/renderer/src/screens/Layout/chatRuns.ts#createdSessionIds]] retains completed new runs only for their connection and profile. Resumed runs carry a history seed, including an empty transcript, and never enter this set.

### Bounded forced refresh

The sidebar consumes each session's immediate-sync attempt before starting it. A missing or deleted row cannot trigger repeated forced reads on tab switches; ordinary focus and polling can retry later. Changing connection or profile resets the scope.

## Configuration health details

The warning banner opens the existing About health report for its profile. Explicit details navigation remains visible while loading, after a clean audit, or when an audit fails.

[[src/renderer/src/components/ConfigHealthBanner.tsx#ConfigHealthBanner]] calls the settings callback with `diagnose`, never the click event. [[src/renderer/src/components/settings/SettingsModal.tsx#resolveSection]] aliases `diagnose` to About and rejects non-string section values. [[src/renderer/src/components/settings/AboutPane.tsx]] passes the settings profile into [[src/renderer/src/screens/Settings/ConfigHealth.tsx#ConfigHealth]]. Normal About navigation retains its quiet healthy state. The details view exposes audit retry, serializes audit/fix operations, and invalidates outstanding work on profile changes or unmount. Coverage: [[config-health-navigation]].

## Community invitation

The Community settings pane opens the maintainer-supplied Hermes One Discord invitation. The app, project README badges and landing-site links share the same community destination.

[[src/renderer/src/components/settings/settingsHelpers.ts#DISCORD_COMMUNITY_URL]] uses invite HtZNeyJjJ, verified on 12 October 2026. Discord reports an expiration of 11 November 2026; changing the invitation requires updating app and README links together.
