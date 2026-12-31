import {
  Map as MapLibre,
  Marker,
  Popup,
  type CameraOptions,
} from "maplibre-gl";
import type { ThemeAppearance } from "../../constants";
import {
  WORLD_PIN_MIN_ZOOM,
  type WorldCoordinates,
} from "../../../../shared/world";
import { attachWorldPins, type WorldPresenceOptions } from "./worldPins";
import type { WorldLocation } from "./worldLocation";
import { applyWorldMapPaint, worldMapStyles } from "./worldMapStyle";

interface WorldCamera {
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
}

const CAMERA_STORAGE_KEY = "hermes.world.camera.v1";
const ORBIT: WorldCamera = {
  center: [-10, 21],
  zoom: 1.6,
  pitch: 0,
  bearing: 0,
};

interface WorldMap {
  readonly hasSavedView: boolean;
  setVisible(visible: boolean): void;
  setAppearance(appearance: ThemeAppearance): void;
  flyToLocation(location: WorldLocation): void;
  flyHome(): void;
  zoomToAgents(): void;
  getCenter(): WorldCoordinates | undefined;
  refreshPins(): void;
  mountBubble(anchor: WorldCoordinates, element: HTMLElement): () => void;
}

function readSavedCamera(): WorldCamera | null {
  try {
    const value = JSON.parse(
      localStorage.getItem(CAMERA_STORAGE_KEY) ?? "null",
    ) as Partial<WorldCamera> | null;
    if (!Array.isArray(value?.center) || value.center.length !== 2) return null;
    const [longitude, latitude] = value.center;
    const { zoom, pitch, bearing } = value;
    if (
      !Number.isFinite(longitude) ||
      Math.abs(longitude) > 180 ||
      !Number.isFinite(latitude) ||
      Math.abs(latitude) > 90 ||
      typeof zoom !== "number" ||
      !Number.isFinite(zoom) ||
      zoom < -2 ||
      zoom > 22 ||
      typeof pitch !== "number" ||
      !Number.isFinite(pitch) ||
      pitch < 0 ||
      pitch > 65 ||
      typeof bearing !== "number" ||
      !Number.isFinite(bearing)
    ) {
      return null;
    }
    return { center: [longitude, latitude], zoom, pitch, bearing };
  } catch {
    return null;
  }
}

// @lat: [[world-preview#Rendering and tiles]]
export function createWorldMap(
  container: HTMLDivElement,
  presence?: WorldPresenceOptions,
  {
    persistView = true,
    appearance = "dark",
  }: { persistView?: boolean; appearance?: ThemeAppearance } = {},
): WorldMap {
  let map: MapLibre | undefined;
  let styleReady = false;
  let marker: Marker | undefined;
  let camera = readSavedCamera() ?? ORBIT;
  let location: WorldLocation | undefined;
  let pins: ReturnType<typeof attachWorldPins> | undefined;

  function rememberCamera(): void {
    if (!map) return;
    const center = map.getCenter().wrap();
    const next: WorldCamera = {
      center: [center.lng, center.lat],
      zoom: map.getZoom(),
      pitch: map.getPitch(),
      bearing: map.getBearing(),
    };
    const serialized = JSON.stringify(next);
    if (serialized === JSON.stringify(camera)) return;
    camera = next;
    if (!persistView) return;
    try {
      localStorage.setItem(CAMERA_STORAGE_KEY, serialized);
    } catch {
      // The open window can still restore its last camera from memory.
    }
  }

  function showLocation(): void {
    if (!map || !location) return;
    if (!marker) {
      const dot = document.createElement("div");
      dot.className = "world-location-dot";
      marker = new Marker({ element: dot });
    }
    marker.setLngLat(location.center).addTo(map);
  }

  function flyTo(target: CameraOptions): void {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      map?.jumpTo(target);
    } else {
      map?.flyTo({ ...target, duration: 1_600 });
    }
  }

  return {
    get hasSavedView(): boolean {
      return camera !== ORBIT;
    },
    setVisible(visible): void {
      if (visible && !map) {
        const initialAppearance = appearance;
        const instance = new MapLibre({
          ...camera,
          container,
          style: worldMapStyles[initialAppearance],
          attributionControl: false,
          maxPitch: 65,
          maxTileCacheSize: 80,
          pixelRatio: Math.min(window.devicePixelRatio, 1.5),
          fadeDuration: 0,
        });
        map = instance;
        instance.once("load", () => {
          if (map !== instance) return;
          styleReady = true;
          if (initialAppearance !== appearance)
            applyWorldMapPaint(instance, appearance);
        });
        instance.on("moveend", rememberCamera);
        window.addEventListener("pagehide", rememberCamera);
        if (presence) pins = attachWorldPins(instance, presence, appearance);
        showLocation();
      } else if (!visible && map) {
        rememberCamera();
        window.removeEventListener("pagehide", rememberCamera);
        marker?.remove();
        marker = undefined;
        pins?.dispose();
        pins = undefined;
        map.remove();
        map = undefined;
        styleReady = false;
      }
    },
    setAppearance(next): void {
      if (next === appearance) return;
      appearance = next;
      if (map && styleReady) applyWorldMapPaint(map, next);
      pins?.setAppearance(next);
    },
    flyToLocation(next): void {
      if (!map) return;
      location = next;
      showLocation();
      const zoom = Math.max(
        4,
        Math.min(15.6, 16.1 - Math.log2(Math.max(100, next.accuracy) / 100)),
      );
      flyTo({
        center: next.center,
        zoom,
        pitch: zoom >= 14 ? 51 : 25,
        bearing: 0,
      });
    },
    getCenter(): WorldCoordinates | undefined {
      const center = map?.getCenter().wrap();
      return center ? [center.lng, center.lat] : undefined;
    },
    refreshPins(): void {
      pins?.refresh();
    },
    mountBubble(anchor, element): () => void {
      if (!map) return () => {};
      const popup = new Popup({
        className: "world-agent-popup",
        closeButton: false,
        closeOnClick: false,
        focusAfterOpen: false,
        maxWidth: "none",
        offset: 23,
        padding: { top: 12, right: 12, bottom: 12, left: 12 },
        subpixelPositioning: true,
      })
        .setDOMContent(element)
        .setLngLat(anchor)
        .addTo(map);
      const resize = new ResizeObserver(() => popup.setOffset(23));
      resize.observe(element);
      return () => {
        resize.disconnect();
        popup.remove();
      };
    },
    flyHome(): void {
      flyTo(ORBIT);
    },
    zoomToAgents(): void {
      if (map && map.getZoom() < WORLD_PIN_MIN_ZOOM) {
        flyTo({ zoom: WORLD_PIN_MIN_ZOOM + 1 });
      }
    },
  };
}
