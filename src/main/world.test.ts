// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import type { WorldDensityQuery } from "../shared/world";
import { getAccessToken } from "./account-store";
import {
  WorldSessionRequiredError,
  updateWorldConnection,
  worldAccess,
  worldConnections,
  worldDensity,
  worldOwnAgents,
  worldPetLibrary,
  worldPins,
  worldSetPet,
  worldShare,
} from "./world";

vi.mock("./account-store", () => ({
  findAccountProfile: () => "default",
  getAccount: () => ({ apiUrl: "https://backend.test" }),
  getAccessToken: vi.fn(() => "session-token"),
}));
vi.mock("./hermes-account", () => ({ apiHeaders: () => ({}) }));
vi.mock("./wallet-sync", () => ({ resolveLinkedAgent: vi.fn() }));

afterEach(() => vi.unstubAllGlobals());

// @lat: [[world-preview#Verification#Community requests identify lost sessions]]
it("identifies expired sessions across all community requests", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 401 })),
  );
  const requests = [
    worldOwnAgents(),
    worldConnections({ agentId: "agent" }),
    updateWorldConnection("agent", "peer", "request"),
    worldPins({ bounds: [-1, -1, 1, 1], zoom: 12 }),
    worldDensity({ step: 2.5, bounds: [-180, -90, 180, 90] }),
    worldShare("agent", [0, 0]),
    worldSetPet("agent", "hermes"),
    worldPetLibrary({ query: "", page: 1 }),
  ];
  await Promise.all(
    requests.map((request) =>
      expect(request).rejects.toBeInstanceOf(WorldSessionRequiredError),
    ),
  );
  expect(await worldAccess()).toEqual({ state: "signed-out" });
});

it("distinguishes a missing session from an unavailable service", async () => {
  const fetch = vi.fn(async () => new Response(null, { status: 503 }));
  vi.stubGlobal("fetch", fetch);
  vi.mocked(getAccessToken).mockReturnValueOnce(null);

  await expect(worldOwnAgents()).rejects.toBeInstanceOf(
    WorldSessionRequiredError,
  );
  expect(fetch).not.toHaveBeenCalled();

  await expect(worldOwnAgents()).rejects.toThrow(
    "World agents are unavailable.",
  );
});

// @lat: [[world-preview#Verification#Density requests validate the grid]]
it("fetches authenticated World density and exposes only cell centers and counts", async () => {
  const cell = { longitude: -1.25, latitude: 1.25, count: 2 };
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({ cells: [{ ...cell, name: "private" }] }),
    )
    .mockResolvedValueOnce(Response.json({ cells: [] }));
  vi.stubGlobal("fetch", request);
  const globe: WorldDensityQuery = { step: 2.5, bounds: [-180, -90, 180, 90] };
  expect(await worldDensity(globe)).toEqual([cell]);
  const [url, options] = request.mock.calls[0];
  expect(String(url)).toBe(
    "https://backend.test/api/world/density?step=2.5&bounds=-180%2C-90%2C180%2C90",
  );
  expect(options).toMatchObject({
    method: "GET",
    headers: { authorization: "Bearer session-token" },
    redirect: "error",
  });
  expect(await worldDensity(globe)).toEqual([]);
});

it("accepts both sides of a fine grid crossing the dateline", async () => {
  const cells = [
    { longitude: 179.975, latitude: 0.125, count: 1 },
    { longitude: -179.975, latitude: 0.125, count: 3 },
  ];
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ cells }));
  vi.stubGlobal("fetch", request);
  expect(
    await worldDensity({
      step: 0.05,
      bounds: [179.95, 0.1, -179.95, 3 * 0.05],
    }),
  ).toEqual(cells);
  expect(
    new URL(String(request.mock.calls[0][0])).searchParams.get("bounds"),
  ).toBe("179.95,0.1,-179.95,0.15");
});

it("rejects invalid or oversized density grids before requesting data", async () => {
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  for (const query of [
    null,
    { step: 0.1, bounds: [0, 0, 1, 1] },
    { step: 1, bounds: [0, 0, 1] },
    { step: 1, bounds: [NaN, 0, 1, 1] },
    { step: 1, bounds: [-181, 0, -179, 1] },
    { step: 1, bounds: [180, 0, -180, 1] },
    { step: 1, bounds: [0, 2, 1, 1] },
    { step: 1, bounds: [-180, -90, 180, 90] },
    { step: 0.25, bounds: [0.1, 0, 1, 1] },
  ]) {
    await expect(worldDensity(query as WorldDensityQuery)).rejects.toThrow(
      "Invalid World density",
    );
  }
  expect(request).not.toHaveBeenCalled();
});

it("rejects malformed, duplicate and out-of-bounds density cells", async () => {
  const cell = { longitude: 0.125, latitude: 0.125, count: 1 };
  const query: WorldDensityQuery = { step: 0.25, bounds: [0, 0, 0.5, 0.25] };
  for (const cells of [
    null,
    [null],
    [cell, cell],
    [cell, cell, cell],
    [{ ...cell, longitude: -0.125 }],
    [{ ...cell, latitude: 0.25 }],
    [{ ...cell, count: 0 }],
    [{ ...cell, count: 1.5 }],
  ]) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ cells })),
    );
    await expect(worldDensity(query)).rejects.toThrow("Invalid World density");
  }
});
