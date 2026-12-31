import type { ReactElement } from "react";
import {
  DEFAULT_WORLD_PET,
  isWorldLibraryPetId,
  type WorldPinIdentity,
} from "../../../../shared/world";
import { useLibraryPetDisplay } from "./WorldPetPicker";
import { worldPetSprites } from "./worldPetSprites";

export default function WorldAgentAvatar({
  petId,
  color,
}: Pick<WorldPinIdentity, "petId" | "color">): ReactElement {
  const pet = petId ?? DEFAULT_WORLD_PET;
  const libraryDisplay = useLibraryPetDisplay(pet);
  const sprite = isWorldLibraryPetId(pet)
    ? (libraryDisplay?.image ?? worldPetSprites[DEFAULT_WORLD_PET])
    : worldPetSprites[pet];

  return (
    <span
      className="world-agent-avatar"
      style={{ borderColor: color }}
      aria-hidden
    >
      <img src={sprite} alt="" draggable={false} />
    </span>
  );
}
