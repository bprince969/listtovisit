import sharp from "sharp";

/** Turns an uploaded photo into a web-sized JPEG, upright, without the camera's location data. */
export async function resizePhoto(body: Buffer): Promise<Buffer> {
  return sharp(body).rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 82, mozjpeg: true }).toBuffer();
}

/** Logos keep their see-through background, so they stay PNG. */
export async function resizeLogo(body: Buffer): Promise<Buffer> {
  return sharp(body).rotate().resize({ width: 512, height: 512, fit: "inside", withoutEnlargement: true }).png({ compressionLevel: 9 }).toBuffer();
}

/**
 * A picture someone finished themselves, kept looking as it does. Instagram only takes JPEG. Sharper
 * settings than resizePhoto because these often have small text on them.
 */
export async function finishedPostImage(body: Buffer): Promise<{ jpeg: Buffer; width: number; height: number }> {
  const { data, info } = await sharp(body)
    .rotate()
    .resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 92, chromaSubsampling: "4:4:4" })
    .toBuffer({ resolveWithObject: true });
  return { jpeg: data, width: info.width, height: info.height };
}
