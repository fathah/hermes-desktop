import type { FeatureCollection, Point } from "geojson";
import type {
  ExpressionSpecification,
  GeoJSONSource,
  Map as MapLibre,
} from "maplibre-gl";
import type { ThemeAppearance } from "../../constants";
import {
  WORLD_DENSITY_MAX_CELLS,
  WORLD_DENSITY_STEPS,
  WORLD_PIN_MIN_ZOOM,
  type WorldBounds,
  type WorldDensityCell,
  type WorldDensityQuery,
} from "../../../../shared/world";

const SOURCE = "world-density";
const LAYER = "world-agent-heatmap";
const CACHE_MS = 15_000;
const CACHE_SIZE = 6;

// @lat: [[world-preview#Density levels]]
export function densityQuery(
  zoom: number,
  [west, south, east, north]: WorldBounds,
): WorldDensityQuery {
  // Snap outwards in blocks of eight cells so nearby views share a request.
  // Work in integer cell indices until the final conversion to degrees.
  const level = zoom >= 8 ? 3 : zoom >= 6 ? 2 : zoom >= 4 ? 1 : 0;
  for (let i = level; i > 0; i--) {
    const step = WORLD_DENSITY_STEPS[i];
    const scale = 1 / step;
    const lower = (n: number): number => Math.floor((n * scale - 1) / 8) * 8;
    const upper = (n: number): number => Math.ceil((n * scale + 1) / 8) * 8;
    const left = lower(west);
    const right = upper(east < west ? east + 360 : east);
    const bottom = Math.max(-90 * scale, lower(south));
    const top = Math.min(90 * scale, upper(north));
    const width = Math.min(360 * scale, right - left);
    // A high pitch, very wide window or a visible pole can span many cells.
    if (width * (top - bottom) > WORLD_DENSITY_MAX_CELLS) continue;
    const wrap = (n: number): number =>
      n - Math.floor((n + 180 * scale) / (360 * scale)) * 360 * scale;
    const full = width === 360 * scale;
    return {
      step,
      bounds: [
        full ? -180 : wrap(left) / scale,
        bottom / scale,
        full ? 180 : (wrap(right - 1) + 1) / scale,
        top / scale,
      ],
    };
  }
  // The entire globe fits in 10,368 cells and can rotate without reloading.
  return { step: WORLD_DENSITY_STEPS[0], bounds: [-180, -90, 180, 90] };
}

export const worldDensityColors = {
  dark: ["#39c8ff", "#42e5b2", "#ffda60", "#ff813d", "#ff405d"],
  light: ["#2361da", "#04a988", "#ffc239", "#fa672b", "#e32950"],
} as const;

function densityRamp(appearance: ThemeAppearance): ExpressionSpecification {
  const colors = worldDensityColors[appearance];
  return [
    "interpolate",
    ["linear"],
    ["heatmap-density"],
    0,
    "rgba(0,0,0,0)",
    0.055,
    appearance === "dark" ? "rgba(38,133,255,0.42)" : "rgba(72,69,226,0.36)",
    0.2,
    colors[0],
    0.39,
    colors[1],
    0.59,
    colors[2],
    0.79,
    colors[3],
    1,
    colors[4],
  ];
}

export type DensityStatus = "visible" | "empty" | null;

// @lat: [[world-preview#Agent heatmap]]
export class WorldDensity {
  private readonly cache = new Map<
    string,
    { expires: number; cells: WorldDensityCell[] }
  >();
  private rendered: WorldDensityCell[] | null = null;

  constructor(
    private readonly map: MapLibre,
    appearance: ThemeAppearance,
    private readonly setStatus?: (status: DensityStatus) => void,
  ) {
    map.addSource(SOURCE, {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });
    map.addLayer(
      {
        id: LAYER,
        type: "heatmap",
        source: SOURCE,
        maxzoom: WORLD_PIN_MIN_ZOOM,
        paint: {
          // A single shared agent gets a visible cool halo. Compress dense cells
          // so a busy city still has a gradient when nearby kernels overlap.
          "heatmap-weight": [
            "interpolate",
            ["linear"],
            ["get", "count"],
            1,
            0.55,
            5,
            1.2,
            25,
            2.1,
            100,
            3.2,
          ],
          "heatmap-radius": [
            "interpolate",
            ["linear"],
            ["zoom"],
            0,
            26,
            5,
            36,
            10,
            46,
          ],
          "heatmap-color": densityRamp(appearance),
          "heatmap-opacity": 0.9,
        },
      },
      "places",
    );
  }

  setAppearance(appearance: ThemeAppearance): void {
    this.map.setPaintProperty(LAYER, "heatmap-color", densityRamp(appearance));
  }

  invalidate(): void {
    this.cache.clear();
  }

  restore(key: string): boolean {
    const entry = this.cache.get(key);
    if (!entry || entry.expires <= Date.now()) return false;
    this.show(entry.cells);
    return true;
  }

  update(key: string, cells: WorldDensityCell[]): void {
    this.cache.delete(key);
    if (this.cache.size >= CACHE_SIZE) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, { expires: Date.now() + CACHE_MS, cells });
    this.show(cells);
  }

  hide(): void {
    this.show(null);
  }

  private show(cells: WorldDensityCell[] | null): void {
    if (this.rendered === cells) return;
    this.rendered = cells;
    this.setStatus?.(
      cells === null ? null : cells.length ? "visible" : "empty",
    );
    const data: FeatureCollection<Point> = {
      type: "FeatureCollection",
      features: (cells ?? []).map(({ longitude, latitude, count }) => ({
        type: "Feature",
        properties: { count },
        geometry: { type: "Point", coordinates: [longitude, latitude] },
      })),
    };
    this.map.getSource<GeoJSONSource>(SOURCE)?.setData(data);
  }
}
