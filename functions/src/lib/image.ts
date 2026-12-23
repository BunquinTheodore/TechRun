// Image files people upload (pure): what a file really is, and a lossless clean up that copies the picture and leaves
// everything else behind: location, serial numbers, thumbnails, comments, and any data placed after the image.
import { crc32 } from "node:zlib";
import { buildExif, readKeptTags } from "../pipeline/exif";

export type ImageType = "image/jpeg" | "image/png" | "image/webp";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const text = (b: Buffer, from: number, to: number) => b.toString("latin1", from, to);

/** The type the content shows, whatever the file name or the declared type says. null for anything else. */
export function sniffImageType(b: Buffer): ImageType | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.subarray(0, 8).equals(PNG_SIGNATURE)) return "image/png";
  if (text(b, 0, 4) === "RIFF" && text(b, 8, 12) === "WEBP") return "image/webp";
  return null;
}

/* ---------- JPEG ---------- */

const SOI = Buffer.from([0xff, 0xd8]);
const EOI = Buffer.from([0xff, 0xd9]);
const EXIF_HEADER = Buffer.from("Exif\0\0", "latin1");

function jpegSegment(marker: number, body: Buffer): Buffer {
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
}

/** End of the compressed data that starts at `from`: the next marker that is not a stuffed byte or a restart. */
function scanEnd(b: Buffer, from: number): number {
  for (let at = b.indexOf(0xff, from); at >= 0 && at + 1 < b.length; at = b.indexOf(0xff, at)) {
    const next = b[at + 1];
    if (next === 0xff) at += 1;
    else if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) at += 2;
    else return at;
  }
  return b.length;
}

function cleanJpeg(b: Buffer): Buffer {
  const picture: Buffer[] = [];
  let jfif: Buffer | null = null;
  let exif: Buffer | null = null;
  let at = SOI.length;
  while (at < b.length) {
    if (b[at] !== 0xff) throw new Error("JPEG: a marker was expected");
    while (b[at + 1] === 0xff) at += 1;
    const marker = b[at + 1];
    if (marker === 0xd9) break;
    const end = at + 2 + b.readUInt16BE(at + 2);
    if (end < at + 4 || end > b.length) throw new Error("JPEG: a segment runs past the end");
    const body = b.subarray(at + 4, end);
    if (marker === 0xda) {
      const stop = scanEnd(b, end);
      picture.push(b.subarray(at, stop));
      at = stop;
      continue;
    }
    if (marker === 0xe0 && text(body, 0, 5) === "JFIF\0" && body.length >= 14) {
      // 12 bytes of version and density, then a thumbnail size of 0 x 0.
      jfif ??= jpegSegment(marker, Buffer.concat([body.subarray(0, 12), Buffer.alloc(2)]));
    } else if (marker === 0xe1 && body.subarray(0, 6).equals(EXIF_HEADER)) {
      exif ??= buildExif(readKeptTags(body));
    } else if (
      marker < 0xe0 ||
      (marker === 0xe2 && text(body, 0, 12) === "ICC_PROFILE\0") ||
      (marker === 0xee && text(body, 0, 5) === "Adobe")
    ) {
      // Tables, frame headers, and the two application segments that decide how colours are shown.
      picture.push(b.subarray(at, end));
    }
    at = end;
  }
  if (picture.length === 0) throw new Error("JPEG: no picture");
  return Buffer.concat([SOI, ...(jfif ? [jfif] : []), ...(exif ? [jpegSegment(0xe1, Buffer.concat([EXIF_HEADER, exif]))] : []), ...picture, EOI]);
}

/* ---------- PNG ---------- */

/** The picture and the chunks that decide how it is shown. */
const PNG_KEEP = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "cICP", "sBIT", "bKGD", "pHYs"]);

function pngChunk(type: string, body: Buffer): Buffer {
  const named = Buffer.concat([Buffer.from(type, "latin1"), body]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  const check = Buffer.alloc(4);
  check.writeUInt32BE(crc32(named));
  return Buffer.concat([length, named, check]);
}

function cleanPng(b: Buffer): Buffer {
  const chunks: Buffer[] = [];
  let exif: Buffer | null = null;
  let type = "";
  for (let at = PNG_SIGNATURE.length; type !== "IEND"; ) {
    const end = at + 12 + b.readUInt32BE(at);
    if (end > b.length) throw new Error("PNG: a chunk runs past the end");
    type = text(b, at + 4, at + 8);
    if (chunks.length === 0 && type !== "IHDR") throw new Error("PNG: the header is missing");
    if (PNG_KEEP.has(type)) chunks.push(b.subarray(at, end));
    else if (type === "eXIf") exif ??= buildExif(readKeptTags(b.subarray(at + 8, end - 4)));
    at = end;
  }
  const [header, ...rest] = chunks;
  return Buffer.concat([PNG_SIGNATURE, header, ...(exif ? [pngChunk("eXIf", exif)] : []), ...rest]);
}

/* ---------- WebP ---------- */

const WEBP_KEEP = new Set(["VP8X", "VP8 ", "VP8L", "ALPH", "ICCP", "ANIM", "ANMF"]);
const VP8X_HAS_EXIF = 0x08;
const VP8X_HAS_XMP = 0x04;

function riffChunk(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.write(type, "latin1");
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body, Buffer.alloc(body.length % 2)]);
}

function cleanWebp(b: Buffer): Buffer {
  const chunks: { type: string; body: Buffer }[] = [];
  let exif: Buffer | null = null;
  const stop = Math.min(b.length, 8 + b.readUInt32LE(4));
  for (let at = 12; at + 8 <= stop; ) {
    const type = text(b, at, at + 4);
    const end = at + 8 + b.readUInt32LE(at + 4);
    if (end > b.length) throw new Error("WebP: a chunk runs past the end");
    const body = b.subarray(at + 8, end);
    if (WEBP_KEEP.has(type)) chunks.push({ type, body });
    else if (type === "EXIF") exif ??= buildExif(readKeptTags(body));
    at = end + (end % 2);
  }
  if (!chunks.some((c) => c.type !== "VP8X")) throw new Error("WebP: no picture");
  const extended = chunks.find((c) => c.type === "VP8X");
  if (extended) {
    extended.body = Buffer.from(extended.body);
    extended.body[0] = (extended.body[0] & ~(VP8X_HAS_EXIF | VP8X_HAS_XMP)) | (exif ? VP8X_HAS_EXIF : 0);
  }
  const body = Buffer.concat([
    Buffer.from("WEBP", "latin1"),
    ...chunks.map((c) => riffChunk(c.type, c.body)),
    ...(extended && exif ? [riffChunk("EXIF", exif)] : []),
  ]);
  return riffChunk("RIFF", body);
}

/**
 * The same picture, byte for byte, without hidden data. Keeps the orientation, the capture time and the
 * photographer's credit (EXIF Artist and Copyright). Cleaning twice changes nothing.
 * Throws when the content is not a well formed JPEG, PNG or WebP.
 */
export function stripHiddenData(input: Buffer): { bytes: Buffer; contentType: ImageType } {
  const contentType = sniffImageType(input);
  if (contentType === "image/jpeg") return { bytes: cleanJpeg(input), contentType };
  if (contentType === "image/png") return { bytes: cleanPng(input), contentType };
  if (contentType === "image/webp") return { bytes: cleanWebp(input), contentType };
  throw new Error("not a JPEG, PNG or WebP image");
}
