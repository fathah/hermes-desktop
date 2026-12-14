import {
  WORLD_DENSITY_MAX_CELLS,
  WORLD_DENSITY_STEPS,
  isWorldPetId,
  roundWorldCoordinates,
} from "../shared/world";
import type {
  WorldAccess,
  WorldConnectionAction,
  WorldConnectionResult,
  WorldConnectionsPage,
  WorldConnectionsQuery,
  WorldCoordinates,
  WorldDensityCell,
  WorldDensityQuery,
  WorldOwnAgent,
  WorldPetId,
  WorldPetLibraryPage,
  WorldPetLibraryQuery,
  WorldPin,
  WorldProfileSettings,
  WorldSettings,
  WorldSettingsUpdate,
  WorldViewport,
} from "../shared/world";
import {
  findAccountProfile,
  getAccessToken,
  getAccount,
} from "./account-store";
import { apiHeaders } from "./hermes-account";
import { resolveLinkedAgent } from "./wallet-sync";

type WorldConnection = { apiUrl: string; token: string };
type WorldResource =
  | "/api/auth/me"
  | `/api/world/${"agents" | "presence" | "density" | "settings" | "connections" | "pets"}`;

export class WorldSessionRequiredError extends Error {
  constructor() {
    super("Sign in to Hermes One to use World.");
  }
}

function worldConnection(): WorldConnection | null {
  const profile = findAccountProfile();
  if (!profile) return null;
  const account = getAccount(profile);
  const token = getAccessToken(profile);
  return account && token ? { apiUrl: account.apiUrl, token } : null;
}

// @lat: [[world-preview#Agent integration]]
async function fetchWorld(
  resource: WorldResource,
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  query?: URLSearchParams,
  body?: object,
  connection = worldConnection(),
): Promise<Response | null> {
  if (!connection) return null;
  const { apiUrl, token } = connection;
  const url = new URL(`${apiUrl}${resource}`);
  if (query) url.search = query.toString();
  return fetch(url, {
    method,
    headers: { ...apiHeaders(Boolean(body)), authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "error",
    signal: AbortSignal.timeout(8_000),
  });
}

function requireWorldResponse(
  response: Response | null,
  errorMessage: string,
): asserts response is Response {
  if (!response || response.status === 401) {
    throw new WorldSessionRequiredError();
  }
  if (!response.ok) throw new Error(errorMessage);
}

function requestWorldSettings(
  agentId: string,
  body?: object,
  connection?: WorldConnection,
): Promise<Response | null> {
  return fetchWorld(
    "/api/world/settings",
    body ? "PATCH" : "GET",
    new URLSearchParams({ agentId }),
    body,
    connection,
  );
}

export async function worldAccess(): Promise<WorldAccess> {
  const response = await fetchWorld("/api/auth/me", "GET");
  if (!response || response.status === 401) return { state: "signed-out" };
  if (!response.ok) throw new Error("World access request failed.");
  return { state: "signed-in" };
}

export async function worldOwnAgents(): Promise<WorldOwnAgent[]> {
  const response = await fetchWorld("/api/world/agents", "GET");
  requireWorldResponse(response, "World agents are unavailable.");
  const result = (await response.json()) as { agents: WorldOwnAgent[] };
  return result.agents;
}

export async function worldPins({
  bounds,
  zoom,
}: WorldViewport): Promise<WorldPin[]> {
  if (
    !Array.isArray(bounds) ||
    bounds.length !== 4 ||
    !bounds.every(Number.isFinite) ||
    !Number.isFinite(zoom)
  )
    return [];
  const response = await fetchWorld(
    "/api/world/presence",
    "GET",
    new URLSearchParams({
      bounds: bounds.join(","),
      zoom: String(zoom),
    }),
  );
  requireWorldResponse(response, "Nearby agents are unavailable.");
  const result = (await response.json()) as { agents: WorldPin[] };
  return result.agents;
}

// A 0.05° grid needs three decimal places for its centers. Accept only
// floating-point roundoff from grid arithmetic, never arbitrary coordinates.
function densityCoordinate(
  value: number,
  limit: number,
  step: number,
  center = false,
): number {
  if (!Number.isFinite(value) || Math.abs(value) > limit)
    throw new Error("Invalid World density coordinate.");
  const index = value / step - (center ? 0.5 : 0);
  if (Math.abs(index - Math.round(index)) > 1e-9)
    throw new Error("Invalid World density coordinate.");
  return Math.round(value * 1000) / 1000;
}

export async function worldDensity(
  query: WorldDensityQuery,
): Promise<WorldDensityCell[]> {
  if (
    !WORLD_DENSITY_STEPS.includes(query?.step) ||
    !Array.isArray(query.bounds) ||
    query.bounds.length !== 4
  )
    throw new Error("Invalid World density query.");
  const { step, bounds } = query;
  const west = densityCoordinate(bounds[0], 180, step);
  const south = densityCoordinate(bounds[1], 90, step);
  const east = densityCoordinate(bounds[2], 180, step);
  const north = densityCoordinate(bounds[3], 90, step);
  const width = east - west + (west > east ? 360 : 0);
  const size = Math.round(width / step) * Math.round((north - south) / step);
  if (size <= 0 || size > WORLD_DENSITY_MAX_CELLS)
    throw new Error("Invalid World density query.");

  const response = await fetchWorld(
    "/api/world/density",
    "GET",
    new URLSearchParams({
      step: String(step),
      bounds: [west, south, east, north].join(","),
    }),
  );
  requireWorldResponse(response, "World density is unavailable.");
  const result = (await response.json()) as {
    cells: WorldDensityCell[];
  } | null;
  if (!Array.isArray(result?.cells) || result.cells.length > size)
    throw new Error("Invalid World density response.");
  const seen = new Set<string>();
  return result.cells.map((cell) => {
    const longitude = densityCoordinate(cell?.longitude, 180, step, true);
    const latitude = densityCoordinate(cell?.latitude, 90, step, true);
    const key = `${longitude},${latitude}`;
    const inLongitude =
      west > east
        ? longitude > west || longitude < east
        : longitude > west && longitude < east;
    if (
      !inLongitude ||
      latitude <= south ||
      latitude >= north ||
      !Number.isSafeInteger(cell.count) ||
      cell.count <= 0 ||
      seen.has(key)
    )
      throw new Error("Invalid World density response.");
    seen.add(key);
    return { longitude, latitude, count: cell.count };
  });
}

export async function worldShare(
  agentId: string,
  center: WorldCoordinates | null,
): Promise<void> {
  if (typeof agentId !== "string" || !agentId || agentId.length > 128) {
    throw new Error("Invalid agent.");
  }
  const body = center === null ? undefined : coordinatesBody(center);
  const response = await fetchWorld(
    "/api/world/presence",
    center ? "PUT" : "DELETE",
    new URLSearchParams({ agentId }),
    body,
  );
  requireWorldResponse(response, "Could not save World location.");
}

export async function worldPetLibrary(
  query: WorldPetLibraryQuery,
): Promise<WorldPetLibraryPage> {
  const params = new URLSearchParams(
    "ids" in query
      ? { ids: query.ids.join(",") }
      : { query: query.query, page: String(query.page) },
  );
  const response = await fetchWorld("/api/world/pets", "GET", params);
  requireWorldResponse(response, "The World pet library is unavailable.");
  return response.json() as Promise<WorldPetLibraryPage>;
}

export async function worldSetPet(
  agentId: string,
  petId: WorldPetId,
): Promise<void> {
  if (
    typeof agentId !== "string" ||
    !agentId ||
    agentId.length > 128 ||
    !isWorldPetId(petId)
  ) {
    throw new Error("Invalid World pet selection.");
  }
  const response = await requestWorldSettings(agentId, {
    action: "pet",
    petId,
  });
  requireWorldResponse(response, "Could not save the World pet.");
}

function coordinatesBody(center: WorldCoordinates): {
  longitude: number;
  latitude: number;
} {
  if (
    !Array.isArray(center) ||
    center.length !== 2 ||
    !center.every(Number.isFinite) ||
    Math.abs(center[0]) > 180 ||
    Math.abs(center[1]) > 90
  ) {
    throw new Error("Invalid location.");
  }
  const [longitude, latitude] = roundWorldCoordinates(center);
  return { longitude, latitude };
}

// @lat: [[world-preview#Agent integration#Agent settings]]
export async function worldProfileSettings(
  profile: string,
  update?: WorldSettingsUpdate,
): Promise<WorldProfileSettings> {
  const resolved = await resolveLinkedAgent(profile, { syncIfNeeded: false });
  if (resolved.status === "signed-out") return { state: "signed-out" };
  if (resolved.status !== "ok") {
    const access = await worldAccess();
    if (access.state === "signed-out") return { state: "signed-out" };
    if (resolved.status === "foreign" && resolved.reason === "scope-mismatch") {
      return { state: "account-mismatch" };
    }
    return { state: "unlinked" };
  }

  let body: object | undefined;
  if (update) {
    if (update.action === "location") {
      body = { action: "location", ...coordinatesBody(update.location) };
    } else if (
      update.action === "visibility" &&
      typeof update.visible === "boolean"
    ) {
      body = { action: "visibility", visible: update.visible };
    } else if (update.action === "pet" && isWorldPetId(update.petId)) {
      body = { action: "pet", petId: update.petId };
    } else {
      throw new Error("Invalid World settings.");
    }
  }

  const response = await requestWorldSettings(resolved.agentId, body, resolved);
  if (response?.status === 401) return { state: "signed-out" };
  if (response?.status === 404 && !update) {
    const result = (await response.json().catch(() => null)) as {
      error?: string;
    } | null;
    if (result?.error === "agent_not_found") return { state: "unlinked" };
  }
  if (!response?.ok) throw new Error("World settings are unavailable.");
  return { state: "ready", settings: (await response.json()) as WorldSettings };
}

// @lat: [[world-preview#Agent connections]]
export async function worldConnections(
  query: WorldConnectionsQuery,
): Promise<WorldConnectionsPage> {
  const params = new URLSearchParams();
  if (query.agentId) params.set("agentId", query.agentId);
  if (query.peerIds) params.set("peers", query.peerIds.join(","));
  if (query.page !== undefined) params.set("page", String(query.page));
  if (query.relationship) params.set("relationship", query.relationship);
  const response = await fetchWorld("/api/world/connections", "GET", params);
  requireWorldResponse(response, "World connections are unavailable.");
  return response.json() as Promise<WorldConnectionsPage>;
}

export async function updateWorldConnection(
  agentId: string,
  peerId: string,
  action: WorldConnectionAction,
): Promise<WorldConnectionResult> {
  const response = await fetchWorld(
    "/api/world/connections",
    "POST",
    undefined,
    { agentId, peerId, action },
  );
  if (response?.status === 409) return "changed";
  if (response?.status === 404) return "unavailable";
  requireWorldResponse(response, "Could not update the World connection.");
  return "updated";
}
