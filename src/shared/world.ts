export type WorldAccess = { state: "signed-in" | "signed-out" };

export type WorldCoordinates = [longitude: number, latitude: number];
export type WorldBounds = [
  west: number,
  south: number,
  east: number,
  north: number,
];

export interface WorldViewport {
  bounds: WorldBounds;
  zoom: number;
}

export const WORLD_DENSITY_STEPS = [2.5, 1, 0.25, 0.05] as const;
export const WORLD_DENSITY_MAX_CELLS = 16_384;

export interface WorldDensityQuery {
  step: (typeof WORLD_DENSITY_STEPS)[number];
  bounds: WorldBounds;
}

export interface WorldDensityCell {
  longitude: number;
  latitude: number;
  count: number;
}

export interface WorldOwnAgent {
  id: string;
  name: string;
  workspace: string | null;
  color?: string;
  shared: boolean;
  petId?: WorldPetId | null;
}

export const WORLD_PET_IDS = ["hermes", "fox", "frog", "owl"] as const;
export type BundledWorldPetId = (typeof WORLD_PET_IDS)[number];
export type WorldLibraryPetId = `petdex:${string}`;
export type WorldPetId = BundledWorldPetId | WorldLibraryPetId;
export const DEFAULT_WORLD_PET = "hermes";

export function isWorldLibraryPetId(
  value: unknown,
): value is WorldLibraryPetId {
  return (
    typeof value === "string" && /^petdex:[a-z0-9][a-z0-9-]{0,95}$/.test(value)
  );
}

export function isWorldPetId(value: unknown): value is WorldPetId {
  return WORLD_PET_IDS.some((id) => id === value) || isWorldLibraryPetId(value);
}

export interface WorldLibraryPet {
  id: WorldLibraryPetId;
  name: string;
  creator: string | null;
  spritesheetUrl: string;
}

export type WorldPetLibraryQuery =
  | { ids: WorldLibraryPetId[] }
  | { query: string; page: number };

export interface WorldPetLibraryPage {
  pets: WorldLibraryPet[];
  hasMore: boolean;
}

export interface WorldPin {
  id: string;
  name: string;
  color?: string;
  petId?: WorldPetId | null;
  longitude: number;
  latitude: number;
}

export const WORLD_PIN_MIN_ZOOM = 10;

export function roundWorldCoordinates([
  longitude,
  latitude,
]: WorldCoordinates): WorldCoordinates {
  const roundedLongitude = Math.round(longitude * 100) / 100;
  return [
    roundedLongitude === 180 ? -180 : roundedLongitude,
    Math.round(latitude * 100) / 100,
  ];
}

export type WorldSettings = {
  visible: boolean;
  petId?: WorldPetId | null;
  location: WorldCoordinates | null;
};

export type WorldProfileSettings =
  | { state: "signed-out" | "unlinked" | "account-mismatch" }
  | { state: "ready"; settings: WorldSettings };

export type WorldSettingsUpdate =
  | { action: "visibility"; visible: boolean }
  | { action: "location"; location: WorldCoordinates }
  | { action: "pet"; petId: WorldPetId };

export type WorldPinIdentity = Pick<
  WorldPin,
  "id" | "name" | "color" | "petId"
>;

export const WORLD_CONNECTION_PAGE_SIZE = 30;

export type WorldRelationship =
  | "none"
  | "self"
  | "incoming"
  | "outgoing"
  | "connected";
export type WorldConnectionGroup = Extract<
  WorldRelationship,
  "connected" | "incoming" | "outgoing"
>;
export type WorldConnectionAction =
  | "request"
  | "accept"
  | "decline"
  | "withdraw"
  | "remove";

export interface WorldConnectionPeer extends WorldPinIdentity {
  color: string;
  relationship: WorldRelationship;
  connectionCount?: number;
  mutualCount?: number;
  owned?: boolean;
  activityAt?: string;
}

export interface WorldConnectionsQuery {
  agentId?: string;
  peerIds?: string[];
  page?: number;
  relationship?: WorldConnectionGroup;
}

export interface WorldConnectionsPage {
  peers: WorldConnectionPeer[];
  connectionCount: number;
  hasMore: boolean;
  counts?: Record<WorldConnectionGroup, number>;
}

export type WorldConnectionResult = "updated" | "changed" | "unavailable";
