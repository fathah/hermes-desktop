---
lat:
  require-code-mention: true
---

# Connections

Desktop connections use main-process-owned, versioned records so durable identities can be introduced without exposing credentials or breaking existing runtime callers.

## Versioned registry

`desktop.json` stores `connectionRegistry` version 1 with an active connection ID and named records. [[src/main/config.ts#getConnectionConfig]] remains the compatibility adapter for code that needs the active configuration.

[[src/main/config.ts#writeDesktopConfig]] uses a same-directory temporary file and atomic rename so registry and preference updates cannot leave partially written JSON.

Malformed or newer registry documents fail closed and remain untouched. The desktop never rewrites an unreadable or unsupported registry as a fresh Local record, preventing silent credential and preference loss.

The renderer receives the active `connectionId`, name, and SSH target metadata through [[src/main/config.ts#getPublicConnectionConfig]]. [[src/main/config.ts#getPublicConnectionRegistry]] applies the same redaction to every saved record. API keys, private-key contents, OAuth cookies, and tunnel tokens remain outside those bounded public shapes; see [[remote-dashboard-oauth#Credential boundary]].

## Named connection management

Settings can create, rename, select, edit, test, and remove saved Local, Remote/cloud, and SSH connections while the main process retains credentials and validates record mutations.

[[src/renderer/src/components/settings/ConnectionPane.tsx]] places the saved-connection selector above the existing mode editor, so editing and testing continue through one established form. The final record cannot be removed.

Selection changes release the legacy gateway forward and preserve each connected [[main-process#SSH dashboard transport|SSH dashboard]]. Editing or removing one target invalidates its pending starts, cached credentials and local forward. Removal aborts only legacy runs keyed to that connection.

## Per-connection status

Settings can manually refresh bounded health, latency, authentication, Agent version, and capability snapshots for every saved record without exposing credentials.

[[src/main/connection-status.ts#getConnectionStatuses]] probes records independently. Remote probes use each main-process-owned API key or OAuth cookie, while SSH probes run direct status and version commands without starting or moving a dashboard forward.

The renderer shows the selected record's snapshot and does not poll automatically, avoiding repeated background SSH processes. Inactive records reuse only bounded capability evidence already observed for their stable connection ID; unobserved features remain unknown.

## Legacy migration

The first registry read converts former top-level Local, Remote, or SSH fields into one active record, removes stale singleton fields, and atomically replaces `desktop.json` with the complete migrated document.

### Preserves existing configurations

Migration retains connection mode, Remote authentication and transport preferences, API keys, SSH routing fields, and unrelated desktop preferences.

## Stable active identity

Each migrated or fresh connection gets one random `connectionId`; changing its mode or configuration updates the same record, and its generated display name follows mode changes.

## Session locations

Desktop chat identity is the tuple `{ connectionId, profile, sessionId }`, preventing equal Agent session IDs on different machines or profiles from being treated as one live run.

[[src/renderer/src/screens/Layout/chatRuns.ts#ChatRun]] carries an immutable connection and profile before its Agent session ID resolves. [[src/renderer/src/screens/Layout/chatRuns.ts#findRunByLocation]] reattaches only on an exact tuple match.

Legacy `send-message` IPC scopes its abort handle by connection plus renderer run ID and resolves Local or direct-Remote transport from that connection's immutable main-process config snapshot. Dashboard chats use the same stable identity. SSH dashboard routes keep their own forward when the active machine changes. Both transports persist the tuple when [[src/renderer/src/screens/Chat/Chat.tsx#Chat]] learns a session ID.

Resumed-chat reads, live transcript reconciliation, and chat deletion carry the same immutable connection and profile through preload IPC. Direct Remote requests therefore retain their endpoint and authentication, Local reads open the requested profile database, and inactive SSH reads fail without starting or moving a dashboard forward.

Sidebar and full-list session browsing carry the selected connection and profile through [[src/preload/index.ts]] to [[src/main/ipc/register.ts#registerIpcHandlers]] for list, cache sync, pagination, search, rename, single delete, and bulk delete. Each handler resolves the saved connection record named by that stable ID instead of consulting a later UI selection.

Direct Remote requests build a profile-scoped session configuration. SSH dashboard and CLI fallbacks retain the requested profile, and [[src/main/ssh-remote.ts#sshListCachedSessions]] forwards the requested cache offset instead of restarting pagination at zero.

Local [[src/main/session-cache.ts#syncSessionCache]], [[src/main/session-cache.ts#listCachedSessions]], [[src/main/sessions.ts#listSessions]], [[src/main/sessions.ts#searchSessions]], title mutation, deletion cleanup, and batched context-folder reads resolve `state.db` and `sessions.json` from the explicit profile. Omitted IDs retain the active connection/profile fallback for legacy callers.

### Session browser scope isolation

The Sessions view owns transient state within one connection and profile. Switching either identity resets confirmations, selected rows, rename drafts and search state; late requests from the old view cannot update the new list.

[[src/renderer/src/screens/Sessions/Sessions.tsx#Sessions]] keys the stateful browser by the complete scope. Persisted display filters remain shared preferences. Ordinary rerenders within one scope preserve pending actions.

Unmounting invalidates the browser's rename context. A delayed rename failure from a discarded scope cannot show a global error notification after another connection or profile is selected.

### Connection-explicit dashboard transport

Dashboard startup and WebSocket refresh resolve the chat's stable connection ID instead of consulting whichever record is currently selected.

[[src/main/dashboard.ts#startDashboard]] and [[src/main/dashboard.ts#freshDashboardWebSocketUrl]] allow direct-Remote clients to remain independent. An unselected SSH machine must first be connected explicitly through review. The main process verifies the machine and profile revision before starting and after reconnecting. Review reconnect returns status only. Local startup also requires the selected Local connection.

Editing a record invalidates the matching renderer transport even when its mode and identity are unchanged, preventing an open WebSocket from continuing to use the previous endpoint or authentication state.

Remote and SSH WebSocket upgrades carry the selected profile so Agent's standalone dashboard relay can attach to that home before it reads RPC frames. Inbox discovery can reuse a validated Local or SSH endpoint without starting a new backend or opening a tunnel. SSH reuse is fenced by the current connection settings and tunnel generation.

### Connection-explicit legacy transport

Legacy API sends retain one resolved connection configuration for URL, authentication, capability probing, fallbacks, event streaming, and cancellation.

[[src/main/hermes.ts#sendMessage]] accepts the main-process-owned snapshot selected by `send-message` IPC. Concurrent direct-Remote runs therefore cannot inherit a later UI selection or each other's credentials; inactive SSH remains blocked before tunnel preparation.

### Desktop metadata

[[src/main/session-location-store.ts#recordSessionLocation]] stores validated tuples in the global desktop directory, independent of the currently selected profile database, and uses atomic writes without credentials.

Unreadable or newer session-location documents remain untouched and reject writes, preventing best-effort metadata recording from replacing recoverable history with an empty store.

### Composite identity persistence

Persisted metadata retains separate records when two connections or profiles produce the same Agent session ID, survives module reloads, deduplicates exact tuples, and rejects incomplete identities.

### Run identity isolation

Live-run lookup requires connection, profile, and session ID to match, so a colliding session ID cannot activate a run belonging to another machine or profile.

## Test specifications

Focused checks cover independent status classification and the credential boundary for the new registry snapshot.

### Isolated status probes

Local, Remote, and SSH records report separate health and authentication outcomes, retain connection-specific capability evidence, and never return stored API keys.

### Local multiplex gateway status

A running default-home gateway reports Local online in Settings without `gateway.pid` only for the default profile, after validating its process fingerprint. Named profiles without a dedicated API listener stay offline.

### Local API readiness

Settings checks API reachability for the default Local gateway after confirming its process is live. Named profiles keep PID-based status so a read-only status probe never invokes their port allocator or rewrites config.

### Default API port selection

The default profile's Local API uses its explicitly configured `platforms.api_server.extra.port` when present, otherwise the historical default port; resolving it does not modify configuration.

### Externally managed gateway controls

Hermes One never claims to stop a multiplex gateway owned by a service or other process; its Stop action reports that the gateway must be managed by its owner.

### Externally managed API keys

An API key cannot be rotated in Hermes One while another process owns the live default gateway, because that process would keep using its old key until its own supervisor restarts it.

### Equivalent gateway home paths

An externally managed gateway's recorded home and the desktop's home can differ lexically through a symlink while naming the same directory; status and control ownership must recognize that equivalence.

### Multiplex status in profile lists

The profile list backing the status bar and agent screens recognizes the default home's live multiplexer for its default profile only; named profiles without a dedicated API listener remain offline.

### Connection-explicit dashboard routing

Direct Remote dashboard status and WebSocket lookup use the chat’s saved connection ID. An unconnected SSH record remains idle during passive probes.

### Guarded review reconnect

An explicit reconnect checks the connection, profile and revision before launch and after completion. Remote and unselected Local records never start a process.

### Public dashboard status

[[src/main/dashboard.ts#publicDashboardStatus]] returns only a display origin and public metadata. Status and start IPC keep tokens, upstream WebSocket addresses, URL credentials and server response bodies in the main process. Chat and Pet request separate relays.

### Office gateway replacement

[[src/main/office-start.ts#startOfficeStack]] binds the selected machine and the tunnel generation before reading a credential. A late key or readiness timeout must never replace the next machine's key or stop its Office or SSH processes.

### Agent updater credential ownership

[[src/main/ssh-identity.ts#captureSelectedSsh]] pins selection, configuration and key identity for Chat, Office and Agent updates. The updater also checks the gateway generation before caching a key or clearing capability evidence.

### Retired relay targets

An unused WebSocket relay issued for an SSH connection refuses upgrades after its target changes. The replacement listener receives no upstream handshake or token.

### Independent SSH review owners

Two SSH machines with equal profile and job IDs serve distinct authenticated histories. Stopping one invalidates its pending relay and reader while the other stays usable. Editing the other machine fences its reader.

### Parallel SSH stream continuity

Two loopback dashboards use identical session and request IDs with distinct credentials. Disconnecting and reconnecting one simulated SSH forward leaves the other relay open. Only its owner receives the pending response.

### Guarded SSH disconnect

Review disconnect checks the machine, profile and revision. A stale confirmation has no effect. A valid disconnect pauses dashboard retries until explicit reconnect, selection or relaunch. Success requires child exit.

### Cancelled SSH discovery

Disconnecting a machine while its dashboard probe is pending prevents the late result from opening a new forward.

### Concurrent legacy Remote routes

Simultaneous legacy sends to distinct direct-Remote records retain separate endpoint URLs and bearer credentials throughout capability probing and chat submission.

### Connection-explicit transcript routing

Transcript reconciliation forwards the chat's saved connection and profile rather than reading from whichever connection or profile is currently selected.

### Connection-explicit session browsing

Sidebar and Sessions-screen list, sync, search, rename, single-delete, and bulk-delete requests retain the selected connection and profile, including Local cache/database routing and SSH pagination.

#### Routes renderer operations

The Sessions-screen integration test verifies that sync, search, and rename calls carry the selected connection ID and profile through the preload boundary.

#### Scopes Remote list requests

Remote profile-list requests send the selected profile to the Agent dashboard instead of silently requesting the cross-profile `all` aggregate.

#### Keeps Local profile caches isolated

Local cache synchronization reads the selected profile database, writes that profile's desktop cache, and cannot leak the default profile's sessions into the result.

#### Suppresses stale rename failures

A rename rejected after switching connection or profile cannot show an error notification or alter the new browser's rows, because the discarded browser no longer owns a current rename context.

### Non-destructive registry recovery

Malformed, duplicate-identity, and newer-version registries are rejected without changing `desktop.json`, so recovery cannot erase credentials or unrelated preferences.

### Non-destructive session metadata recovery

Malformed and newer-version session-location stores reject new records without changing the existing file, preserving metadata for repair or a compatible desktop.

## Failed local write cleanup

Atomic settings writes clean their temporary path after either a partial write failure or a rename failure. The original destination and original error remain available for recovery.

[[src/main/utils.ts#safeWriteFile]] attempts cleanup even when the write throws before completion. [[tests/safe-write-file.test.ts]] injects a partial disk-full write against real files and checks rename failure as well as successful text and binary replacements.
