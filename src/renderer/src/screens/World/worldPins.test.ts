import type { Map as MapLibre } from "maplibre-gl";
import type { FeatureCollection, Point } from "geojson";
import { afterEach, expect, it, vi, type Mock } from "vitest";
import type { WorldLibraryPet, WorldPin } from "../../../../shared/world";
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
  const map = {
    once: (type: string, callback: Listener) => events.set(type, callback),
    on: (type: string, callback: Listener) => events.set(type, callback),
    addImage: vi.fn(),
    addSource: vi.fn(),
    addLayer: vi.fn(),
    setPaintProperty: vi.fn(),
    getLayer: () => ({}),
    getSource: () => ({ setData }),
    queryRenderedFeatures: () => setData.mock.lastCall?.[0].features ?? [],
    isMoving: () => false,
    getZoom: () => view.zoom,
    getBounds: () => ({
      getSouthWest: () => ({ lng: view.west, lat: -1 }),
      getNorthEast: () => ({ lng: 180.25, lat: 1 }),
    }),
  } as unknown as MapLibre;
  return { map, events, setData };
}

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
  const pinLayer = attachWorldPins(map, { load, select: vi.fn() });

  events.get("load")?.();
  await vi.runAllTimersAsync();
  expect(load).not.toHaveBeenCalled();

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
  const pinLayer = attachWorldPins(map, { load, select });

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
  const pinLayer = attachWorldPins(map, { load: vi.fn(), select });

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
