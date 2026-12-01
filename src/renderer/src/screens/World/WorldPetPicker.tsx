import { useEffect, useId, useRef, useState, type ReactElement } from "react";
import { PawPrint, X } from "lucide-react";
import { AppModal, AppModalTitle } from "../../components/modal/AppModal";
import { useI18n } from "../../components/useI18n";
import {
  DEFAULT_WORLD_PET,
  isWorldLibraryPetId,
  isWorldPetId,
  WORLD_PET_IDS,
  type WorldLibraryPet,
  type WorldPetId,
  type WorldPetLibraryPage,
} from "../../../../shared/world";
import { loadWorldPetFrame } from "./worldPetFrame";
import { worldPetSprites } from "./worldPetSprites";
import "./worldPetPicker.css";

export function useLibraryPetDisplay(petId: WorldPetId): {
  pet: WorldLibraryPet;
  image: string;
} | null {
  const [display, setDisplay] = useState<{
    pet: WorldLibraryPet;
    image: string;
  } | null>(null);

  useEffect(() => {
    if (!isWorldLibraryPetId(petId) || !window.hermesAPI.worldPetLibrary)
      return;
    let current = true;
    void window.hermesAPI
      .worldPetLibrary({ ids: [petId] })
      .then(async ({ pets }) => {
        const pet = pets.find(({ id }) => id === petId);
        if (!pet || !current) return;
        const image = await loadWorldPetFrame(pet).then(
          (frame) => frame.toDataURL(),
          () => worldPetSprites[DEFAULT_WORLD_PET],
        );
        if (current) setDisplay({ pet, image });
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [petId]);

  return display?.pet.id === petId ? display : null;
}

function WorldLibraryPetThumbnail({
  pet,
  size,
}: {
  pet: WorldLibraryPet;
  size: number;
}): ReactElement {
  const [image, setImage] = useState<string>();

  useEffect(() => {
    let ignore = false;
    void loadWorldPetFrame(pet)
      .then((frame) => {
        if (!ignore) setImage(frame.toDataURL());
      })
      .catch(() => {});
    return () => {
      ignore = true;
    };
  }, [pet]);

  return (
    <span
      className="world-pet-library-thumbnail"
      aria-hidden="true"
      style={{ width: size, height: size }}
    >
      {image ? <img src={image} alt="" /> : <PawPrint size={size / 2} />}
    </span>
  );
}

function WorldPetLibrary({
  selected,
  close,
  onPick,
  returnFocus,
}: {
  selected: WorldPetId;
  close: () => void;
  onPick: (id: WorldPetId) => void;
  returnFocus: () => void;
}): ReactElement {
  const { t } = useI18n();
  const titleId = useId();
  const [open, setOpen] = useState(true);
  const [search, setSearch] = useState({ query: "", page: 1 });
  const [result, setResult] = useState<WorldPetLibraryPage | null>(null);
  const [failed, setFailed] = useState(false);
  const catalogAvailable = Boolean(window.hermesAPI.worldPetLibrary);
  const [draft, setDraft] = useState<WorldLibraryPet | null>(null);
  const highlighted = draft?.id ?? selected;

  useEffect(() => {
    if (!catalogAvailable) {
      setFailed(true);
      return;
    }
    let ignore = false;
    const timer = setTimeout(
      () => {
        void window.hermesAPI
          .worldPetLibrary(search)
          .then((page) => {
            if (!ignore) setResult(page);
          })
          .catch(() => {
            if (!ignore) setFailed(true);
          });
      },
      search.query ? 180 : 0,
    );
    return () => {
      ignore = true;
      clearTimeout(timer);
    };
  }, [catalogAvailable, search]);

  function browse(query: string, page: number): void {
    setResult(null);
    setFailed(false);
    setSearch({ query, page });
  }

  function pick(id: WorldPetId): void {
    if (id !== selected) onPick(id);
    setOpen(false);
  }

  return (
    <AppModal
      open={open}
      onOpenChange={setOpen}
      onExitComplete={close}
      className="world-pet-library"
      overlayClassName="world-pet-library-overlay"
      labelledBy={titleId}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        returnFocus();
      }}
    >
      <header className="world-pet-library-heading">
        <AppModalTitle id={titleId}>{t("agents.world.library")}</AppModalTitle>
        <button
          className="btn btn-secondary btn-sm"
          type="button"
          aria-label={t("common.close")}
          onClick={() => setOpen(false)}
        >
          <X size={16} aria-hidden />
        </button>
      </header>
      <div className="world-pet-library-bundled">
        {WORLD_PET_IDS.map((id) => (
          <button
            key={id}
            className="btn btn-secondary"
            type="button"
            aria-pressed={id === highlighted}
            onClick={() => pick(id)}
          >
            <img src={worldPetSprites[id]} alt="" width={30} height={30} />
            {t(`agents.world.pets.${id}`)}
          </button>
        ))}
      </div>
      <label className="world-pet-library-search">
        {t("agents.world.librarySearch")}
        <input
          type="search"
          autoFocus
          maxLength={100}
          value={search.query}
          onChange={(event) => browse(event.target.value, 1)}
        />
      </label>
      {failed && (
        <div className="world-pet-library-page">
          <p role="alert">
            {t(
              catalogAvailable
                ? "agents.world.libraryUnavailable"
                : "navigation.worldAgents.petRestartError",
            )}
          </p>
          {catalogAvailable && (
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              onClick={() => browse(search.query, search.page)}
            >
              {t("common.retry")}
            </button>
          )}
        </div>
      )}
      {!failed && !result && (
        <p role="status">{t("agents.world.libraryLoading")}</p>
      )}
      {result?.pets.length === 0 && <p>{t("agents.world.libraryEmpty")}</p>}
      {!!result?.pets.length && (
        <ul className="world-pet-library-results">
          {result.pets.map((pet) => (
            <li key={pet.id}>
              <button
                type="button"
                aria-pressed={highlighted === pet.id}
                onClick={() => setDraft(pet)}
              >
                <WorldLibraryPetThumbnail pet={pet} size={64} />
                <span className="world-pet-library-name" title={pet.name}>
                  {pet.name}
                </span>
                {pet.creator && (
                  <small title={pet.creator}>{pet.creator}</small>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      {(search.page > 1 || result?.hasMore) && (
        <div className="world-pet-library-page">
          <button
            type="button"
            className="btn btn-sm btn-secondary"
            disabled={search.page === 1}
            onClick={() => browse(search.query, search.page - 1)}
          >
            {t("navigation.worldConnections.previous")}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-secondary"
            disabled={!result?.hasMore}
            onClick={() => browse(search.query, search.page + 1)}
          >
            {t("navigation.worldConnections.next")}
          </button>
        </div>
      )}
      {draft && (
        <div className="world-pet-library-preview">
          <WorldLibraryPetThumbnail key={draft.id} pet={draft} size={40} />
          <div>
            <strong>{draft.name}</strong>
            <a
              href={`https://petdex.dev/pets/${draft.id.slice(7)}`}
              target="_blank"
              rel="noreferrer"
            >
              {t("agents.world.viewOnPetdex")}
            </a>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => pick(draft.id)}
          >
            {t("agents.world.usePet")}
          </button>
        </div>
      )}
    </AppModal>
  );
}

// @lat: [[world-preview#Pet library]]
export default function WorldPetPicker({
  petId,
  disabled,
  onPick,
}: {
  petId: WorldPetId | null | undefined;
  disabled: boolean;
  onPick: (id: WorldPetId) => void;
}): ReactElement {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const selected = isWorldPetId(petId) ? petId : DEFAULT_WORLD_PET;
  const libraryDisplay = useLibraryPetDisplay(selected);
  const fromLibrary = isWorldLibraryPetId(selected);
  const image = fromLibrary
    ? (libraryDisplay?.image ?? worldPetSprites[DEFAULT_WORLD_PET])
    : worldPetSprites[selected];
  const name = fromLibrary
    ? (libraryDisplay?.pet.name ?? selected.slice(7).replaceAll("-", " "))
    : t(`agents.world.pets.${selected}`);

  return (
    <div className="world-pet-picker">
      <div className="world-pet-current">
        <img src={image} alt="" width={28} height={28} />
        <span>{name}</span>
        <button
          ref={trigger}
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={disabled}
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
        >
          {t("agents.world.browsePets")}
        </button>
      </div>
      {open && (
        <WorldPetLibrary
          selected={selected}
          onPick={onPick}
          close={() => setOpen(false)}
          returnFocus={() => trigger.current?.focus()}
        />
      )}
    </div>
  );
}
