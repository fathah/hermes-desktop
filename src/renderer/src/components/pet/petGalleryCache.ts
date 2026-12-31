import type { PetGallery, PetGalleryEntry } from "./petGateway";

export const PET_CATALOG_REFRESH_MS = 5 * 60 * 1000;
export const PET_THUMBNAIL_CACHE_LIMIT = 128;
const MAX_CACHED_GALLERIES = 8;

export interface PetMeta {
  enabled: boolean;
  slug?: string;
  scale?: number;
}

export interface PetGallerySnapshot {
  gallery: PetGallery | null;
  catalog: PetGalleryEntry[];
  meta: PetMeta | null;
  thumbs: ReadonlyMap<string, string>;
}

interface PetGalleryCache {
  snapshot: PetGallerySnapshot;
  catalogExpiresAt: number;
  invalidated: boolean;
}

const galleries = new Map<string, PetGalleryCache>();
let observeConnectionChanges: typeof window.hermesAPI.onConnectionConfigChanged;
let unsubscribe: (() => void) | undefined;

function invalidateGalleries(): void {
  for (const gallery of galleries.values()) gallery.invalidated = true;
  galleries.clear();
}

export function readPetGalleryCache(key: string): PetGalleryCache {
  const existing =
    observeConnectionChanges === window.hermesAPI.onConnectionConfigChanged
      ? galleries.get(key)
      : undefined;
  return (
    existing ?? {
      snapshot: { gallery: null, catalog: [], meta: null, thumbs: new Map() },
      catalogExpiresAt: 0,
      invalidated: false,
    }
  );
}

export function retainPetGalleryCache(
  key: string,
  cache: PetGalleryCache,
): void {
  const observe = window.hermesAPI.onConnectionConfigChanged;
  if (observeConnectionChanges !== observe) {
    unsubscribe?.();
    invalidateGalleries();
    observeConnectionChanges = observe;
    // Keep listening while Settings is closed so an edited endpoint cannot
    // reuse the catalog, private metadata, or images of the previous machine.
    unsubscribe = observe(invalidateGalleries);
  }

  galleries.delete(key);
  galleries.set(key, cache);
  if (galleries.size > MAX_CACHED_GALLERIES) {
    const oldest = galleries.keys().next().value;
    if (oldest !== undefined) galleries.delete(oldest);
  }
}

export function petThumbnailKey(pet: PetGalleryEntry): string {
  // The gateway prefers the installed artwork over the catalog URL.
  return JSON.stringify([
    pet.slug,
    pet.installed ? null : (pet.spritesheetUrl ?? ""),
  ]);
}
