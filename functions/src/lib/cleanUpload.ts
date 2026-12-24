// Files people upload: check what they really are and keep only the picture (see image.ts).
import sharp from "sharp";
import type { bucket } from "../firebase";
import { MAX_IMAGE_PIXELS } from "../config";
import { sniffImageType, stripHiddenData, type ImageType } from "./image";

export interface CleanImage {
  bytes: Buffer;
  contentType: ImageType;
}

type StorageFile = ReturnType<ReturnType<typeof bucket>["file"]>;

/** The same picture without hidden data, or null when the content is not a JPEG, PNG or WebP image that opens. */
export async function cleanImage(input: Buffer): Promise<CleanImage | null> {
  const contentType = sniffImageType(input);
  if (!contentType) return null;
  const options = { failOn: "error", limitInputPixels: MAX_IMAGE_PIXELS } as const;
  try {
    const clean = stripHiddenData(input);
    await sharp(clean.bytes, options).metadata();
    return clean;
  } catch {
    // An unusual file: save the picture again (sharp writes no metadata) instead of refusing it.
    const picture = sharp(input, options).rotate();
    const again = contentType === "image/png" ? picture.png() : contentType === "image/webp" ? picture.webp({ quality: 95 }) : picture.jpeg({ quality: 95 });
    return again.toBuffer().then((bytes) => ({ bytes, contentType }), () => null);
  }
}

/**
 * Saves the clean picture over the exact upload it came from, with a type and headers the server chose. Returns the
 * generation of the saved object.
 */
export async function saveOverUpload(file: StorageFile, generation: string, clean: CleanImage, customMetadata: Record<string, string> = {}): Promise<string> {
  await file.save(clean.bytes, {
    resumable: false,
    contentType: clean.contentType,
    preconditionOpts: { ifGenerationMatch: Number(generation) },
    metadata: { cacheControl: "private, max-age=0, no-store", contentDisposition: "inline", metadata: customMetadata },
  });
  return String(file.metadata.generation ?? "");
}
