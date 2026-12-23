// Minimal pure EXIF reader and writer. Reads the capture time (DateTimeOriginal, with OffsetTimeOriginal when
// present) and the few tags a delivered photo keeps, and writes those back as a fresh block. No extra dependency.

/** Offset assumed for camera clocks that record no time zone. TechRun runs in the Philippines (UTC+8). */
export const DEFAULT_CAMERA_UTC_OFFSET = "+08:00";

const TAG_ORIENTATION = 0x0112;
const TAG_DATETIME = 0x0132;
const TAG_ARTIST = 0x013b;
const TAG_COPYRIGHT = 0x8298;
const TAG_EXIF_IFD = 0x8769;
const TAG_EXIF_VERSION = 0x9000;
const TAG_DATETIME_ORIGINAL = 0x9003;
const TAG_DATETIME_DIGITIZED = 0x9004;
const TAG_OFFSET_TIME_ORIGINAL = 0x9011;
const TYPE_ASCII = 2;
const TYPE_SHORT = 3;
const TYPE_LONG = 4;
const TYPE_UNDEFINED = 7;
const TYPE_IFD = 13;
const MAX_IFD_ENTRIES = 512;
const MAX_CREDIT_CHARS = 200;

interface Reader {
  buf: Buffer;
  le: boolean;
  base: number;
}

function u16(r: Reader, at: number): number {
  return r.le ? r.buf.readUInt16LE(at) : r.buf.readUInt16BE(at);
}
function u32(r: Reader, at: number): number {
  return r.le ? r.buf.readUInt32LE(at) : r.buf.readUInt32BE(at);
}

type IfdEntries = Map<number, { type: number; count: number; valueAt: number; inlineAt: number }>;

function readIfd(r: Reader, offset: number): IfdEntries {
  const out: IfdEntries = new Map();
  const at = r.base + offset;
  if (at + 2 > r.buf.length) return out;
  const n = Math.min(u16(r, at), MAX_IFD_ENTRIES);
  for (let i = 0; i < n; i += 1) {
    const e = at + 2 + i * 12;
    if (e + 12 > r.buf.length) break;
    const type = u16(r, e + 2);
    const count = u32(r, e + 4);
    // Values over 4 bytes live at an offset; ASCII of 4 bytes or fewer sits inline.
    const valueAt = type === TYPE_ASCII && count <= 4 ? e + 8 : r.base + u32(r, e + 8);
    out.set(u16(r, e), { type, count, valueAt, inlineAt: e + 8 });
  }
  return out;
}

function readAscii(r: Reader, entries: IfdEntries, tag: number): string | null {
  const e = entries.get(tag);
  if (!e || e.type !== TYPE_ASCII || e.count === 0) return null;
  const end = e.valueAt + e.count;
  if (e.valueAt < 0 || end > r.buf.length) return null;
  // Only plain spaces are trimmed: the text is often UTF-8 inside, and its bytes must survive a copy.
  return r.buf.toString("latin1", e.valueAt, end).replace(/\0+$/, "").replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "") || null;
}

/** "2027:03:14 06:30:05" plus optional "+08:00" to a Date; null when malformed or zeroed. */
export function parseExifDate(value: string | null, offset: string | null = null): Date | null {
  if (!value) return null;
  const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m;
  if (y === "0000" || mo === "00" || d === "00") return null;
  if (Number(mo) > 12 || Number(d) > 31 || Number(h) > 23 || Number(mi) > 59 || Number(s) > 59) return null;
  const tz = offset && /^[+-]\d{2}:\d{2}$/.test(offset.trim()) ? offset.trim() : DEFAULT_CAMERA_UTC_OFFSET;
  const date = new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}${tz}`);
  return Number.isNaN(date.getTime()) ? null : date;
}

interface ExifBlock {
  r: Reader;
  ifd0: IfdEntries;
  exifIfd: IfdEntries;
}

/** Opens a raw EXIF block (with or without the "Exif\0\0" header); null when it is not one. May throw on broken offsets. */
function openExif(exif: Buffer | undefined | null): ExifBlock | null {
  if (!exif || exif.length < 8) return null;
  const base = exif.subarray(0, 6).toString("latin1") === "Exif\0\0" ? 6 : 0;
  const order = exif.subarray(base, base + 2).toString("latin1");
  if (order !== "II" && order !== "MM") return null;
  const r: Reader = { buf: exif, le: order === "II", base };
  if (u16(r, base + 2) !== 42) return null;
  const ifd0 = readIfd(r, u32(r, base + 4));
  const exifPtr = ifd0.get(TAG_EXIF_IFD);
  const exifIfd: IfdEntries =
    exifPtr && (exifPtr.type === TYPE_LONG || exifPtr.type === TYPE_IFD) ? readIfd(r, u32(r, exifPtr.inlineAt)) : new Map();
  return { r, ifd0, exifIfd };
}

/** The first usable capture time in the block, as the camera wrote it, with its UTC offset when there is one. */
function captureTimeText({ r, ifd0, exifIfd }: ExifBlock): { text: string; offset: string | null } | null {
  const offset = readAscii(r, exifIfd, TAG_OFFSET_TIME_ORIGINAL);
  const candidates = [
    { text: readAscii(r, exifIfd, TAG_DATETIME_ORIGINAL), offset },
    { text: readAscii(r, exifIfd, TAG_DATETIME_DIGITIZED), offset },
    { text: readAscii(r, ifd0, TAG_DATETIME), offset: null },
  ];
  for (const { text, offset: zone } of candidates) if (text && parseExifDate(text, zone)) return { text, offset: zone };
  return null;
}

/** Capture time from a raw EXIF block. Never throws. */
export function readCaptureTime(exif: Buffer | undefined | null): Date | null {
  try {
    const block = openExif(exif);
    const found = block && captureTimeText(block);
    return found ? parseExifDate(found.text, found.offset) : null;
  } catch {
    return null;
  }
}

/* ---------- the tags a delivered photo keeps ---------- */

/** Everything else (location, serial numbers, maker notes, thumbnails) is left behind. */
export interface KeptTags {
  /** 2..8 when the picture must be turned to show upright; null when it is upright. */
  orientation: number | null;
  artist: string | null;
  copyright: string | null;
  /** "2027:03:14 06:30:05", the camera's local time. */
  takenAt: string | null;
  takenAtOffset: string | null;
}

export function readKeptTags(exif: Buffer | undefined | null): KeptTags {
  const none: KeptTags = { orientation: null, artist: null, copyright: null, takenAt: null, takenAtOffset: null };
  try {
    const block = openExif(exif);
    if (!block) return none;
    const { r, ifd0 } = block;
    const turn = ifd0.get(TAG_ORIENTATION);
    const orientation = turn?.type === TYPE_SHORT ? u16(r, turn.inlineAt) : 1;
    const credit = (tag: number) =>
      (readAscii(r, ifd0, tag) ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, MAX_CREDIT_CHARS).replace(/ +$/, "") || null;
    const taken = captureTimeText(block);
    return {
      orientation: orientation >= 2 && orientation <= 8 ? orientation : null,
      artist: credit(TAG_ARTIST),
      copyright: credit(TAG_COPYRIGHT),
      takenAt: taken ? taken.text.slice(0, 19).replace("T", " ") : null,
      takenAtOffset: /^[+-]\d{2}:\d{2}$/.exec(taken?.offset ?? "")?.[0] ?? null,
    };
  } catch {
    return none;
  }
}

interface NewEntry {
  tag: number;
  type: number;
  value: Buffer;
}

const VALUE_SIZE: Record<number, number> = { [TYPE_SHORT]: 2, [TYPE_LONG]: 4 };
const ascii = (tag: number, text: string): NewEntry => ({ tag, type: TYPE_ASCII, value: Buffer.from(`${text}\0`, "latin1") });

/** One little endian IFD that starts at byte `at` of the block, followed by the values too long to sit inline. */
function writeIfd(entries: readonly NewEntry[], at: number): Buffer {
  const table = Buffer.alloc(2 + entries.length * 12 + 4);
  const long: Buffer[] = [];
  let next = at + table.length;
  table.writeUInt16LE(entries.length, 0);
  entries.forEach(({ tag, type, value }, i) => {
    const e = 2 + i * 12;
    table.writeUInt16LE(tag, e);
    table.writeUInt16LE(type, e + 2);
    table.writeUInt32LE(value.length / (VALUE_SIZE[type] ?? 1), e + 4);
    if (value.length <= 4) {
      value.copy(table, e + 8);
      return;
    }
    table.writeUInt32LE(next, e + 8);
    const even = Buffer.alloc(value.length + (value.length % 2));
    value.copy(even);
    long.push(even);
    next += even.length;
  });
  return Buffer.concat([table, ...long]);
}

/** A new EXIF block (no "Exif\0\0" header) with only these tags, or null when there is nothing to keep. */
export function buildExif(tags: KeptTags): Buffer | null {
  if (!Object.values(tags).some((v) => v !== null)) return null;
  const header = Buffer.from([0x49, 0x49, 42, 0, 8, 0, 0, 0]);
  const main = (exifAt: number): NewEntry[] => {
    const orientation = Buffer.alloc(2);
    orientation.writeUInt16LE(tags.orientation ?? 1);
    const pointer = Buffer.alloc(4);
    pointer.writeUInt32LE(exifAt);
    return [
      { tag: TAG_ORIENTATION, type: TYPE_SHORT, value: orientation },
      ...(tags.artist ? [ascii(TAG_ARTIST, tags.artist)] : []),
      ...(tags.copyright ? [ascii(TAG_COPYRIGHT, tags.copyright)] : []),
      ...(tags.takenAt ? [{ tag: TAG_EXIF_IFD, type: TYPE_LONG, value: pointer }] : []),
    ];
  };
  const exifAt = header.length + writeIfd(main(0), header.length).length;
  const parts = [header, writeIfd(main(exifAt), header.length)];
  if (tags.takenAt) {
    parts.push(writeIfd([
      { tag: TAG_EXIF_VERSION, type: TYPE_UNDEFINED, value: Buffer.from("0232") },
      ascii(TAG_DATETIME_ORIGINAL, tags.takenAt),
      ...(tags.takenAtOffset ? [ascii(TAG_OFFSET_TIME_ORIGINAL, tags.takenAtOffset)] : []),
    ], exifAt));
  }
  return Buffer.concat(parts);
}
