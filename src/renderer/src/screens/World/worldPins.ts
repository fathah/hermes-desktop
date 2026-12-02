import type { GeoJSONSource, Map as MapLibre } from "maplibre-gl";
import type { FeatureCollection, Point } from "geojson";
import type { ThemeAppearance } from "../../constants";
import {
  DEFAULT_WORLD_PET,
  isWorldLibraryPetId,
  isWorldPetId,
  WORLD_PET_IDS,
  WORLD_PIN_MIN_ZOOM,
  type WorldBounds,
  type WorldCoordinates,
  type WorldLibraryPetId,
  type WorldPin,
  type WorldPinIdentity,
  type WorldViewport,
} from "../../../../shared/world";

import { loadWorldPetFrame } from "./worldPetFrame";
import { worldPetSprites } from "./worldPetSprites";

const SOURCE = "world-agents";
const WORLD_PIN_LAYER = "world-agent-pins";
const WORLD_PIN_COLORS = "world-agent-pin-colors";
const DEFAULT_PIN_COLOR = "#8c5af7";
const PET_PIXEL_RATIO = 2;
const pinPaint = {
  light: {
    "text-color": "#1c2430",
    "text-halo-color": "#fff",
  },
  dark: {
    "text-color": "#f0f5fd",
    "text-halo-color": "#101923",
  },
};

const pinOutline = { light: "#fff", dark: "#c9d5e3" };

export interface WorldPinSelection {
  agents: WorldPinIdentity[];
  anchor: WorldCoordinates;
}

export interface WorldPresenceOptions {
  load: (viewport: WorldViewport) => Promise<WorldPin[]>;
  select: (selection: WorldPinSelection | null) => void;
  setLoadError?: (failed: boolean) => void;
}

function getViewport(map: MapLibre): WorldViewport | null {
  const zoom = map.getZoom();
  if (zoom < WORLD_PIN_MIN_ZOOM) return null;
  const { lng: rawWest, lat: rawSouth } = map.getBounds().getSouthWest();
  const { lng: rawEast, lat: rawNorth } = map.getBounds().getNorthEast();
  const west = Math.floor(rawWest * 100) / 100;
  const east = Math.ceil(rawEast * 100) / 100;
  const south = Math.max(-90, Math.floor(rawSouth * 100) / 100);
  const north = Math.min(90, Math.ceil(rawNorth * 100) / 100);
  if (
    east - west > 15 ||
    north - south > 15 ||
    east <= west ||
    north <= south
  ) {
    return null;
  }
  const wrap = (longitude: number): number =>
    longitude >= -180 && longitude < 180
      ? longitude
      : ((((longitude + 180) % 360) + 360) % 360) - 180;
  const bounds: WorldBounds = [wrap(west), south, wrap(east), north];
  return { bounds, zoom: Math.floor(zoom) };
}

// @lat: [[world-preview#Agent pins]]
export function attachWorldPins(
  map: MapLibre,
  options: WorldPresenceOptions,
  appearance: ThemeAppearance = "dark",
): {
  refresh: () => void;
  dispose: () => void;
  setAppearance: (next: ThemeAppearance) => void;
} {
  let generation = 0;
  let disposed = false;
  let ready = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let requested = "";
  let inFlight = false;
  let pending = false;
  let rendered = "";
  let libraryLoad: AbortController | undefined;

  const libraryImages = new Set<WorldLibraryPetId>();

  function replacePins(pins: WorldPin[]): void {
    const signature = JSON.stringify(pins);
    const visiblePets = new Set(
      pins.map(({ petId }) => petId).filter(isWorldLibraryPetId),
    );
    if (rendered !== signature) {
      rendered = signature;
      libraryLoad?.abort();
      libraryLoad = undefined;
      for (const id of libraryImages) {
        if (visiblePets.has(id)) continue;
        map.removeImage(id);
        libraryImages.delete(id);
      }
      drawPins(pins);
    }

    if (libraryLoad) return;
    const missing = [...visiblePets].filter((id) => !libraryImages.has(id));
    if (!missing.length) return;
    const controller = new AbortController();
    libraryLoad = controller;
    void loadLibraryImages(missing, pins, controller.signal).finally(() => {
      if (libraryLoad === controller) libraryLoad = undefined;
    });
  }

  async function loadLibraryImages(
    ids: WorldLibraryPetId[],
    pins: WorldPin[],
    signal: AbortSignal,
  ): Promise<void> {
    if (!window.hermesAPI.worldPetLibrary) return;
    for (let start = 0; !signal.aborted && start < ids.length; start += 32) {
      const { pets } = await window.hermesAPI
        .worldPetLibrary({
          ids: ids.slice(start, start + 32),
        })
        .catch(() => ({ pets: [] }));
      for (let index = 0; !signal.aborted && index < pets.length; index += 4) {
        const images = await Promise.allSettled(
          pets.slice(index, index + 4).map(async (pet) => {
            const frame = await loadWorldPetFrame(pet);
            const image = frame
              .getContext("2d")
              ?.getImageData(0, 0, frame.width, frame.height);
            return { id: pet.id, image };
          }),
        );
        if (signal.aborted) return;
        let updated = false;
        for (const result of images) {
          if (result.status !== "fulfilled") continue;
          const { id, image } = result.value;
          if (image && !libraryImages.has(id)) {
            map.addImage(id, image, { pixelRatio: PET_PIXEL_RATIO });
            libraryImages.add(id);
            updated = true;
          }
        }
        if (updated) drawPins(pins);
      }
    }
  }

  function drawPins(pins: WorldPin[]): void {
    const features: FeatureCollection<Point> = {
      type: "FeatureCollection",
      features: pins.map(({ id, name, color, longitude, latitude, petId }) => ({
        type: "Feature",
        id,
        properties: {
          name,
          agentId: id,
          petId: isWorldPetId(petId) ? petId : DEFAULT_WORLD_PET,
          color:
            typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)
              ? color
              : DEFAULT_PIN_COLOR,
        },
        geometry: { type: "Point", coordinates: [longitude, latitude] },
      })),
    };
    map.getSource<GeoJSONSource>(SOURCE)?.setData(features);
  }

  function queue(force = false): void {
    if (disposed || !ready) return;
    if (force) {
      requested = "";
      generation++;
    }
    if (map.isMoving()) return;
    clearTimeout(timer);
    const next = getViewport(map);
    if (!next) {
      options.setLoadError?.(false);
      if (map.getZoom() < WORLD_PIN_MIN_ZOOM && rendered !== "[]")
        options.select(null);
      generation++;
      requested = "";
      pending = false;
      replacePins([]);
      return;
    }
    timer = setTimeout(() => {
      const key = next.bounds.join(",");
      if (key === requested) return;
      if (inFlight) {
        pending = true;
        return;
      }
      requested = key;
      inFlight = true;
      const id = generation;
      options.setLoadError?.(false);
      void options
        .load(next)
        .then((pins) => {
          if (!disposed && id === generation && !pending) replacePins(pins);
        })
        .catch(() => {
          if (requested === key) requested = "";
          if (!disposed && id === generation && !pending)
            options.setLoadError?.(true);
        })
        .finally(() => {
          inFlight = false;
          if (pending) {
            pending = false;
            queue();
          }
        });
    }, 250);
  }

  async function initialize(): Promise<void> {
    const sprites = await Promise.allSettled(
      WORLD_PET_IDS.map(async (id) => {
        const image = new Image();
        image.src = worldPetSprites[id];
        await image.decode();
        return { id, image };
      }),
    );
    if (disposed) return;
    for (const sprite of sprites) {
      if (sprite.status === "fulfilled") {
        const { id, image } = sprite.value;
        map.addImage(id, image, { pixelRatio: PET_PIXEL_RATIO });
      }
    }
    map.addSource(SOURCE, {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });
    map.addLayer({
      id: WORLD_PIN_COLORS,
      type: "circle",
      source: SOURCE,
      minzoom: WORLD_PIN_MIN_ZOOM,
      paint: {
        "circle-color": ["to-color", ["get", "color"], DEFAULT_PIN_COLOR],
        "circle-radius": 3.5,
        "circle-stroke-width": 1.25,
        "circle-stroke-color": pinOutline[appearance],
        "circle-pitch-alignment": "viewport",
        "circle-translate": [0, 19],
        "circle-translate-anchor": "viewport",
      },
    });
    map.addLayer({
      id: WORLD_PIN_LAYER,
      type: "symbol",
      source: SOURCE,
      minzoom: WORLD_PIN_MIN_ZOOM,
      layout: {
        "icon-image": [
          "coalesce",
          ["image", ["get", "petId"]],
          ["image", DEFAULT_WORLD_PET],
        ],
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
        "icon-pitch-alignment": "viewport",
        "icon-rotation-alignment": "viewport",
        "text-field": ["get", "name"],
        "text-font": ["Noto Sans Regular"],
        "text-size": 12,
        "text-anchor": "bottom",
        "text-offset": [0, -1.9],
        "text-optional": true,
      },
      paint: {
        ...pinPaint[appearance],
        "text-halo-width": 1.6,
      },
    });
    rendered = "[]";
    ready = true;
    queue();
  }

  map.once("load", () => void initialize());
  map.on("movestart", () => {
    clearTimeout(timer);
    options.setLoadError?.(false);
    generation++;
    pending = false;
    if (inFlight) requested = "";
  });
  map.on("moveend", () => queue());
  map.on("click", (event) => {
    if (!map.getLayer(WORLD_PIN_LAYER)) return;
    const features = map.queryRenderedFeatures(event.point, {
      layers: [WORLD_PIN_LAYER, WORLD_PIN_COLORS],
    });
    const agents = new Map<string, WorldPinIdentity>();
    let anchor: WorldCoordinates | undefined;
    for (const { properties, geometry } of features) {
      if (geometry.type !== "Point" || typeof properties.agentId !== "string")
        continue;
      const [lng, lat] = geometry.coordinates;
      anchor ??= [lng, lat];
      const { agentId: id, name, color, petId } = properties;
      agents.set(id, {
        id,
        name: String(name),
        color,
        petId: isWorldPetId(petId) ? petId : DEFAULT_WORLD_PET,
      });
    }
    options.select(anchor ? { agents: [...agents.values()], anchor } : null);
  });
  return {
    refresh: () => queue(true),
    setAppearance(next) {
      if (next === appearance) return;
      appearance = next;
      if (!ready || disposed) return;
      for (const [property, color] of Object.entries(pinPaint[next])) {
        map.setPaintProperty(WORLD_PIN_LAYER, property, color);
      }
      map.setPaintProperty(
        WORLD_PIN_COLORS,
        "circle-stroke-color",
        pinOutline[next],
      );
    },
    dispose() {
      disposed = true;
      clearTimeout(timer);
      libraryLoad?.abort();
    },
  };
}
