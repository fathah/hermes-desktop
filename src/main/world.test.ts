// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { getAccessToken } from "./account-store";
import {
  WorldSessionRequiredError,
  updateWorldConnection,
  worldAccess,
  worldConnections,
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
