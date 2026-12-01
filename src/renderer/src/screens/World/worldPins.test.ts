import type { Map as MapLibre } from "maplibre-gl";
import { afterEach, expect, it, vi } from "vitest";
import type { WorldPin } from "../../../../shared/world";
import { attachWorldPins } from "./worldPins";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// @lat: [[world-preview#Verification#Viewport reads pause when zoomed out]]
it("queries settled city bounds once and drops a late result after zooming out", async () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "Image",
    class {
      decode = vi.fn().mockResolvedValue(undefined);
    },
  );
  let zoom = 8;
  let west = 179.45;
  const events = new Map<string, () => void>();
  const setData = vi.fn();
  const map = {
    once: (type: string, callback: () => void) => events.set(type, callback),
    on: (type: string, callback: () => void) => events.set(type, callback),
    addImage: vi.fn(),
    addSource: vi.fn(),
    addLayer: vi.fn(),
    setPaintProperty: vi.fn(),
    getSource: () => ({ setData }),
    isMoving: () => false,
    getZoom: () => zoom,
    getBounds: () => ({
      getSouthWest: () => ({ lng: west, lat: -1 }),
      getNorthEast: () => ({ lng: 180.25, lat: 1 }),
    }),
  } as unknown as MapLibre;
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

  zoom = 12;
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

  west -= 0.25;
  events.get("movestart")?.();
  events.get("moveend")?.();
  await vi.runAllTimersAsync();
  expect(load).toHaveBeenCalledTimes(2);

  zoom = 8;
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
