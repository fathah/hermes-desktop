import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Check, PawPrint, Search, X } from "lucide-react";
import { useI18n } from "../useI18n";
import { Toggle } from "../common/Toggle";
import { AppModal, AppModalTitle } from "../modal/AppModal";
import {
  openPetGateway,
  petRequest,
  type PetGallery,
  type PetGalleryEntry,
} from "./petGateway";
import type { DashboardGatewayClient } from "../../screens/Chat/dashboardGatewayClient";
import { useConnectionTargetRevision } from "../../hooks/useConnectionTargetRevision";
import {
  PET_CATALOG_REFRESH_MS,
  PET_THUMBNAIL_CACHE_LIMIT,
  petThumbnailKey,
  readPetGalleryCache,
  retainPetGalleryCache,
  type PetGallerySnapshot,
  type PetMeta,
} from "./petGalleryCache";

interface PetSettingsProps {
  profile: string;
  connectionId: string;
}

type PetSelection = Pick<PetGalleryEntry, "slug" | "displayName">;
type MutatePet = (
  method: string,
  params?: Record<string, unknown>,
) => Promise<{ slug?: string } | null>;

/** Backend-owned pets: selecting here changes the same profile's config and
 * installed gallery that CLI, TUI, and the official desktop use. */
export default function PetSettings(
  props: PetSettingsProps,
): React.JSX.Element {
  const connectionRevision = useConnectionTargetRevision();
  const cacheKey = JSON.stringify([props.connectionId, props.profile]);
  return (
    <PetSettingsPane
      key={`${connectionRevision}:${cacheKey}`}
      {...props}
      cacheKey={cacheKey}
    />
  );
}

function PetSettingsPane({
  profile,
  connectionId,
  cacheKey,
}: PetSettingsProps & { cacheKey: string }): React.JSX.Element {
  const { t } = useI18n();
  const [cache] = useState(() => readPetGalleryCache(cacheKey));
  const [{ gallery, catalog, meta, thumbs }, setSnapshot] = useState(
    cache.snapshot,
  );
  const [client, setClient] = useState<DashboardGatewayClient | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [selection, setSelection] = useState<PetSelection | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const cardTrigger = useRef<HTMLButtonElement>(null);
  const detailTitleId = useId();
  const operationPending = useRef(false);
  const galleryRevision = useRef(0);
  const galleryReading = useRef(0);
  const scopeGeneration = useRef(0);
  const thumbScope = useRef<{
    attempted: Map<string, { retryAt: number }>;
    disposed: boolean;
  } | null>(null);

  const updateSnapshot = useCallback(
    (patch: Partial<PetGallerySnapshot>): void => {
      cache.snapshot = { ...cache.snapshot, ...patch };
      setSnapshot(cache.snapshot);
    },
    [cache],
  );

  const refreshGallery = useCallback(
    async (
      socket: DashboardGatewayClient,
      scope: number,
      includeCatalog = true,
    ): Promise<void> => {
      if (cache.invalidated || scopeGeneration.current !== scope) return;
      const revision = ++galleryRevision.current;
      galleryReading.current = revision;
      const isCurrent = (): boolean =>
        !cache.invalidated &&
        scopeGeneration.current === scope &&
        galleryRevision.current === revision;
      const finish = (): void => {
        if (galleryReading.current === revision) galleryReading.current = 0;
      };
      try {
        const [installed, current] = await Promise.all([
          petRequest<PetGallery>(socket, profile, "pet.gallery", {
            localOnly: true,
          }),
          petRequest<PetMeta>(socket, profile, "pet.info.meta"),
        ]);
        if (!isCurrent()) {
          finish();
          return;
        }
        setError("");
        const installedSlugs = new Set(installed.pets.map((pet) => pet.slug));
        const nextThumbs = new Map(cache.snapshot.thumbs);
        for (const pet of cache.snapshot.gallery?.pets ?? []) {
          if (installedSlugs.has(pet.slug)) continue;
          const key = petThumbnailKey(pet);
          nextThumbs.delete(key);
          thumbScope.current?.attempted.delete(key);
        }
        updateSnapshot({
          gallery: installed,
          meta: current,
          thumbs: nextThumbs,
        });
        // Cached cards can be browsed immediately. Writes wait for a fresh
        // installed-state read from this socket.
        setClient(socket);
      } catch (cause) {
        finish();
        if (isCurrent()) throw cause;
        return;
      }

      if (!includeCatalog || Date.now() < cache.catalogExpiresAt) {
        finish();
        return;
      }

      // The online manifest is optional and can finish after controls unlock.
      void petRequest<PetGallery>(socket, profile, "pet.gallery")
        .then((full) => {
          if (!isCurrent()) return;
          const entries = full.pets.filter(
            (pet) => pet.spritesheetUrl || !pet.installed,
          );
          // The gateway falls back to an installed-only response while offline.
          if (entries.length) {
            cache.catalogExpiresAt = Date.now() + PET_CATALOG_REFRESH_MS;
            updateSnapshot({ catalog: entries });
          }
        })
        .catch(() => {})
        .finally(finish);
    },
    [cache, profile, updateSnapshot],
  );

  useEffect(() => {
    if (!connectionId) return;
    retainPetGalleryCache(cacheKey, cache);
    const scope = ++scopeGeneration.current;
    let disposed = false;
    let socket: DashboardGatewayClient | null = null;
    let connecting = false;
    const refresh = (force = false): void => {
      if (!socket?.connected || disposed) return;
      // Polls must not repeatedly supersede a request that is still within
      // the gateway's timeout. A pet.changed event may supersede it immediately.
      if (galleryReading.current && !force) return;
      void refreshGallery(socket, scope).catch((cause) => {
        if (!disposed)
          setError(cause instanceof Error ? cause.message : String(cause));
      });
    };
    const ensureSocket = async (): Promise<void> => {
      if (disposed || connecting) return;
      if (socket?.connected) {
        refresh();
        return;
      }
      connecting = true;
      galleryRevision.current++;
      galleryReading.current = 0;
      socket?.close();
      socket = null;
      setClient(null);
      try {
        const connected = await openPetGateway(
          profile,
          connectionId,
          (event) => {
            if (event.type === "pet.changed") refresh(true);
          },
        );
        if (disposed || cache.invalidated) {
          connected.close();
          return;
        }
        socket = connected;
        setError("");
        refresh();
      } catch (cause) {
        if (!disposed) {
          setClient(null);
          setError(cause instanceof Error ? cause.message : String(cause));
        }
      } finally {
        connecting = false;
      }
    };
    void ensureSocket();
    const focus = (): void => {
      void ensureSocket();
    };
    window.addEventListener("focus", focus);
    const poll = window.setInterval(() => void ensureSocket(), 12000);
    return () => {
      disposed = true;
      // Invalidate writes that started in the previous connection/profile.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      scopeGeneration.current++;
      window.clearInterval(poll);
      window.removeEventListener("focus", focus);
      socket?.close();
    };
  }, [cache, cacheKey, profile, connectionId, refreshGallery]);

  const pets = useMemo(() => {
    const installed = new Map(gallery?.pets.map((pet) => [pet.slug, pet]));
    const online = catalog.map((pet) => {
      const local = installed.get(pet.slug);
      installed.delete(pet.slug);
      return local
        ? { ...pet, ...local, spritesheetUrl: pet.spritesheetUrl }
        : { ...pet, installed: false, generated: false };
    });
    return [...online, ...installed.values()];
  }, [catalog, gallery]);

  const activeSlug = meta?.enabled ? meta.slug || gallery?.active : undefined;
  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    const matches = pets.filter((pet) =>
      `${pet.displayName} ${pet.slug}`.toLowerCase().includes(term),
    );
    const activeIndex = matches.findIndex((pet) => pet.slug === activeSlug);
    if (activeIndex > 0) {
      const [active] = matches.splice(activeIndex, 1);
      matches.unshift(active);
    }
    return matches.slice(0, 48);
  }, [pets, query, activeSlug]);

  useEffect(() => {
    if (!client) return;
    thumbScope.current = { attempted: new Map(), disposed: false };
    const scope = thumbScope.current;
    return () => {
      scope.disposed = true;
    };
  }, [client, profile]);

  useEffect(() => {
    if (!client) return;
    const scope = thumbScope.current;
    if (!scope || scope.disposed) return;
    for (const pet of visible) {
      const key = petThumbnailKey(pet);
      const previous = scope.attempted.get(key);
      if (thumbs.has(key) || (previous && Date.now() < previous.retryAt))
        continue;
      const pending = { retryAt: Infinity };
      scope.attempted.set(key, pending);
      const isCurrent = (): boolean =>
        !cache.invalidated &&
        !scope.disposed &&
        scope.attempted.get(key) === pending;
      const retryLater = (): void => {
        if (isCurrent()) pending.retryAt = Date.now() + 10000;
      };
      void petRequest<{ dataUri?: string }>(client, profile, "pet.thumb", {
        slug: pet.slug,
        ...(pet.spritesheetUrl ? { url: pet.spritesheetUrl } : {}),
      })
        .then((thumb) => {
          if (!isCurrent()) return;
          if (!thumb.dataUri) {
            retryLater();
            return;
          }
          scope.attempted.delete(key);
          const next = new Map(cache.snapshot.thumbs);
          next.set(key, thumb.dataUri);
          if (next.size > PET_THUMBNAIL_CACHE_LIMIT) {
            const oldest = next.keys().next().value;
            if (oldest !== undefined) next.delete(oldest);
          }
          updateSnapshot({ thumbs: next });
        })
        .catch(retryLater);
    }
  }, [cache, client, profile, visible, thumbs, updateSnapshot]);

  const mutate = useCallback<MutatePet>(
    async (method, params = {}) => {
      if (cache.invalidated || !client || operationPending.current) return null;
      const scope = scopeGeneration.current;
      // A read that started before this mutation is no longer authoritative.
      galleryRevision.current++;
      operationPending.current = true;
      setBusy(true);
      setError("");
      try {
        const result = await petRequest<{ slug?: string }>(
          client,
          profile,
          method,
          params,
        );
        if (cache.invalidated || scopeGeneration.current !== scope) return null;
        window.dispatchEvent(
          new CustomEvent("hermes-pet-changed", {
            detail: { profile, connectionId },
          }),
        );
        await refreshGallery(
          client,
          scope,
          method !== "pet.scale" || catalog.length === 0,
        );
        return scopeGeneration.current === scope ? result : null;
      } catch (cause) {
        if (scopeGeneration.current === scope)
          setError(cause instanceof Error ? cause.message : String(cause));
        return null;
      } finally {
        if (scopeGeneration.current === scope) {
          operationPending.current = false;
          setBusy(false);
        }
      }
    },
    [cache, catalog.length, client, connectionId, profile, refreshGallery],
  );

  const download = useCallback(
    async (slug: string): Promise<void> => {
      if (cache.invalidated || !client || operationPending.current) return;
      const scope = scopeGeneration.current;
      operationPending.current = true;
      setBusy(true);
      try {
        const exported = await petRequest<{
          filename: string;
          zipBase64: string;
        }>(client, profile, "pet.export", { slug });
        if (cache.invalidated || scopeGeneration.current !== scope) return;
        const bytes = Uint8Array.from(atob(exported.zipBase64), (char) =>
          char.charCodeAt(0),
        );
        const url = URL.createObjectURL(
          new Blob([bytes], { type: "application/zip" }),
        );
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = exported.filename;
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (cause) {
        if (scopeGeneration.current === scope)
          setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        if (scopeGeneration.current === scope) {
          operationPending.current = false;
          setBusy(false);
        }
      }
    },
    [cache, client, profile],
  );

  const openPet = useCallback(
    (pet: PetSelection, trigger: HTMLButtonElement): void => {
      cardTrigger.current = trigger;
      setSelection(pet);
      setError("");
    },
    [],
  );
  const closePet = (): void => setSelection(null);
  const selectedPet = pets.find((pet) => pet.slug === selection?.slug);

  return (
    <div className="settings-modal-pane">
      <p className="settings-section-intro">{t("settings.pet.hint")}</p>
      {!selection && error && (
        <p role="alert" className="pet-settings-error">
          {error}
        </p>
      )}
      {!gallery && !error && (
        <p role="status" className="settings-field-hint">
          {t("settings.pet.loading")}
        </p>
      )}
      {gallery && (
        <section className="pet-settings-catalog">
          <div className="pet-settings-search">
            <Search size={15} aria-hidden="true" />
            <input
              ref={searchRef}
              type="search"
              className="input"
              aria-label={t("settings.pet.search")}
              placeholder={t("settings.pet.search")}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          {visible.length > 0 ? (
            <div className="pet-settings-gallery">
              {visible.map((pet) => (
                <PetGalleryCard
                  key={pet.slug}
                  slug={pet.slug}
                  name={pet.displayName}
                  installed={pet.installed}
                  active={activeSlug === pet.slug}
                  thumb={thumbs.get(petThumbnailKey(pet))}
                  onOpen={openPet}
                />
              ))}
            </div>
          ) : query.trim() ? (
            <p role="status" className="pet-settings-empty">
              {t("common.noResults")}
            </p>
          ) : null}
        </section>
      )}
      <AppModal
        open={selection !== null}
        onOpenChange={(open) => {
          if (!open) closePet();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const trigger = cardTrigger.current;
          if (trigger?.isConnected) trigger.focus({ preventScroll: true });
          else searchRef.current?.focus({ preventScroll: true });
        }}
        className="pet-details-modal"
        overlayClassName="pet-details-overlay"
        labelledBy={detailTitleId}
      >
        {selection && (
          <PetDetails
            titleId={detailTitleId}
            pet={selectedPet ?? selection}
            thumb={selectedPet && thumbs.get(petThumbnailKey(selectedPet))}
            active={activeSlug === selection.slug}
            scale={meta?.scale ?? 0.33}
            disabled={busy || !client || !selectedPet}
            error={error}
            mutate={mutate}
            onDownload={download}
            onRenamed={(slug, renamed) => {
              setSelection((current) =>
                current?.slug === slug ? renamed : current,
              );
            }}
            onRemoved={(slug) => {
              setSelection((current) =>
                current?.slug === slug ? null : current,
              );
            }}
            onClose={closePet}
          />
        )}
      </AppModal>
    </div>
  );
}

const PetGalleryCard = memo(function PetGalleryCard({
  slug,
  name,
  installed,
  active,
  thumb,
  onOpen,
}: {
  slug: string;
  name: string;
  installed: boolean;
  active: boolean;
  thumb?: string;
  onOpen: (pet: PetSelection, trigger: HTMLButtonElement) => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const status = active ? "active" : installed ? "installed" : "available";

  return (
    <button
      type="button"
      className={`pet-settings-card${active ? " active" : ""}`}
      aria-haspopup="dialog"
      onClick={(event) =>
        onOpen({ slug, displayName: name }, event.currentTarget)
      }
    >
      <span className="pet-settings-preview" aria-hidden="true">
        {thumb ? <img src={thumb} alt="" /> : <PawPrint size={25} />}
      </span>
      <span className="pet-settings-name" title={name}>
        {name}
      </span>
      <span className="pet-settings-status">
        {active && <Check size={12} aria-hidden="true" />}
        {t(`settings.pet.${status}`)}
      </span>
    </button>
  );
});

function PetDetails({
  titleId,
  pet,
  thumb,
  active,
  scale,
  disabled,
  error,
  mutate,
  onDownload,
  onRenamed,
  onRemoved,
  onClose,
}: {
  titleId: string;
  pet: PetSelection & Partial<Pick<PetGalleryEntry, "installed" | "generated">>;
  thumb?: string;
  active: boolean;
  scale: number;
  disabled: boolean;
  error: string;
  mutate: MutatePet;
  onDownload: (slug: string) => Promise<void>;
  onRenamed: (slug: string, renamed: PetSelection) => void;
  onRemoved: (slug: string) => void;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const [rename, setRename] = useState<string | null>(null);
  const { slug, displayName, installed, generated } = pet;
  const status = active ? "active" : installed ? "installed" : "available";

  return (
    <>
      <header className="pet-details-header">
        <div>
          <AppModalTitle id={titleId} className="pet-details-title">
            {displayName}
          </AppModalTitle>
          <p className="pet-details-status">{t(`settings.pet.${status}`)}</p>
        </div>
        <button
          type="button"
          className="settings-modal-close"
          aria-label={t("common.close")}
          onClick={onClose}
        >
          <X size={18} aria-hidden="true" />
        </button>
      </header>
      <PetDisplayControls
        thumb={thumb}
        active={active}
        scale={scale}
        disabled={disabled}
        onToggle={(show) =>
          void mutate(show ? "pet.select" : "pet.disable", show ? { slug } : {})
        }
        onScale={(value) => mutate("pet.scale", { scale: value })}
      />
      {error && (
        <p role="alert" className="pet-settings-error">
          {error}
        </p>
      )}
      {installed && rename === null && (
        <div className="pet-details-actions">
          {generated && (
            <>
              <button
                type="button"
                className="btn-ghost"
                disabled={disabled}
                onClick={() => setRename(displayName)}
              >
                {t("settings.pet.rename")}
              </button>
              <button
                type="button"
                className="btn-ghost"
                disabled={disabled}
                onClick={() => void onDownload(slug)}
              >
                {t("settings.pet.export")}
              </button>
            </>
          )}
          <button
            type="button"
            className="btn-ghost pet-details-remove"
            disabled={disabled}
            onClick={() => {
              if (
                window.confirm(
                  t("settings.pet.confirmRemove", { name: displayName }),
                )
              )
                void mutate("pet.remove", { slug }).then((result) => {
                  if (result) onRemoved(slug);
                });
            }}
          >
            {t("settings.pet.remove")}
          </button>
        </div>
      )}
      {rename !== null && (
        <form
          className="pet-details-rename"
          onSubmit={(event) => {
            event.preventDefault();
            const name = rename.trim();
            if (!name) return;
            void mutate("pet.rename", { slug, name }).then((result) => {
              if (!result) return;
              onRenamed(slug, { slug: result.slug ?? slug, displayName: name });
              setRename(null);
            });
          }}
        >
          <input
            className="input"
            aria-label={t("settings.pet.rename")}
            value={rename}
            disabled={disabled}
            autoFocus
            onChange={(event) => setRename(event.target.value)}
          />
          <div className="pet-details-actions">
            <button
              type="button"
              className="btn-ghost"
              disabled={disabled}
              onClick={() => setRename(null)}
            >
              {t("common.cancel")}
            </button>
            <button
              type="submit"
              className="btn btn-sm btn-secondary"
              disabled={disabled || !rename.trim()}
            >
              {t("common.save")}
            </button>
          </div>
        </form>
      )}
    </>
  );
}

function PetDisplayControls({
  thumb,
  active,
  scale,
  disabled,
  onToggle,
  onScale,
}: {
  thumb?: string;
  active: boolean;
  scale: number;
  disabled: boolean;
  onToggle: (show: boolean) => void;
  onScale: (scale: number) => ReturnType<MutatePet>;
}): React.JSX.Element {
  const { t } = useI18n();
  const [draft, setDraft] = useState<number | null>(null);
  useEffect(() => {
    if (!active) setDraft(null);
  }, [active]);

  const value = active ? (draft ?? scale) : scale;
  const commit = (): void => {
    if (!active || disabled || draft === null) return;
    if (draft === scale) setDraft(null);
    else void onScale(draft).finally(() => setDraft(null));
  };

  return (
    <>
      <div className="pet-details-preview" aria-hidden="true">
        {thumb ? (
          <img src={thumb} alt="" width={Math.round(60 + value * 22)} />
        ) : (
          <PawPrint size={38} />
        )}
      </div>
      <div className="settings-group">
        <div className="settings-row">
          <div className="settings-row-label">{t("settings.pet.enabled")}</div>
          <div className="settings-row-control">
            <Toggle
              checked={active}
              label={t("settings.pet.enabled")}
              disabled={disabled}
              onCheckedChange={onToggle}
            />
          </div>
        </div>
        {active && (
          <div className="settings-row">
            <div className="settings-row-label">{t("settings.pet.scale")}</div>
            <div className="settings-row-control pet-settings-size">
              <input
                aria-label={t("settings.pet.scale")}
                aria-disabled={disabled}
                className="pet-settings-range"
                type="range"
                min="0.1"
                max="3"
                step="0.01"
                value={value}
                onChange={(event) => {
                  if (!disabled) setDraft(event.currentTarget.valueAsNumber);
                }}
                onPointerUp={commit}
                onPointerCancel={() => setDraft(null)}
                onKeyUp={commit}
                onBlur={commit}
              />
              <span className="pet-settings-size-value" aria-hidden="true">
                {value.toFixed(2)}×
              </span>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
