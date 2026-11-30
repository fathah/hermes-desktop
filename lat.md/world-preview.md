# World globe preview

World is a desktop preview of a 3D Earth with an orbit view and a fly-in to New York. The base globe loads locally, and configured city detail streams directly from Cesium ion.

## Desktop preview

The sidebar opens World in development and in builds with `VITE_WORLD_PREVIEW=true`. Its lazy renderer chunk follows the retained pane lifecycle in [[main-process#Deferred Office loading]].

[[src/renderer/src/screens/Layout/Layout.tsx#Layout]] opens the screen on its first visit. The screen creates the globe when both the World pane and app document are visible. The toolbar sends camera commands directly to the engine. React state tracks initialization and failure. Camera motion and tile arrivals stay within Cesium.

## Rendering and tiles

The Cesium widget uses explicit rendering with a frozen clock. It stops its default update loop while hidden and resumes the same widget when shown again.

The visible widget can continue engine updates while the scene is settled. Explicit rendering suppresses GPU draws until the camera, scene, or canvas changes. Hiding World also stops engine updates and retains the camera.

Local imagery comes from the engine's Natural Earth II tile assets. [[electron.vite.config.ts]] copies the Cesium assets, workers, and third-party resources under the renderer's `cesium/` directory for development and preview builds. The asset URL resolves relative to the renderer entry. The desktop response policy in [[src/main/app/start.ts#startMainProcess]] and the renderer page both allow same-origin and blob workers for Cesium. The renderer page explicitly allows the Cesium ion API and asset hosts.

Preview builds can include an asset-read Cesium ion token via `VITE_WORLD_CESIUM_ION_TOKEN`. Treat it as a public client token scoped to World Terrain and OSM Buildings. [[src/renderer/src/screens/World/worldGlobe.ts#createWorldGlobe]] loads remote detail below 150 km camera altitude and restores the local globe at 220 km. The buildings tileset has a 128 MiB cache plus up to 64 MiB of overflow. A provider request already in progress can finish after the tab hides.

## Verification

The renderer tests mount the World screen with a synthetic Cesium boundary. Native GPU timing and tile-provider rendering require a packaged preview on representative hardware.

### The hidden tab owns no running globe

The document and pane must both be visible to start the rendering loop. Hiding the pane cancels flights, leaving and returning reuses the widget, and unmount destroys it.

### Camera controls use the retained scene

New York and globe controls target their predefined positions without replacing the widget. Reduced-motion users switch camera views immediately.

### Remote detail begins at city scale

A configured preview asks for remote terrain and buildings after reaching a visible city's camera altitude. Opening World in orbit and moving a hidden camera make no remote asset requests.
