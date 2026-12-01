import type { Map as MapLibre, StyleSpecification } from "maplibre-gl";
import type { ThemeAppearance } from "../../constants";

const source = "world";
const labelFont = ["Noto Sans Regular"];

const palettes = {
  light: {
    land: "#e4ebda",
    greenery: "#bfdac3",
    parks: "#aed0b2",
    water: "#a0ccdf",
    highways: "#eabf97",
    streets: "#fcfaf0",
    lowBuildings: "#c6cbe6",
    midBuildings: "#a8b8e1",
    tallBuildings: "#897ebd",
    places: "#334c5a",
    placeHalo: "#f1f5eb",
    streetNames: "#3e575c",
    streetHalo: "#f5f6ee",
  },
  dark: {
    land: "#1a2330",
    greenery: "#203335",
    parks: "#25403e",
    water: "#0f1c2c",
    highways: "#856d53",
    streets: "#3c485b",
    lowBuildings: "#354960",
    midBuildings: "#495d7e",
    tallBuildings: "#5d6b96",
    places: "#d3e0ee",
    placeHalo: "#182331",
    streetNames: "#aabacf",
    streetHalo: "#192535",
  },
};

function createWorldMapStyle(appearance: ThemeAppearance): StyleSpecification {
  const palette = palettes[appearance];
  return {
    version: 8,
    projection: { type: "globe" },
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    sources: {
      [source]: {
        type: "vector",
        url: "https://tiles.openfreemap.org/planet",
      },
    },
    layers: [
      {
        id: "land",
        type: "background",
        paint: { "background-color": palette.land },
      },
      {
        id: "greenery",
        type: "fill",
        source,
        "source-layer": "landcover",
        filter: ["in", ["get", "class"], ["literal", ["wood", "grass"]]],
        paint: { "fill-color": palette.greenery },
      },
      {
        id: "parks",
        type: "fill",
        source,
        "source-layer": "park",
        minzoom: 9,
        paint: { "fill-color": palette.parks },
      },
      {
        id: "water",
        type: "fill",
        source,
        "source-layer": "water",
        paint: { "fill-color": palette.water },
      },
      {
        id: "streets",
        type: "line",
        source,
        "source-layer": "transportation",
        minzoom: 5,
        filter: [
          "in",
          ["get", "class"],
          [
            "literal",
            [
              "motorway",
              "trunk",
              "primary",
              "secondary",
              "tertiary",
              "minor",
              "service",
            ],
          ],
        ],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": [
            "match",
            ["get", "class"],
            ["motorway", "trunk"],
            palette.highways,
            palette.streets,
          ],
          "line-width": [
            "interpolate",
            ["linear"],
            ["zoom"],
            5,
            0.45,
            12,
            1.2,
            16,
            4,
            20,
            13,
          ],
        },
      },
      {
        id: "buildings",
        type: "fill-extrusion",
        source,
        "source-layer": "building",
        minzoom: 14,
        filter: ["!=", ["get", "hide_3d"], true],
        paint: {
          "fill-extrusion-color": [
            "interpolate",
            ["linear"],
            ["to-number", ["get", "render_height"], 8],
            6,
            palette.lowBuildings,
            45,
            palette.midBuildings,
            150,
            palette.tallBuildings,
          ],
          "fill-extrusion-height": ["to-number", ["get", "render_height"], 8],
          "fill-extrusion-base": ["to-number", ["get", "render_min_height"], 0],
          "fill-extrusion-vertical-gradient": true,
        },
      },
      {
        id: "places",
        type: "symbol",
        source,
        "source-layer": "place",
        minzoom: 2.5,
        filter: [
          "in",
          ["get", "class"],
          ["literal", ["country", "city", "town"]],
        ],
        layout: {
          "text-field": [
            "coalesce",
            ["get", "name"],
            ["get", "name:latin"],
            "",
          ],
          "text-font": labelFont,
          "text-size": ["interpolate", ["linear"], ["zoom"], 2.5, 10, 13, 14],
        },
        paint: {
          "text-color": palette.places,
          "text-halo-color": palette.placeHalo,
          "text-halo-width": 1.2,
        },
      },
      {
        id: "street-names",
        type: "symbol",
        source,
        "source-layer": "transportation_name",
        minzoom: 15,
        layout: {
          "symbol-placement": "line",
          "text-field": [
            "coalesce",
            ["get", "name"],
            ["get", "name:latin"],
            "",
          ],
          "text-font": labelFont,
          "text-size": 11,
        },
        paint: {
          "text-color": palette.streetNames,
          "text-halo-color": palette.streetHalo,
          "text-halo-width": 1,
        },
      },
    ],
  };
}

export const worldMapStyles = {
  light: createWorldMapStyle("light"),
  dark: createWorldMapStyle("dark"),
};

export function applyWorldMapPaint(
  map: MapLibre,
  appearance: ThemeAppearance,
): void {
  for (const layer of worldMapStyles[appearance].layers) {
    if (!("paint" in layer) || !layer.paint) continue;
    for (const [property, color] of Object.entries(layer.paint)) {
      if (property.endsWith("-color"))
        map.setPaintProperty(layer.id, property, color);
    }
  }
}
