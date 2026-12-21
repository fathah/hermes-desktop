import type { WorldLibraryPet } from "../../../../shared/world";

const frameSize = 80;
const frames = new Map<string, Promise<HTMLCanvasElement>>();

async function decodeImage(url: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.referrerPolicy = "no-referrer";
  image.src = url;
  await image.decode();
  return image;
}

async function cropIdleFrame(pet: WorldLibraryPet): Promise<HTMLCanvasElement> {
  if (
    !/^https:\/\/assets\.petdex\.dev\/[a-z0-9/_-]+\.(webp|png)(?:\?[a-z0-9=&_-]+)?$/i.test(
      pet.spritesheetUrl,
    )
  ) {
    throw new Error("Invalid Petdex sprite URL.");
  }

  const slug = pet.id.slice("petdex:".length);
  const preview = `https://assets.petdex.dev/pets/${encodeURIComponent(slug)}/preview.webp`;
  const image = await decodeImage(preview).catch(() =>
    decodeImage(pet.spritesheetUrl),
  );
  const frameWidth = 192;
  const frameHeight = 208;
  if (image.naturalWidth < frameWidth || image.naturalHeight < frameHeight) {
    throw new Error("Invalid Petdex sprite dimensions.");
  }
  const width = Math.round((frameWidth / frameHeight) * frameSize);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = frameSize;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Cannot draw the World pet.");
  ctx.drawImage(
    image,
    0,
    0,
    frameWidth,
    frameHeight,
    (frameSize - width) / 2,
    0,
    width,
    frameSize,
  );
  return canvas;
}

export function loadWorldPetFrame(
  pet: WorldLibraryPet,
): Promise<HTMLCanvasElement> {
  const cached = frames.get(pet.spritesheetUrl);
  if (cached) return cached;
  if (frames.size >= 128) {
    const oldest = frames.keys().next();
    if (!oldest.done) frames.delete(oldest.value);
  }
  const task = cropIdleFrame(pet).catch((error) => {
    if (frames.get(pet.spritesheetUrl) === task)
      frames.delete(pet.spritesheetUrl);
    throw error;
  });
  frames.set(pet.spritesheetUrl, task);
  return task;
}
