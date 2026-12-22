import type { Map as MapLibre } from "maplibre-gl";
import type { FeatureCollection, Point } from "geojson";
import { afterEach, expect, it, vi, type Mock } from "vitest";
import type {
  WorldDensityCell,
  WorldLibraryPet,
  WorldPin,
} from "../../../../shared/world";
import { densityQuery } from "./worldDensity";
import { loadWorldPetFrame } from "./worldPetFrame";
import { attachWorldPins } from "./worldPins";

vi.mock("./worldPetFrame", () => ({ loadWorldPetFrame: vi.fn() }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type Listener = (event?: { point: [number, number] }) => void;

function createPinMap(view: { zoom: number; west: number }): {
  map: MapLibre;
  events: Map<string, Listener>;
  setData: Mock<(data: FeatureCollection<Point>) => void>;
  setDensity: Mock<(data: FeatureCollection<Point>) => void>;
} {
  vi.useFakeTimers();
  vi.stubGlobal(
    "Image",
    class {
      decode = vi.fn().mockResolvedValue(undefined);
    },
  );
  const events = new Map<string, Listener>();
  const setData = vi.fn<(data: FeatureCollection<Point>) => void>();
  const setDensity = vi.fn<(data: FeatureCollection<Point>) => void>();
  const map = {
    once: (type: string, callback: Listener) => events.set(type, callback),
    on: (type: string, callback: Listener) => events.set(type, callback),
    addImage: vi.fn(),
    addSource: vi.fn(),
    addLayer: vi.fn(),
    setPaintProperty: vi.fn(),
    getLayer: () => ({}),
    getSource: (source: string) => ({
      setData: source === "world-density" ? setDensity : setData,
    }),
    queryRenderedFeatures: () => setData.mock.lastCall?.[0].features ?? [],
    isMoving: () => false,
    getZoom: () => view.zoom,
    getBounds: () => ({
      getSouthWest: () => ({ lng: view.west, lat: -1 }),
      getNorthEast: () => ({ lng: 180.25, lat: 1 }),
    }),
  } as unknown as MapLibre;
  return { map, events, setData, setDensity };
}

// @lat: [[world-preview#Verification#Density grids follow the camera]]
it("refines full cells across the dateline and coarsens oversized views", () => {
  const globe = { step: 2.5, bounds: [-180, -90, 180, 90] };
  expect(densityQuery(3.99, [51, 24, 52, 25])).toEqual(globe);
  expect(densityQuery(4, [51, 24, 52, 25])).toEqual({
    step: 1,
    bounds: [48, 16, 56, 32],
  });
  expect(densityQuery(6, [51, 24, 52, 25])).toEqual({
    step: 0.25,
    bounds: [50, 22, 54, 26],
  });
  const seam = { step: 0.05, bounds: [179.2, -1.2, -179.6, 1.2] };
  expect(densityQuery(8, [179.45, -1, 180.25, 1])).toEqual(seam);
  expect(densityQuery(9.99, [179.45, -1, -179.75, 1])).toEqual(seam);
  expect(densityQuery(8, [-180.55, -1, -179.75, 1])).toEqual(seam);
  expect(densityQuery(8, [-10, -10, 10, 10]).step).toBe(0.25);
  expect(densityQuery(6, [-180, 85, 180, 90])).toEqual({
    step: 1,
    bounds: [-180, 80, 180, 90],
  });
  expect(densityQuery(6, [-185, -90, 185, 90])).toEqual(globe);
});

// @lat: [[world-preview#Verification#Density reuses recent counts]]
it("draws weighted cells below place names and reuses fresh grids until refresh or expiry", async () => {
  const view = { zoom: 2, west: 179.45 };
  const { map, events, setDensity, setData } = createPinMap(view);
  const load = vi.fn();
  const loadDensity = vi
    .fn()
    .mockResolvedValueOnce([{ longitude: 178.75, latitude: 1.25, count: 7 }])
    .mockResolvedValue([]);
  const layer = attachWorldPins(map, { load, loadDensity, select: vi.fn() });
  events.get("load")?.();
  await vi.runAllTimersAsync();
  expect(map.addLayer).toHaveBeenCalledWith(
    expect.objectContaining({
      id: "world-agent-heatmap",
      type: "heatmap",
      maxzoom: 10,
      paint: expect.objectContaining({
        "heatmap-weight": expect.arrayContaining([["get", "count"]]),
      }),
    }),
    "places",
  );
  expect(setDensity).toHaveBeenCalledWith({
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        geometry: { type: "Point", coordinates: [178.75, 1.25] },
        properties: { count: 7 },
      },
    ],
  });
  layer.setAppearance("light");
  expect(map.setPaintProperty).toHaveBeenCalledWith(
    "world-agent-heatmap",
    "heatmap-color",
    expect.arrayContaining([["heatmap-density"]]),
  );
  async function move(zoom: number): Promise<void> {
    events.get("movestart")?.();
    view.zoom = zoom;
    events.get("moveend")?.();
    await vi.runAllTimersAsync();
  }
  await move(3);
  expect(setDensity).toHaveBeenCalledOnce();
  await move(6);
  expect(setDensity.mock.lastCall?.[0].features).toEqual([]);
  await move(2);
  expect(setDensity.mock.lastCall?.[0].features[0].properties).toEqual({
    count: 7,
  });
  expect(loadDensity).toHaveBeenCalledTimes(2);
  layer.refresh();
  await vi.runAllTimersAsync();
  expect(loadDensity).toHaveBeenCalledTimes(3);
  expect(setDensity.mock.lastCall?.[0].features).toEqual([]);
  await move(6);
  expect(loadDensity).toHaveBeenCalledTimes(4);
  await vi.advanceTimersByTimeAsync(15_001);
  await move(6);
  expect(loadDensity).toHaveBeenCalledTimes(5);
  expect(load).not.toHaveBeenCalled();
  expect(setData).not.toHaveBeenCalled();
  layer.dispose();
});

// @lat: [[world-preview#Verification#Late counts cannot replace pins]]
it("coalesces moves during a density read and discards late replies at city zoom and on disposal", async () => {
  const view = { zoom: 4, west: 179.45 };
  const { map, events, setDensity } = createPinMap(view);
  const load = vi.fn().mockResolvedValue([]);
  let resolve!: (cells: WorldDensityCell[]) => void;
  const loadDensity = vi.fn(
    () =>
      new Promise<WorldDensityCell[]>((done) => {
        resolve = done;
      }),
  );
  const setDensityStatus = vi.fn();
  const layer = attachWorldPins(map, {
    load,
    loadDensity,
    select: vi.fn(),
    setDensityStatus,
  });
  events.get("load")?.();
  await vi.runAllTimersAsync();
  for (const zoom of [6, 8, 10]) {
    events.get("movestart")?.();
    view.zoom = zoom;
    events.get("moveend")?.();
    await vi.advanceTimersByTimeAsync(300);
  }
  expect(loadDensity).toHaveBeenCalledOnce();
  expect(load).not.toHaveBeenCalled();
  resolve([{ longitude: 179.5, latitude: 0.5, count: 1 }]);
  await vi.runAllTimersAsync();
  expect(load).toHaveBeenCalledOnce();
  events.get("movestart")?.();
  view.zoom = 4;
  events.get("moveend")?.();
  await vi.runAllTimersAsync();
  expect(loadDensity).toHaveBeenCalledTimes(2);
  layer.dispose();
  resolve([]);
  await vi.runAllTimersAsync();
  expect(setDensity).not.toHaveBeenCalled();
  expect(setDensityStatus).not.toHaveBeenCalled();
});

// @lat: [[world-preview#Verification#Viewport reads pause when zoomed out]]
it("queries settled city bounds once and drops a late result after zooming out", async () => {
  const view = { zoom: 8, west: 179.45 };
  const { map, events, setData } = createPinMap(view);
  const initial = {
    id: "one",
    name: "One",
    color: "#F35D41",
    petId: "fox",
    longitude: 179.75,
    latitude: 0,
  } satisfies WorldPin;
  let resolveLate!: (pins: WorldPin[]) => void;
  const load = vi
    .fn()
    .mockResolvedValueOnce([
      initial,
      { id: "legacy", name: "Legacy", longitude: 179.8, latitude: 0 },
    ])
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveLate = resolve;
        }),
    );
  const loadDensity = vi.fn().mockResolvedValue([]);
  const pinLayer = attachWorldPins(map, { load, loadDensity, select: vi.fn() });

  events.get("load")?.();
  await vi.runAllTimersAsync();
  expect(load).not.toHaveBeenCalled();
  expect(loadDensity).toHaveBeenCalledOnce();

  view.zoom = 12;
  events.get("moveend")?.();
  await vi.advanceTimersByTimeAsync(249);
  expect(load).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(load).toHaveBeenCalledWith({
    bounds: [179.45, -1, -179.75, 1],
    zoom: 12,
  });
  expect(setData).toHaveBeenCalledOnce();
  expect(setData).toHaveBeenLastCalledWith(
    expect.objectContaining({
      features: [
        expect.objectContaining({
          properties: {
            agentId: "one",
            name: "One",
            color: "#F35D41",
            petId: "fox",
          },
        }),
        expect.objectContaining({
          properties: {
            agentId: "legacy",
            name: "Legacy",
            color: "#8c5af7",
            petId: "hermes",
          },
        }),
      ],
    }),
  );
  expect(map.addImage).toHaveBeenCalledTimes(4);
  expect(map.addImage).toHaveBeenCalledWith("hermes", expect.any(Image), {
    pixelRatio: 2,
  });
  expect(map.addLayer).toHaveBeenCalledWith(
    expect.objectContaining({
      id: "world-agent-pins",
      minzoom: 10,
      layout: expect.objectContaining({
        "icon-image": [
          "coalesce",
          ["image", ["get", "petId"]],
          ["image", "hermes"],
        ],
        "text-field": ["get", "name"],
        "text-anchor": "bottom",
        "text-offset": [0, -1.9],
      }),
    }),
  );

  pinLayer.setAppearance("light");
  expect(map.setPaintProperty).toHaveBeenCalledWith(
    "world-agent-pins",
    "text-color",
    "#1c2430",
  );
  expect(map.setPaintProperty).toHaveBeenCalledWith(
    "world-agent-pin-colors",
    "circle-stroke-color",
    "#fff",
  );
  events.get("moveend")?.();
  await vi.runAllTimersAsync();
  expect(load).toHaveBeenCalledOnce();
  expect(setData).toHaveBeenCalledOnce();

  view.west -= 0.25;
  events.get("movestart")?.();
  events.get("moveend")?.();
  await vi.runAllTimersAsync();
  expect(load).toHaveBeenCalledTimes(2);

  view.zoom = 8;
  events.get("movestart")?.();
  events.get("moveend")?.();
  resolveLate([{ ...initial, name: "Late result" }]);
  await vi.runAllTimersAsync();
  expect(setData).toHaveBeenCalledTimes(2);
  expect(setData).toHaveBeenLastCalledWith({
    type: "FeatureCollection",
    features: [],
  });
  pinLayer.dispose();
});

// @lat: [[world-preview#Verification#Missing artwork keeps the selected pet identity]]
it("selects the Petdex identity under its fallback and retries missing artwork on refresh", async () => {
  const { map, events, setData } = createPinMap({ zoom: 12, west: 179.45 });
  const pet = {
    id: "petdex:test-pet",
    name: "Test pet",
    creator: null,
    spritesheetUrl: "https://assets.petdex.dev/pets/test-pet/sheet.webp",
  } satisfies WorldLibraryPet;
  const worldPetLibrary = vi.fn().mockResolvedValue({ pets: [pet] });
  vi.stubGlobal("hermesAPI", { worldPetLibrary });

  const frame = document.createElement("canvas");
  const imageData = { width: 80, height: 80 };
  Object.defineProperty(frame, "getContext", {
    value: () => ({ getImageData: () => imageData }),
  });
  vi.mocked(loadWorldPetFrame)
    .mockRejectedValueOnce(new Error("Image unavailable"))
    .mockResolvedValueOnce(frame);

  const load = vi.fn().mockResolvedValue([
    {
      id: "one",
      name: "One",
      petId: pet.id,
      longitude: 179.75,
      latitude: 0,
    } satisfies WorldPin,
  ]);
  const select = vi.fn();
  const pinLayer = attachWorldPins(map, { load, loadDensity: vi.fn(), select });

  events.get("load")?.();
  await vi.runAllTimersAsync();
  expect(map.addImage).not.toHaveBeenCalledWith(
    pet.id,
    expect.anything(),
    expect.anything(),
  );
  expect(setData).toHaveBeenCalledOnce();
  events.get("click")?.({ point: [12, 13] });
  expect(select).toHaveBeenCalledWith({
    anchor: [179.75, 0],
    agents: [expect.objectContaining({ id: "one", petId: pet.id })],
  });

  pinLayer.refresh();
  await vi.runAllTimersAsync();
  expect(worldPetLibrary).toHaveBeenCalledTimes(2);
  expect(map.addImage).toHaveBeenCalledWith(pet.id, imageData, {
    pixelRatio: 2,
  });
  expect(setData).toHaveBeenCalledTimes(2);

  pinLayer.refresh();
  await vi.runAllTimersAsync();
  expect(load).toHaveBeenCalledTimes(3);
  expect(worldPetLibrary).toHaveBeenCalledTimes(2);
  expect(setData).toHaveBeenCalledTimes(2);
  pinLayer.dispose();
});

// @lat: [[world-preview#Verification#Overlapping agents keep separate identities]]
it("lists every agent at a clicked pin even when rendered features have no id", () => {
  let click: ((event: { point: [number, number] }) => void) | undefined;
  const geometry = { type: "Point", coordinates: [103.85, 1.29] };
  const map = {
    once: vi.fn(),
    on: (type: string, callback: typeof click) => {
      if (type === "click") click = callback;
    },
    getLayer: vi.fn().mockReturnValue({}),
    queryRenderedFeatures: vi.fn().mockReturnValue([
      {
        geometry,
        properties: {
          agentId: "one",
          name: "One",
          petId: "fox",
          color: "#f35d41",
        },
      },
      { geometry, properties: { agentId: "two", name: "Two" } },
      {
        geometry,
        properties: {
          agentId: "one",
          name: "One",
          petId: "fox",
          color: "#f35d41",
        },
      },
    ]),
  } as unknown as MapLibre;
  const select = vi.fn();
  const pinLayer = attachWorldPins(map, {
    load: vi.fn(),
    loadDensity: vi.fn(),
    select,
  });

  click?.({ point: [12, 13] });

  expect(select).toHaveBeenCalledExactlyOnceWith({
    anchor: [103.85, 1.29],
    agents: [
      { id: "one", name: "One", petId: "fox", color: "#f35d41" },
      { id: "two", name: "Two", petId: "hermes" },
    ],
  });
  pinLayer.dispose();
});

// @lat: [[world-preview#Verification#Removed pins close the marker bubble]]
it("closes the selected agent bubble when a refresh removes its pin", async () => {
  const { map, events } = createPinMap({ zoom: 10, west: 179.45 });
  const selected: WorldPin = {
    id: "visible",
    name: "Atlas",
    longitude: 179.5,
    latitude: 0,
  };
  const load = vi.fn().mockResolvedValueOnce([selected]).mockResolvedValue([]);
  const select = vi.fn();
  const layer = attachWorldPins(map, {
    load,
    loadDensity: vi.fn(),
    select,
  });
  events.get("load")?.();
  await vi.runAllTimersAsync();
  events.get("click")?.({ point: [10, 10] });
  expect(select).toHaveBeenLastCalledWith(
    expect.objectContaining({
      agents: [expect.objectContaining({ id: "visible" })],
    }),
  );

  layer.refresh();
  await vi.runAllTimersAsync();
  expect(select).toHaveBeenLastCalledWith(null);
  layer.dispose();
});

it("prunes removed overlap choices without clearing the entire selection", async () => {
  const { map, events } = createPinMap({ zoom: 10, west: 179.45 });
  const atlas = { id: "atlas", name: "Atlas", longitude: 179.5, latitude: 0 };
  const nova = { ...atlas, id: "nova", name: "Nova" };
  const load = vi
    .fn()
    .mockResolvedValueOnce([atlas, nova])
    .mockResolvedValue([atlas]);
  const select = vi.fn();
  const pruneSelection = vi.fn();
  const layer = attachWorldPins(map, {
    load,
    loadDensity: vi.fn(),
    select,
    pruneSelection,
  });
  events.get("load")?.();
  await vi.runAllTimersAsync();
  events.get("click")?.({ point: [10, 10] });

  layer.refresh();
  await vi.runAllTimersAsync();
  expect(pruneSelection).toHaveBeenCalledExactlyOnceWith(["atlas"]);
  expect(select).toHaveBeenCalledOnce();
  layer.dispose();
});
