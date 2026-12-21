# MCP server management

Add, edit, remove, enable, and test Model Context Protocol (MCP) servers from the Capabilities → MCP tab. Each server is an `http` or `stdio` entry stored in the profile's `config.yaml`, or on the remote gateway in Remote/SSH mode.

## Operations

The MCP tab in [[src/renderer/src/screens/Tools/Tools.tsx]] lists servers as a table and drives every mutation through IPC into [[src/main/mcp-servers.ts]]; local mode edits `config.yaml` directly, Remote/SSH mode proxies to the gateway's `/api/mcp/servers` REST endpoints.

The columns are Server · Transport · Command/URL · Enabled.

Direct Remote requests use [[src/main/remote-api.ts#remoteDashboardRequestJson]] for token or OAuth authentication and selected-profile routing. Authentication failures propagate; a missing catalog keeps its HTTP status so only that feature is reported unsupported.

- **Add** — [[src/main/mcp-servers.ts#addMcpServer]] validates the input and rejects a duplicate name.
- **Edit** — a per-row pencil opens the shared modal pre-filled with the server's values; saving calls [[src/main/mcp-servers.ts#updateMcpServer]], which upserts the entry **in place** (no delete-then-add gap so a mid-write failure can't lose the server) and only removes the old entry when the name changed — guarding first against colliding with another server. The modal has **Visual** and **JSON** modes (a toggle): Visual is the field form; JSON is a raw `Server JSON` editor (`command`/`args`/`env`/`url`/`auth`/`enabled`). The two stay in sync on toggle; on save the active mode is the source of truth (JSON is parsed + validated inline, and an `enabled` change there is applied via `setMcpServerEnabled` after the config write). Name stays a separate field in both modes.
- **Remove** — [[src/main/mcp-servers.ts#removeMcpServer]].
- **Enable/disable** and **Test** are separate IPC calls; the enable toggle is the row's trailing control (with the row dimming when off — the two together stand in for a status column, so there isn't one), and the edit/test/remove actions reveal on row hover. Test surfaces its result (`connected · <tool count>` or an error) as the transient banner above the table, since `listMcpServers` carries no live connection state or tool count.

The add and edit flows share one modal: `editingMcpName` in `Tools.tsx` (null while adding) selects `updateMcpServer` vs `addMcpServer` and swaps the title and save-button copy. Server rows are re-fetched after every successful mutation.

The `McpLogo` component shows a logo, source first: the community registry's icon (matched to a server by name → registry id; [[src/main/registry.ts#toItem]] resolves the entry's repo-relative `icon` to the registry service's icon URL, `https://registry.hermesone.org/registry-icon/<path>`), then the HTTP server's own-domain favicon, then a generic server glyph.

Registry icons are Iconify-style SVGs — many monochrome (`fill="currentColor"`). Rather than fetch + inline them to theme the colour, `McpLogo` follows the registry's own web UI (`EntryIcon`): render a plain `<img>` on a **white tile in both themes**, so black single-colour glyphs stay legible (they'd vanish on a dark tile) and colour logos keep their colours. This needs no main-process fetch — `<img>` loads directly under CSP `img-src https:`; the generic glyph fallback keeps the normal dark tile. Since the icons are immutable content-addressed assets, [[src/main/app/start.ts#startMainProcess]]'s `onHeadersReceived` rewrites their `Cache-Control` to `max-age=31536000, immutable`, so each is fetched at most once and served from the on-disk HTTP cache across restarts.

## SSH profile routing

MCP reads and writes through a machine-wide SSH dashboard carry the selected profile as an explicit query parameter. Sending `profile=default` explicitly prevents an unqualified request from inheriting a different active profile.

## Dashboard MCP editing

The Agent's MCP POST creates a server. Edits use its scoped map replacement, which validates all entries before writing and supports renaming without an intermediate deletion.

[[src/main/mcp-servers.ts#updateDashboardMcpServer]] reads the current exact config at save time and replaces only the selected entry. Unchanged values from the separately redacted inventory keep their real config values in the main process. Header authentication requires an existing Authorization header. Plugin-managed rows remain editable through Agent's enable control and plugin lifecycle.

### Scoped atomic edits

A Remote rename uses one named-profile PUT, preserving the untouched sibling entries, redacted credentials, and disabled state.

### Changed targets refuse the write

A target change during the initial dashboard reads prevents the write, so a draft from one machine cannot reach another.

### Queued profile mutations

Desktop serializes Dashboard MCP writes per connection and profile. A concurrent enable change runs after an edit's read and replacement, preventing the replacement from erasing that change.

## Agent plugin lifecycle

The Agent Plugins tab uses the selected connection's Dashboard WebSocket to list, inspect, install, enable, disable, and remove Agent plugins by their canonical keys.

[[src/renderer/src/screens/Tools/AgentPlugins.tsx#AgentPlugins]] displays the inspected commit and declared capabilities. The user can grant the displayed set, optionally enable the install, and approve only that inspected source. Consent binds to the commit SHA and capability hash. Plugin installation uses the Agent's backend, including its source-move and consent checks. A package's Desktop UI assets are outside this flow. Agent-reported restart and missing configuration messages appear in the pane.

With a running dashboard and a compatible Agent, the MCP tab reads the cached `mcp.servers.status` result to display connectivity, tool counts, and sign-in requirements. Panels still show their configured rows if the status method is unavailable.

### Consent binds to review

The plugin install carries the SHA and approved capability hash displayed for the selected connection and profile. Installation is unavailable until that source has been inspected.

[[src/renderer/src/screens/Tools/capabilityGateway.ts#requestCapabilityGateway]] uses a fresh dashboard WebSocket URL for the requested connection and sends the explicit profile with each request. A connection-settings change closes the request socket.
