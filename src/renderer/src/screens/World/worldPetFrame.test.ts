import { afterEach, expect, it, vi } from "vitest";
import type { WorldLibraryPet } from "../../../../shared/world";
import { loadWorldPetFrame } from "./worldPetFrame";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// @lat: [[world-preview#Pet library#Undersized previews use the catalog sprite]]
it("uses a valid spritesheet when the generated preview is too small to crop", async () => {
  const pet: WorldLibraryPet = {
    id: "petdex:small-preview",
    spritesheetUrl: "https://assets.petdex.dev/pets/small-preview/sheet.webp",
    name: "Small Preview",
    creator: null,
  };
  const decoded: string[] = [];
  vi.stubGlobal(
    "Image",
    class {
      src = "";
      get naturalWidth(): number {
        return this.src.endsWith("/preview.webp") ? 80 : 192;
      }
      get naturalHeight(): number {
        return this.src.endsWith("/preview.webp") ? 80 : 208;
      }
      async decode(): Promise<void> {
        decoded.push(this.src);
      }
    },
  );
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage,
  } as unknown as ReturnType<HTMLCanvasElement["getContext"]>);

  await expect(loadWorldPetFrame(pet)).resolves.toBeInstanceOf(
    HTMLCanvasElement,
  );
  expect(decoded).toEqual([
    "https://assets.petdex.dev/pets/small-preview/preview.webp",
    pet.spritesheetUrl,
  ]);
  expect(drawImage).toHaveBeenCalledWith(
    expect.objectContaining({ src: pet.spritesheetUrl }),
    0,
    0,
    192,
    208,
    expect.any(Number),
    0,
    expect.any(Number),
    80,
  );
});
