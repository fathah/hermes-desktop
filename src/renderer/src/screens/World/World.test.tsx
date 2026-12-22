import { StrictMode } from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ThemeProvider, useTheme } from "../../components/ThemeProvider";
import World from "./World";

const mapEngine = vi.hoisted(() => ({
  create: vi.fn(),
  remove: vi.fn(),
  flyTo: vi.fn(),
  jumpTo: vi.fn(),
  markerAt: vi.fn(),
  removeMarker: vi.fn(),
  setPaintProperty: vi.fn(),
  once: vi.fn<(type: string, listener: () => void) => void>(),
  on: vi.fn<(type: string, listener: () => void) => void>(),
  center: { lng: 77, lat: 13 },
  zoom: 13,
  pitch: 25,
  bearing: 5,
}));

vi.mock("maplibre-gl", () => ({
  Map: class {
    constructor(options: unknown) {
      mapEngine.create(options);
    }
    remove = mapEngine.remove;
    flyTo = mapEngine.flyTo;
    jumpTo = mapEngine.jumpTo;
    on = mapEngine.on;
    once = mapEngine.once;
    setPaintProperty = mapEngine.setPaintProperty;
    addImage = vi.fn();
    addSource = vi.fn();
    addLayer = vi.fn();
    getSource = vi.fn(() => ({ setData: vi.fn() }));
    isMoving = (): boolean => false;
    getBounds = vi.fn(() => ({
      getSouthWest: () => ({ lng: 76, lat: 12 }),
      getNorthEast: () => ({ lng: 78, lat: 14 }),
    }));
    getCenter = (): { wrap: () => typeof mapEngine.center } => ({
      wrap: () => mapEngine.center,
    });
    getZoom = (): number => mapEngine.zoom;
    getPitch = (): number => mapEngine.pitch;
    getBearing = (): number => mapEngine.bearing;
  },
  Marker: class {
    setLngLat(center: [number, number]): this {
      mapEngine.markerAt(center);
      return this;
    }
    addTo(): this {
      return this;
    }
    remove = mapEngine.removeMarker;
  },
}));

vi.mock("../../components/useI18n", () => ({
  useI18n: () => ({
    t: (key: string, options?: { name: string }) =>
      key === "navigation.worldAgents.edit" ? `Edit ${options?.name}` : key,
  }),
}));

const coordinates = {
  longitude: 103.845,
  latitude: 1.3,
  accuracy: 40,
  altitude: null,
  altitudeAccuracy: null,
  heading: null,
  speed: null,
  toJSON: () => ({}),
};
const position: GeolocationPosition = {
  coords: coordinates,
  timestamp: 12345,
  toJSON: () => ({}),
};
const getCurrentPosition =
  vi.fn<(success: PositionCallback, error: PositionErrorCallback) => void>();
const query = vi.fn<() => Promise<{ state: PermissionState }>>();
const deviceFailure: GeolocationPositionError = {
  code: 2,
  message: "Position unavailable",
  PERMISSION_DENIED: 1,
  POSITION_UNAVAILABLE: 2,
  TIMEOUT: 3,
};
let documentVisibility: DocumentVisibilityState;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mapEngine.center = { lng: 77, lat: 13 };
  mapEngine.zoom = 13;
  mapEngine.pitch = 25;
  mapEngine.bearing = 5;
  documentVisibility = "visible";
  query.mockResolvedValue({ state: "prompt" });
  getCurrentPosition.mockImplementation((success) => success(position));
  vi.spyOn(document, "visibilityState", "get").mockImplementation(
    () => documentVisibility,
  );
  vi.stubGlobal("navigator", {
    geolocation: { getCurrentPosition },
    permissions: { query },
  });
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setDocumentVisibility(visibility: DocumentVisibilityState): void {
  documentVisibility = visibility;
  act(() => document.dispatchEvent(new Event("visibilitychange")));
}

function clickLocation(): void {
  fireEvent.click(
    screen.getByRole("button", { name: "navigation.worldMap.myLocation" }),
  );
}

async function loadCommunityMap(): Promise<void> {
  vi.stubGlobal(
    "Image",
    class {
      decode = vi.fn().mockResolvedValue(undefined);
    },
  );
  render(<World visible manageAgents />);
  await act(async () => {
    for (const [type, callback] of mapEngine.once.mock.calls) {
      if (type === "load") callback();
    }
  });
}

// @lat: [[world-preview#Verification#Density legend follows the map]]
it("labels populated density and removes the scale at city zoom", async () => {
  mapEngine.zoom = 4;
  const worldPins = vi.fn().mockResolvedValue([]);
  vi.stubGlobal("hermesAPI", {
    worldPins,
    worldDensity: vi
      .fn()
      .mockResolvedValue([{ longitude: 77.5, latitude: 13.5, count: 4 }]),
    worldOwnAgents: vi.fn().mockResolvedValue([]),
  });
  await loadCommunityMap();

  const legend = await screen.findByRole("status");
  expect(legend).toHaveTextContent("navigation.worldMap.density");
  expect(
    within(legend).getByRole("img", {
      name: "navigation.worldMap.densityScale",
    }),
  ).toBeVisible();
  expect(worldPins).not.toHaveBeenCalled();

  act(() => {
    mapEngine.zoom = 10;
    for (const [type, callback] of mapEngine.on.mock.calls) {
      if (type === "moveend") callback();
    }
  });
  await waitFor(() => expect(worldPins).toHaveBeenCalledOnce());
  expect(legend).not.toBeInTheDocument();
});

// @lat: [[world-preview#Verification#Density requests can retry]]
it("retries the same density area and clears an empty result on hide", async () => {
  mapEngine.zoom = 2;
  const worldDensity = vi
    .fn()
    .mockRejectedValueOnce(new Error("Request timed out"))
    .mockResolvedValueOnce([]);
  const worldPins = vi.fn();
  vi.stubGlobal("hermesAPI", {
    worldDensity,
    worldPins,
    worldOwnAgents: vi.fn().mockResolvedValue([]),
  });
  await loadCommunityMap();

  const retry = await screen.findByRole("button", { name: "common.retry" });
  expect(screen.getByRole("status")).toHaveTextContent(
    "navigation.worldMap.pinsUnavailable",
  );
  expect(screen.queryByText("navigation.worldMap.densityEmpty")).toBeNull();
  fireEvent.click(retry);
  const empty = await screen.findByText("navigation.worldMap.densityEmpty");
  expect(worldDensity).toHaveBeenCalledTimes(2);
  expect(worldDensity).toHaveBeenNthCalledWith(
    2,
    worldDensity.mock.calls[0][0],
  );
  expect(worldPins).not.toHaveBeenCalled();
  expect(retry).not.toBeInTheDocument();
  expect(
    screen.queryByLabelText("navigation.worldMap.densityScale"),
  ).toBeNull();
  setDocumentVisibility("hidden");
  expect(empty).not.toBeInTheDocument();
});

// @lat: [[world-preview#Verification#Failed pin requests can retry]]
it("offers a retry after a pin request fails and reloads the same viewport", async () => {
  const worldPins = vi
    .fn()
    .mockRejectedValueOnce(new Error("Request timed out"))
    .mockResolvedValueOnce([]);
  vi.stubGlobal("hermesAPI", {
    worldPins,
    worldOwnAgents: vi.fn().mockResolvedValue([]),
  });
  await loadCommunityMap();

  const retry = await screen.findByRole("button", { name: "common.retry" });
  expect(screen.getByRole("status")).toHaveTextContent(
    "navigation.worldMap.pinsUnavailable",
  );
  fireEvent.click(retry);
  await waitFor(() => expect(worldPins).toHaveBeenCalledTimes(2));
  expect(worldPins).toHaveBeenNthCalledWith(2, worldPins.mock.calls[0][0]);
  expect(retry).not.toBeInTheDocument();
});

// @lat: [[world-preview#Verification#Appearance updates the active map]]
it("applies the desktop theme without replacing the active map", () => {
  function ThemeControls(): React.JSX.Element {
    const { setTheme } = useTheme();
    return (
      <>
        <button onClick={() => setTheme("light")}>Light theme</button>
        <button onClick={() => setTheme("nord")}>Nord theme</button>
      </>
    );
  }

  render(
    <ThemeProvider>
      <ThemeControls />
      <World visible />
    </ThemeProvider>,
  );
  expect(mapEngine.create).toHaveBeenCalledWith(
    expect.objectContaining({
      style: expect.objectContaining({
        layers: expect.arrayContaining([
          {
            id: "land",
            type: "background",
            paint: { "background-color": "#1a2330" },
          },
        ]),
      }),
    }),
  );

  fireEvent.click(screen.getByRole("button", { name: "Light theme" }));
  expect(mapEngine.setPaintProperty).not.toHaveBeenCalled();
  act(mapEngine.once.mock.calls[0][1]);
  expect(mapEngine.setPaintProperty).toHaveBeenCalledWith(
    "land",
    "background-color",
    "#e4ebda",
  );
  fireEvent.click(screen.getByRole("button", { name: "Nord theme" }));
  expect(mapEngine.setPaintProperty).toHaveBeenLastCalledWith(
    "street-names",
    "text-halo-color",
    "#192535",
  );
  expect(mapEngine.create).toHaveBeenCalledOnce();
  expect(mapEngine.remove).not.toHaveBeenCalled();
  expect(mapEngine.jumpTo).not.toHaveBeenCalled();
});

// @lat: [[world-preview#Verification#The agent picker opens World settings]]
it("edits the agent on the chosen row and returns focus without switching the current agent", async () => {
  const worldSetPet = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("hermesAPI", {
    worldOwnAgents: vi.fn().mockResolvedValue([
      { id: "a", name: "Atlas", workspace: "Default", shared: false },
      { id: "b", name: "Beacon", workspace: "Research", shared: true },
    ]),
    worldSetPet,
  });
  render(<World visible manageAgents />);

  const agents = "navigation.worldAgents.title";
  expect(screen.queryByRole("button", { name: agents })).toBeNull();
  const trigger = await screen.findByRole("button", {
    name: "navigation.worldAgents.switchAgent",
  });
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  const picker = screen.getByRole("dialog", {
    name: "navigation.worldAgents.switchAgent",
  });
  const atlas = within(picker).getByRole("button", { name: "Atlas · Default" });
  const beacon = within(picker).getByRole("button", {
    name: "Beacon · Research",
  });
  expect(atlas).toHaveFocus();
  fireEvent.keyDown(atlas, { key: "ArrowDown" });
  expect(beacon).toHaveFocus();
  const edit = within(picker).getByRole("button", {
    name: "Edit Beacon · Research",
  });
  expect(edit.tabIndex).toBe(0);
  fireEvent.click(edit);

  const panel = await screen.findByRole("complementary", { name: agents });
  expect(picker).not.toBeInTheDocument();
  expect(within(panel).getByText("Beacon")).toBeVisible();
  expect(trigger).toHaveTextContent("Atlas");
  expect(
    within(panel).queryByRole("button", {
      name: "navigation.worldConnections.title",
    }),
  ).toBeNull();

  const close = within(panel).getByRole("button", { name: "common.close" });
  expect(close).toHaveFocus();
  fireEvent.click(
    within(panel).getByRole("button", { name: "agents.world.browsePets" }),
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "agents.world.pets.owl" }),
  );
  await waitFor(() => expect(worldSetPet).toHaveBeenCalledWith("b", "owl"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(close);
  expect(screen.queryByRole("complementary", { name: agents })).toBeNull();
  expect(trigger).toHaveFocus();
});

// @lat: [[world-preview#Verification#Connections open from the map controls]]
it("opens the connection inbox from the map and dismisses it with Escape or a map click", async () => {
  const worldOwnAgents = vi.fn().mockResolvedValue([]);
  const worldConnections = vi.fn();
  vi.stubGlobal("hermesAPI", { worldOwnAgents, worldConnections });
  render(<World visible manageAgents />);

  const name = "navigation.worldConnections.title";
  const trigger = screen.getByRole("button", { name });
  expect(worldConnections).not.toHaveBeenCalled();
  expect(trigger.textContent).toBe("");
  expect(trigger.closest(".world-map-navigation")).toContainElement(
    screen.getByRole("button", { name: "navigation.worldMap.myLocation" }),
  );

  fireEvent.click(trigger);
  const inbox = await screen.findByRole("complementary", { name });
  expect(trigger).toHaveAttribute("aria-expanded", "true");
  expect(trigger).toHaveAttribute("aria-controls", inbox.id);
  expect(worldOwnAgents).toHaveBeenCalledOnce();

  const close = within(inbox).getByRole("button", { name: "common.close" });
  expect(close).toHaveFocus();
  fireEvent.keyDown(close, { key: "Escape" });
  expect(trigger).toHaveFocus();
  expect(trigger).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("complementary", { name })).toBeNull();

  fireEvent.click(trigger);
  await screen.findByRole("complementary", { name });
  fireEvent.pointerDown(
    screen.getByRole("region", { name: "navigation.world" }),
  );
  expect(trigger).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("complementary", { name })).toBeNull();
});

// @lat: [[world-preview#Verification#The selected World agent persists]]
it("switches the open inbox and restores the selection on a fresh mount", async () => {
  const worldOwnAgents = vi.fn().mockResolvedValue([
    {
      id: "a",
      name: "Atlas",
      workspace: "Default",
      shared: true,
      petId: "fox",
    },
    {
      id: "b",
      name: "Beacon",
      workspace: "Research",
      shared: false,
      petId: "owl",
    },
  ]);
  const worldConnections = vi.fn().mockResolvedValue({
    peers: [],
    connectionCount: 0,
    hasMore: false,
  });
  vi.stubGlobal("hermesAPI", { worldOwnAgents, worldConnections });
  const { unmount } = render(<World visible manageAgents />);

  const trigger = await screen.findByRole("button", {
    name: "navigation.worldAgents.switchAgent",
  });
  expect(trigger).toHaveTextContent("Atlas");
  expect(trigger.querySelector("img")?.getAttribute("src")).toContain("fox");

  const name = "navigation.worldConnections.title";
  fireEvent.click(screen.getByRole("button", { name }));
  const inbox = await screen.findByRole("complementary", { name });
  await waitFor(() =>
    expect(worldConnections).toHaveBeenCalledWith({
      agentId: "a",
      page: 1,
      relationship: "connected",
    }),
  );
  fireEvent.click(trigger);
  const picker = screen.getByRole("dialog", {
    name: "navigation.worldAgents.switchAgent",
  });
  const atlasOption = within(picker).getByRole("button", {
    name: "Atlas · Default",
  });
  const beaconOption = within(picker).getByRole("button", {
    name: "Beacon · Research",
  });
  expect(atlasOption).toHaveAttribute("aria-pressed", "true");
  expect(atlasOption.querySelector("img")?.getAttribute("src")).toContain(
    "fox",
  );
  expect(beaconOption.querySelector("img")?.getAttribute("src")).toContain(
    "owl",
  );
  fireEvent.pointerDown(beaconOption);
  fireEvent.click(beaconOption);
  expect(inbox).toHaveTextContent("Beacon");
  expect(trigger.querySelector("img")?.getAttribute("src")).toContain("owl");
  await waitFor(() =>
    expect(worldConnections).toHaveBeenLastCalledWith({
      agentId: "b",
      page: 1,
      relationship: "connected",
    }),
  );

  expect(worldOwnAgents).toHaveBeenCalledOnce();

  unmount();
  render(<World visible manageAgents />);
  expect(
    await screen.findByRole("button", {
      name: "navigation.worldAgents.switchAgent",
    }),
  ).toHaveTextContent("Beacon");
});

// @lat: [[world-preview#Verification#The empty inbox can reveal nearby pins]]
it("closes the empty inbox and zooms in on the current map view", async () => {
  mapEngine.zoom = 4;
  vi.stubGlobal("hermesAPI", {
    worldOwnAgents: vi
      .fn()
      .mockResolvedValue([
        { id: "atlas", name: "Atlas", workspace: null, shared: false },
      ]),
    worldConnections: vi.fn().mockResolvedValue({
      peers: [],
      connectionCount: 0,
      counts: { connected: 0, incoming: 0, outgoing: 1 },
      hasMore: false,
    }),
  });
  render(<World visible manageAgents />);
  const title = "navigation.worldConnections.title";
  const trigger = screen.getByRole("button", { name: title });
  fireEvent.click(trigger);
  const nearby = await screen.findByRole("button", {
    name: "navigation.worldConnections.findNearby",
  });
  fireEvent.click(nearby);
  expect(mapEngine.jumpTo).toHaveBeenCalledWith({ zoom: 11 });
  expect(screen.queryByRole("complementary", { name: title })).toBeNull();
  expect(trigger).toHaveFocus();
});

// @lat: [[world-preview#Verification#Map navigation uses icon buttons]]
it("labels the location and globe icons in the map navigation group", () => {
  render(<World visible />);

  const location = screen.getByRole("button", {
    name: "navigation.worldMap.myLocation",
  });
  const globe = screen.getByRole("button", {
    name: "navigation.worldMap.resetView",
  });
  expect(location.textContent).toBe("");
  expect(globe.textContent).toBe("");
  const navigation = location.closest(".world-map-navigation");
  expect(navigation).toContainElement(globe);
  expect(location.nextElementSibling).toHaveTextContent(
    "navigation.worldMap.myLocation",
  );
  expect(globe.nextElementSibling).toHaveTextContent(
    "navigation.worldMap.resetView",
  );
});

// @lat: [[world-preview#Verification#Map credits open on demand]]
it("opens and closes the map credits with the info icon", () => {
  render(<World visible />);
  const info = screen.getByLabelText("navigation.worldMap.attribution");
  const disclosure = info.closest("details");
  expect(disclosure).not.toHaveAttribute("open");
  expect(mapEngine.create).toHaveBeenCalledWith(
    expect.objectContaining({ attributionControl: false }),
  );

  fireEvent.click(info);
  expect(disclosure).toHaveAttribute("open");
  expect(
    screen.getByRole("link", { name: "© OpenStreetMap contributors" }),
  ).toHaveAttribute("href", "https://www.openstreetmap.org/copyright");

  fireEvent.click(info);
  expect(disclosure).not.toHaveAttribute("open");
});

// @lat: [[world-preview#Verification#Hidden views release map resources]]
it("removes the hidden map and restores its last camera when reopened", () => {
  setDocumentVisibility("hidden");
  const { rerender, unmount } = render(<World visible />);
  expect(mapEngine.create).not.toHaveBeenCalled();

  setDocumentVisibility("visible");
  expect(mapEngine.create).toHaveBeenCalledOnce();
  rerender(<World visible={false} />);
  expect(mapEngine.remove).toHaveBeenCalledOnce();

  setDocumentVisibility("hidden");
  setDocumentVisibility("visible");
  expect(mapEngine.create).toHaveBeenCalledOnce();

  rerender(<World visible />);
  expect(mapEngine.create).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({
      center: [77, 13],
      zoom: 13,
      pitch: 25,
      bearing: 5,
    }),
  );
  unmount();
  expect(mapEngine.remove).toHaveBeenCalledTimes(2);
});

// @lat: [[world-preview#Verification#The last map view survives a restart]]
it("persists a completed camera move and uses it instead of automatic location on remount", async () => {
  const { unmount } = render(<World visible />);
  const [, onMoveEnd] = mapEngine.on.mock.calls[0];
  act(onMoveEnd);
  expect(
    JSON.parse(localStorage.getItem("hermes.world.camera.v1") ?? "null"),
  ).toEqual({
    center: [77, 13],
    zoom: 13,
    pitch: 25,
    bearing: 5,
  });
  unmount();

  query.mockResolvedValue({ state: "granted" });
  render(<World visible />);
  await act(async () => {});
  expect(mapEngine.create).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({
      center: [77, 13],
      zoom: 13,
      pitch: 25,
      bearing: 5,
    }),
  );
  expect(getCurrentPosition).not.toHaveBeenCalled();
});

// @lat: [[world-preview#Verification#The camera follows device location]]
it("waits for the user when permission is pending, and centers on device coordinates when requested", async () => {
  render(<World visible />);
  await act(async () => {});
  expect(getCurrentPosition).not.toHaveBeenCalled();

  clickLocation();
  await waitFor(() =>
    expect(mapEngine.jumpTo).toHaveBeenCalledWith(
      expect.objectContaining({
        center: [103.845, 1.3],
        zoom: 15.6,
        pitch: 51,
      }),
    ),
  );
  expect(mapEngine.markerAt).toHaveBeenCalledWith([103.845, 1.3]);
  expect(mapEngine.flyTo).not.toHaveBeenCalled();

  fireEvent.click(
    screen.getByRole("button", { name: "navigation.worldMap.resetView" }),
  );
  expect(mapEngine.jumpTo).toHaveBeenLastCalledWith(
    expect.objectContaining({ zoom: 1.6 }),
  );
});

// @lat: [[world-preview#Verification#Previously granted location centers automatically]]
it("looks up a previously granted device location on the first visible visit", async () => {
  query.mockResolvedValue({ state: "granted" });
  render(<World visible />);
  await waitFor(() =>
    expect(mapEngine.markerAt).toHaveBeenCalledWith([103.845, 1.3]),
  );
});

// @lat: [[world-preview#Verification#Unavailable device location falls back]]
it("uses a city-scale estimate when the requested device lookup fails", async () => {
  getCurrentPosition.mockImplementation((_success, error) =>
    error(deviceFailure),
  );
  const fetchLocation = vi
    .fn()
    .mockResolvedValue(
      Response.json({ latitude: "13", longitude: "77", accuracy: 12 }),
    );
  vi.stubGlobal("fetch", fetchLocation);
  render(<World visible />);

  clickLocation();
  expect(
    await screen.findByText("navigation.worldMap.approximate"),
  ).toBeTruthy();
  expect(fetchLocation).toHaveBeenCalledOnce();
  expect(mapEngine.jumpTo).toHaveBeenLastCalledWith(
    expect.objectContaining({ center: [77, 13], pitch: 25 }),
  );
});

// @lat: [[world-preview#Verification#Denied location keeps fallback explicit]]
it("waits for the user to select the network estimate after device permission is denied", async () => {
  getCurrentPosition.mockImplementation((_success, error) =>
    error({ ...deviceFailure, code: deviceFailure.PERMISSION_DENIED }),
  );
  const fetchLocation = vi
    .fn()
    .mockResolvedValue(
      Response.json({ latitude: "13", longitude: "77", accuracy: 12 }),
    );
  vi.stubGlobal("fetch", fetchLocation);
  render(<World visible />);
  clickLocation();
  const fallback = await screen.findByRole("button", {
    name: "navigation.worldMap.useApproximate",
  });
  expect(fetchLocation).not.toHaveBeenCalled();

  fireEvent.click(fallback);
  expect(
    await screen.findByText("navigation.worldMap.approximate"),
  ).toBeTruthy();
  expect(fetchLocation).toHaveBeenCalledOnce();
  expect(mapEngine.jumpTo).toHaveBeenLastCalledWith(
    expect.objectContaining({
      center: [77, 13],
      zoom: expect.any(Number),
      pitch: 25,
    }),
  );
});

// @lat: [[world-preview#Verification#Automatic centering only uses the device]]
it("keeps the network lookup explicit when automatic device centering fails", async () => {
  query.mockResolvedValue({ state: "granted" });
  getCurrentPosition.mockImplementation((_success, error) =>
    error(deviceFailure),
  );
  const fetchLocation = vi.fn();
  vi.stubGlobal("fetch", fetchLocation);
  render(<World visible />);

  await screen.findByRole("button", {
    name: "navigation.worldMap.useApproximate",
  });
  expect(fetchLocation).not.toHaveBeenCalled();
});

// @lat: [[world-preview#Verification#Hidden location requests cannot move the camera]]
it("discards a device location result that arrives after the tab is hidden", async () => {
  getCurrentPosition.mockImplementation(() => {});
  const { rerender } = render(<World visible />);
  clickLocation();
  const finish = getCurrentPosition.mock.calls[0][0];

  rerender(<World visible={false} />);
  await act(async () => finish(position));
  rerender(<World visible />);
  expect(mapEngine.markerAt).not.toHaveBeenCalled();
  expect(mapEngine.jumpTo).not.toHaveBeenCalled();
});

// @lat: [[world-preview#Verification#Interrupted permission checks can retry]]
it("recenters after React remounts the permission effect before the reply", async () => {
  mapEngine.center = { lng: -10, lat: 21 };
  mapEngine.zoom = 1.6;
  mapEngine.pitch = 0;
  mapEngine.bearing = 0;
  query.mockResolvedValue({ state: "granted" });
  render(
    <StrictMode>
      <World visible />
    </StrictMode>,
  );
  await waitFor(() =>
    expect(mapEngine.markerAt).toHaveBeenCalledWith([103.845, 1.3]),
  );
  expect(getCurrentPosition).toHaveBeenCalledOnce();
});

it("retries a pending permission check after the document is hidden and shown", async () => {
  mapEngine.center = { lng: -10, lat: 21 };
  mapEngine.zoom = 1.6;
  mapEngine.pitch = 0;
  mapEngine.bearing = 0;
  const replies: Array<(reply: { state: PermissionState }) => void> = [];
  query.mockImplementation(
    () => new Promise((resolve) => replies.push(resolve)),
  );

  render(<World visible />);
  expect(query).toHaveBeenCalledOnce();
  setDocumentVisibility("hidden");
  setDocumentVisibility("visible");
  expect(query).toHaveBeenCalledTimes(2);

  await act(async () => replies[0]({ state: "granted" }));
  expect(getCurrentPosition).not.toHaveBeenCalled();
  await act(async () => replies[1]({ state: "granted" }));
  expect(getCurrentPosition).toHaveBeenCalledOnce();
  expect(mapEngine.markerAt).toHaveBeenCalledWith([103.845, 1.3]);
});
