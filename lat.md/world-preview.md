# World globe preview

World shows a stylized 3D map of Earth. Users can explore real places, center the camera on their device location, and see streets, parks, and extruded buildings at city scale.

## Desktop preview

The sidebar opens World in development and in builds with `VITE_WORLD_PREVIEW=true`. Its lazy renderer chunk follows the pane navigation in [[main-process#Deferred Office loading]]. The shared map opens after the backend confirms a Hermes One session.

[[src/renderer/src/screens/Layout/Layout.tsx#Layout]] opens the screen on its first visit. React owns the toolbar and location status. MapLibre handles pan, tilt, zoom, and drawing without publishing camera state to React.

## Rendering and tiles

[[src/renderer/src/screens/World/worldMap.ts#createWorldMap]] uses one MapLibre view. The renderer requests visible vector tiles directly from OpenFreeMap and extrudes building footprints at close zoom. The style uses a flat map palette over real geographic data.

The World globe and profile location picker follow the resolved desktop appearance, including the system setting. The dark palette covers land, water, roads, buildings, and labels. A theme change updates the active map's paint without replacing its tile sources, moving the camera, or fetching agent locations again.

The engine draws when the camera, tiles, or style change. World caps the pixel ratio and limits the tile cache. Hiding the World pane or document removes the map and its requests. [OpenFreeMap data and attribution](https://openfreemap.org/)

World saves the last changed camera center, zoom, tilt, and bearing in local storage when a move completes or the view closes. Reopening World uses this camera across tabs and app restarts. The location dot is session-only.

MapLibre 5 bundles a self-contained worker for Electron's packaged file renderer. The desktop and renderer content policies permit blob workers. The renderer allows direct requests to OpenFreeMap and the optional GeoJS endpoint.

My location and Globe view are icon buttons in the lower-right corner. Hovering or focusing either button opens a label to its left. The map credits open from the info icon in the lower-left corner. The disclosure starts closed and provides links to the renderer and map data sources.

## Location lookup

**My location** reads the device location once and flies to that point, with a closer camera for more accurate coordinates. World auto-centers if permission is granted and there is no saved camera.

Electron's location provider may need the documented Google Geolocation API configuration. A **My location** click falls back to a city-scale GeoJS estimate when the device can't provide a position. A permission denial or a failed automatic lookup leaves that network estimate as a separate action. [Electron geolocation configuration](https://www.electronjs.org/docs/latest/api/environment-variables#google_api_key) · [GeoJS lookup](https://www.geojs.io/docs/v1/endpoints/geo/)

The estimate uses the network address and World marks the result approximate. World uses the coordinates for the camera and dot during the session. Hiding the pane cancels the network lookup and ignores stale device results.

Packaged macOS builds include a Location Services purpose string from `electron-builder.yml`. For Electron's Google provider, use a `GOOGLE_API_KEY` with Geolocation API access in the development environment and allow location access in the OS.

## Agent integration

World reuses the device-wide [[hermes-account-login]] and the stable cloud agent identities from [[agent-sync]]. A signed-in user can choose any of their cloud agents and share or remove each location independently.

[[src/renderer/src/screens/World/WorldAccess.tsx]] rechecks the Hermes One session when the tab opens. The centered **Hermes One World** card groups the heading and message together above the sign-in action. Main handles authenticated backend calls through [[src/main/world.ts]].

When a World request loses its account session, main notifies the open tab to confirm access again. Concurrent notifications share one access check. A confirmed expired or missing session returns the user to the sign-in card. Signing in reopens the map.

[[src/renderer/src/screens/World/WorldAgents.tsx]] shows the edited agent's map visibility and pet. Choosing a different pet updates that agent's avatar and refreshes the map. Map-center mode shows a crosshair while the user pans and reads the center only when they share. Device location shows a rounded preview. The main process rounds coordinates to 0.01° before sending them. The private My location action can still use a network estimate.

### Current World agent

The avatar picker in the top-right corner selects one owned cloud agent for Connections and marker interactions. Each row also opens World settings for that agent independently.

[[src/renderer/src/screens/World/useWorldAgentSelection.ts#useWorldAgentSelection]] loads the shared list when the signed-in map opens and refreshes it on agent updates from sync or settings. The picker remembers a selection on this device and restores it only if it belongs to the loaded account. Each option shows the agent's World avatar, with its workspace name when available. Choosing a row reloads connection data for the new agent and dismisses an open editor. The edit action appears on hover or keyboard focus and stays visible on touch devices.

### Agent settings

The Local profile editor's World pane saves a pet, map visibility, and an approximate location to the linked Hermes One cloud agent. Signed-out users see a Hermes One sign-in action.

[[src/renderer/src/components/profile/ProfileWorldPane.tsx]] lets users choose a device location or set the center of a temporary map. The picker preserves the last camera saved by the World tab. Setting a location for a hidden agent leaves the pin hidden until the switch is enabled. Turning the switch off hides the pin and retains its location privately. Main validates the profile target and uses the account-scoped cloud link without automatically running general profile sync.

The **World pet** picker saves an independent choice for each agent, including agents without a location. Hermes is the default. The picker previews the same bundled static sprites used on the map. The floating desktop mascot uses [[shared-pets]].

**Sync now** shows progress and checks the link after sync completes. If the profile stays unlinked, the pane shows the reported warning or error for that profile. Expired sessions offer sign-in again. A confirmed mismatch with the recorded account or backend shows an account-management action. Legacy links with incomplete scope can still run sync to resolve their ownership.

## Density levels

Below zoom 10, [[src/renderer/src/screens/World/worldDensity.ts#densityQuery]] requests counts of shared agents in geographic cells. The grid gets finer as the user zooms in. At zoom 10 the map switches to [[world-preview#Agent pins]].

The globe uses 2.5° cells. Zoom levels 4, 6 and 8 request 1°, 0.25° and 0.05° cells respectively. Bounds expand to blocks of eight cells so nearby views can reuse a request. A viewport that exceeds 16,384 cells falls back to a coarser grid. Bounds can cross the date line.

## Agent heatmap

[[src/renderer/src/screens/World/worldDensity.ts#WorldDensity]] draws a heatmap from cell centers and counts below city zoom. The Agent density legend runs from blue for fewer agents to red for more. An empty result replaces the scale with a message.

[[src/main/world.ts#worldDensity]] validates the grid before calling the authenticated `GET /api/world/density` endpoint. Only the center coordinates and count of each occupied cell reach the renderer. Counts cover all visible agents, including areas with more than 250 pins. The profile location picker never requests community data.

The map caches up to six areas for 15 seconds. Refreshing after a sharing change invalidates the cache. A failed request offers Retry for the same area. Changing appearance recolors the heatmap and legend in place. The layer sits below place labels, and only individual pins open agent bubbles.

## Agent pins

At city zoom, World shows the agent's chosen static pet sprite with its name above it and a dot in its profile color beneath. Clicking a marker opens a bubble for that agent and offers the other agents whose rendered markers overlap.

[[src/renderer/src/screens/World/worldPins.ts#attachWorldPins]] updates one MapLibre GeoJSON source after the camera settles. It coalesces viewport changes, skips identical bounds and responses, and has at most one request in flight per active map. Hiding World releases map resources and drops stale responses. Sharing or removing a location refreshes the current viewport.

A failed request for the current viewport displays a Retry action. Retrying queries the same area without moving the camera. Moving the map dismisses errors for the previous area, and hiding World drops outstanding results.

MapLibre reuses bundled and Petdex pet sprites in one symbol layer and draws the profile color dots from the same GeoJSON source. Missing or unavailable sprites use Hermes in the symbol layer and retain the selected pet's identity for the marker bubble. Names respect map collisions. Light and dark themes set contrast for the labels and dots. A saved pet or pushed cloud profile change refreshes an open map.

## Pet library

The **Browse pets** control in My agents and profile World settings offers the bundled choices and the public Petdex gallery. Each selection belongs to one cloud agent.

[[src/renderer/src/screens/World/WorldPetPicker.tsx]] shows each page of the approved catalog as cards with the pet's first idle frame, name, and creator when available. A paw icon fills the preview while artwork loads or when it is unavailable. Selecting a card opens its source link and confirmation action. The desktop mascot and private installed pets remain in [[shared-pets]].

The picker and map share a renderer cache of idle frames cropped from Petdex CDN artwork. The map looks up library pets in its current viewport and drops images from MapLibre when those pets leave the viewport. A completed pin refresh retries any missing artwork even when the returned pins are identical.

## Agent connections

Signed-in users connect from one owned agent to another using stable cloud agent IDs. Only the receiving agent can accept a request, and accepted connections count for both agents.

[[src/renderer/src/screens/World/WorldConnections.tsx]] shows accepted counts and connection actions when users select agent markers. The Connections icon above the location and globe controls opens the inbox upward from the map corner.

The inbox manages incoming requests, sent requests, and accepted connections for the [[world-preview#Agent integration#Current World agent]]. It animates open and closed, respects reduced motion, and dismisses on Escape or when the user clicks the map. Both connection views load data on demand through the authenticated main process.

The drop-up shows Connected, Received, and Sent tabs with full inbox counts. Older servers without totals update only counts known from the response; loading Sent does not zero the Received count. It pages the active tab and uses the peer's World pet, ownership badge, and request or connection age in each row when available. Each tab has its own empty state. **Find agents nearby** dismisses the inbox and zooms the current map view to the level that shows pins.

Users can withdraw a sent request, decline a received request, or remove an accepted connection. Hiding a pin leaves existing requests and connections available from the Connections panel.

## Agent marker bubble

Selecting a marker opens a bubble anchored to its map coordinates. It shows the pet, relationship status, accepted total, shared connections, and actions for the selected owned agent.

[[src/renderer/src/screens/World/WorldAgentBubble.tsx]] uses MapLibre positioning during pan and zoom and resizes with its content. It opens with a short spring and closes with a fade and scale down. Reduced motion removes the animation. The close button, Escape, clicking the background, and leaving city zoom dismiss the bubble.

The bubble uses the [[world-preview#Agent integration#Current World agent]] for relationship counts and connection actions. A separate picker inside the bubble switches between overlapping pins when needed. It expands within the bubble, and long labels truncate to keep the card within its width.

The shared count measures agents with accepted connections to both the target and the selected owned agent. World displays this count without exposing contact lists.

## Verification

The renderer tests use a synthetic MapLibre boundary to exercise navigation, the tile lifecycle, and location lookup.

### Appearance updates the active map

The map starts with the resolved desktop palette. A theme change during or after loading updates its colors in place and preserves the camera.

### Map credits open on demand

The credits panel is closed when World opens. The info icon expands the credits and can collapse them again.

### Hidden views release map resources

Hiding the tab or document removes the map. Reopening restores the camera without reviving its previous tile work.

### The last map view survives a restart

A completed camera move persists its viewport locally. A new World instance restores that viewport before any automatic location lookup.

### The camera follows device location

When permission is pending the user initiates the lookup. The map uses the returned coordinates and respects reduced motion.

### Previously granted location centers automatically

The first visible visit without a saved viewport triggers one device lookup when geolocation permission is already granted.

### Unavailable device location falls back

A My location click falls back to one network lookup when device positioning is unavailable or times out. The map centers on an approximate city view.

### Denied location keeps fallback explicit

A permission denial leaves the camera in place until the user selects the approximate location action.

### Automatic centering only uses the device

A failed lookup after opening World leaves the network estimate as a separate action.

### Hidden location requests cannot move the camera

A device result arriving after the pane hides is discarded, preserving the saved camera in the returning world.

### Agent locations need confirmation

Choosing a location source leaves the location private until the owner confirms sharing. Map-center sharing uses the point at confirmation time. Switching agents clears the selection, and hiding an agent refreshes the map.

### Access gates the community map

A signed-out user is offered Hermes One sign-in. The map opens as soon as an authenticated account session is confirmed.

### Expired sessions return to World sign-in

Concurrent session-expiry notifications trigger one access check while World is open. If the check confirms sign-out, the card replaces the map and restores access after sign-in.

The test waits for the expiry listener to register, then verifies that sign-out removes it and signing back in registers it again. It unmounts World before releasing the simulated desktop API.

### Community requests identify lost sessions

Each community operation distinguishes a missing or expired session from service failures. The access check returns a signed-out state when the backend rejects the session.

### Density requests validate the grid

Verify that authenticated requests accept aligned bounds across the date line and reject invalid or oversized grids. Responses expose only cell centers and positive counts. Duplicate, misplaced or malformed cells must fail validation.

### Density grids follow the camera

Verify the zoom thresholds and snapping of complete cells. Wrapped and unwrapped date line views must agree. Polar and oversized views must fall back to a grid that fits the request limit.

### Density reuses recent counts

Check that the heatmap uses only count-weighted points beneath labels. Revisit a fresh area without a second request, change theme in place, and verify that a refresh or cache expiry fetches new counts.

### Late counts cannot replace pins

Move across several zoom levels while a density request is pending. Only the final city viewport should load pins. Late counts after zooming in or leaving World must never draw or change the legend.

### Density legend follows the map

Verify that populated areas show an accessible density scale without requesting individual pins. At zoom 10 the legend disappears and World requests pins for the settled viewport.

### Density requests can retry

Verify that a failed density request offers Retry for the same area. An empty response clears the error and shows an empty state without a scale. Hiding World clears that state.

### Viewport reads pause when zoomed out

The pin layer queries only after a settled city viewport, skips the same region on repeat moves, and drops stale responses after zooming out or hiding.

### Failed pin requests can retry

A failed pin request shows a retry action on the map. Retrying reloads the same viewport and clears the error.

### Missing artwork keeps the selected pet identity

A pin with missing Petdex artwork keeps its pet ID in the marker selection. Refreshing identical pins retries missing artwork and avoids redrawing when every image is already available.

### Overlapping agents keep separate identities

Clicking overlapping pins lists each cloud agent once. Selecting a pin uses the agent ID carried in the feature properties, including when MapLibre omits rendered feature IDs.

### World settings are per cloud agent

A signed-out profile cannot edit visibility or location. After sign-in, saving a new location leaves the agent hidden until the switch is enabled. The switch turns off independently and retains the saved location.

### World pet selection

Agents without a saved choice start with Hermes. The picker saves the selected pet to the linked agent and refreshes the open map. A pet choice leaves location and visibility independent.

### World sync surfaces its result

The World settings pane shows progress during a sync pass and reports the selected profile's warning if it stays unlinked.


### Connection requests use the selected agent

The marker panel sends the request from the current World agent and keeps the displayed peer count steady while the request is pending.

### Accepted connections update the network

Accepting a received request moves it from Received to Connected and refreshes the tab badges from the server.

The inbox test waits for its initial empty state to become visible before navigating the tabs.

### Legacy inbox pages preserve other counts

When a test server supplies only the active group and the connection total, a complete Sent page updates Sent while preserving a known Received count.

If refreshing the first page reveals more results, the active group's total is unknown. The tab clears that badge and preserves other known totals.

### The empty inbox can reveal nearby pins

Find agents nearby closes the Connected tab's empty state and zooms in on the current map center when pins are hidden by zoom.


### World shows the account mismatch

World shows account management when the current session does not match the profile’s cloud link. The recovery action opens the Hermes One account controls.


### The agent picker opens World settings

The row's edit action opens the agent's pet and location panel and preserves the current World agent. Saving uses the edited agent's ID. Closing the editor returns focus to the picker.

### Connections open from the map controls

The Connections icon loads the current agent's inbox on demand. Escape closes it and returns focus to the icon, and clicking the map closes it.

### The selected World agent persists

Switching the top-right avatar reloads the open inbox for the selected agent. Reopening World restores the selection from the owned-agent list.

Each dropdown option shows the corresponding agent's avatar alongside its label.

### My agents saves the selected pet

The My agents picker uses the saved choice or Hermes. A successful bundled or library pet update refreshes pins for the selected agent and leaves location sharing independent. A failed update preserves the previous choice.

A Petdex search result displays its artwork before the user opens its confirmation controls.

### Map navigation uses icon buttons

The location and globe actions share a lower-right control group with accessible icon names and hover or focus labels.
