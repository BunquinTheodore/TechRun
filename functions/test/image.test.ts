import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { sniffImageType, stripHiddenData } from "../src/lib/image";
import { buildExif, readCaptureTime, readKeptTags } from "../src/pipeline/exif";

const WIDTH = 96;
const HEIGHT = 64;
const CAMERA = {
  IFD0: { Make: "SecretCam", Model: "SC-1", Artist: "Lena Cruz", Copyright: "(c) Lena Cruz", Software: "HomeEditor" },
  IFD2: { DateTimeOriginal: "2027:03:14 06:30:05", OffsetTimeOriginal: "+08:00", BodySerialNumber: "SN-123456" },
  IFD3: { GPSLatitudeRef: "N", GPSLatitude: "14/1 35/1 5432/100", GPSLongitudeRef: "E", GPSLongitude: "121/1 2/1 1234/100" },
};
const SECRETS = ["SecretCam", "SC-1", "HomeEditor", "SN-123456", "gps:", "hidden"];

/** A picture with detail, so a changed pixel would show. */
async function picture() {
  const pixels = Buffer.from(Array.from({ length: WIDTH * HEIGHT * 3 }, (_, i) => (i * 7 + (i >> 5) * 13) % 256));
  return sharp(pixels, { raw: { width: WIDTH, height: HEIGHT, channels: 3 } });
}
const XMP = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:gps="gps:"/></rdf:RDF></x:xmpmeta>`;
const encoders = {
  "image/jpeg": async (o?: number) => (await picture()).withMetadata(o ? { orientation: o } : {}).withExifMerge(CAMERA).withXmp(XMP).jpeg({ quality: 90 }).toBuffer(),
  "image/png": async (o?: number) => (await picture()).withMetadata(o ? { orientation: o } : {}).withExifMerge(CAMERA).withXmp(XMP).png().toBuffer(),
  "image/webp": async (o?: number) => (await picture()).withMetadata(o ? { orientation: o } : {}).withExifMerge(CAMERA).withXmp(XMP).webp({ lossless: true }).toBuffer(),
} as const;
const types = Object.keys(encoders) as (keyof typeof encoders)[];
const pixels = (b: Buffer) => sharp(b).raw().toBuffer();
const holds = (b: Buffer, words: readonly string[]) => words.filter((w) => b.includes(w));

describe("sniffImageType", () => {
  it.each(types)("recognises %s by its content", async (type) => {
    expect(sniffImageType(await encoders[type]())).toBe(type);
  });

  it("refuses everything else", async () => {
    const others = ["", "MZ", "<svg xmlns='http://www.w3.org/2000/svg'/>", "<!doctype html>", "GIF89a......", "%PDF-1.7", "RIFF....WAVE", "PK\u0003\u0004"];
    for (const o of others) expect(sniffImageType(Buffer.from(o, "latin1")), o).toBeNull();
    expect(sniffImageType(await (await picture()).tiff().toBuffer())).toBeNull();
    expect(() => stripHiddenData(Buffer.from("<svg/>"))).toThrow("not a JPEG, PNG or WebP image");
  });
});

describe("stripHiddenData", () => {
  it.each(types)("%s: removes location, serial numbers and notes, and keeps every pixel", async (type) => {
    const input = await encoders[type]();
    expect(holds(input, SECRETS).length).toBeGreaterThan(3);
    const { bytes, contentType } = stripHiddenData(input);
    expect(contentType).toBe(type);
    expect(holds(bytes, SECRETS)).toEqual([]);
    expect(await pixels(bytes)).toEqual(await pixels(input));
    const meta = await sharp(bytes).metadata();
    expect(meta.xmp).toBeUndefined();
    expect(meta.exif?.includes("GPS") ?? false).toBe(false);
    // the location block has its own pointer tag (0x8825), so its absence proves there is none
    expect(meta.exif?.includes(Buffer.from([0x25, 0x88]))).toBe(false);
  });

  it.each(types)("%s: keeps the orientation, capture time and the photographer's credit", async (type) => {
    const input = await encoders[type](6);
    const { bytes } = stripHiddenData(input);
    const meta = await sharp(bytes).metadata();
    expect(meta.orientation).toBe(6);
    expect(readCaptureTime(meta.exif)?.toISOString()).toBe("2027-03-13T22:30:05.000Z");
    expect(readKeptTags(meta.exif)).toEqual({
      orientation: 6, artist: "Lena Cruz", copyright: "(c) Lena Cruz", takenAt: "2027:03:14 06:30:05", takenAtOffset: "+08:00",
    });
    const upright = await sharp(bytes).rotate().raw().toBuffer({ resolveWithObject: true });
    expect([upright.info.width, upright.info.height]).toEqual([HEIGHT, WIDTH]);
    expect(upright.data).toEqual(await sharp(input).rotate().raw().toBuffer());
  });

  it.each(types)("%s: drops data placed after the picture", async (type) => {
    const input = await encoders[type]();
    const { bytes } = stripHiddenData(Buffer.concat([input, Buffer.from("hidden second file"), input]));
    expect(bytes).toEqual(stripHiddenData(input).bytes);
  });

  it.each(types)("%s: cleaning twice changes nothing", async (type) => {
    const once = stripHiddenData(await encoders[type](3)).bytes;
    expect(stripHiddenData(once).bytes).toEqual(once);
  });

  it.each(types)("%s: adds nothing to a picture that has no hidden data", async (type) => {
    const make = { "image/jpeg": "jpeg", "image/png": "png", "image/webp": "webp" }[type] as "jpeg" | "png" | "webp";
    const plain = await (await picture())[make]().toBuffer();
    expect(stripHiddenData(plain).bytes).toEqual(plain);
  });

  it("keeps progressive JPEGs, restart markers and colour profiles intact", async () => {
    const input = await (await picture()).withIccProfile("p3").withExifMerge(CAMERA).jpeg({ progressive: true, quality: 95 }).toBuffer();
    const { bytes } = stripHiddenData(input);
    expect(await pixels(bytes)).toEqual(await pixels(input));
    expect((await sharp(bytes).metadata()).icc).toEqual((await sharp(input).metadata()).icc);
    expect(holds(bytes, SECRETS)).toEqual([]);
  });

  it("removes comments, editor segments and the small preview inside a JPEG", async () => {
    const plain = await (await picture()).jpeg().toBuffer();
    const segment = (marker: number, body: string) => {
      const head = Buffer.from([0xff, marker, 0, 0]);
      head.writeUInt16BE(body.length + 2, 2);
      return Buffer.concat([head, Buffer.from(body, "latin1")]);
    };
    const extra = [segment(0xfe, "hidden comment"), segment(0xed, "Photoshop 3.0\0hidden"), segment(0xe2, "MPF\0hidden"), segment(0xe0, "JFXX\0hidden")];
    const input = Buffer.concat([plain.subarray(0, 2), ...extra, plain.subarray(2)]);
    expect(stripHiddenData(input).bytes).toEqual(plain);
  });

  it("refuses broken files instead of guessing", async () => {
    const jpeg = await encoders["image/jpeg"]();
    const png = await encoders["image/png"]();
    const webp = await encoders["image/webp"]();
    for (const broken of [jpeg.subarray(0, 40), Buffer.from([0xff, 0xd8, 0xff]), Buffer.from([0xff, 0xd8, 0xff, 0xd9]), png.subarray(0, 60), png.subarray(0, 8), webp.subarray(0, 30), webp.subarray(0, 12)]) {
      expect(() => stripHiddenData(broken)).toThrow();
    }
  });
});

describe("buildExif", () => {
  it("writes nothing when there is nothing to keep", () => {
    expect(buildExif(readKeptTags(undefined))).toBeNull();
    expect(buildExif(readKeptTags(Buffer.from("Exif\0\0garbage that is not a block")))).toBeNull();
  });

  it("copies UTF-8 credits byte for byte and bounds their length", () => {
    const utf8 = Buffer.from("Studio à la Niño à").toString("latin1");
    const tags = { orientation: null, artist: utf8, copyright: null, takenAt: null, takenAtOffset: null };
    const again = readKeptTags(buildExif(tags));
    expect(Buffer.from(again.artist ?? "", "latin1").toString()).toBe("Studio à la Niño à");
    const long = buildExif({ ...tags, artist: "x".repeat(5000) });
    expect(readKeptTags(long).artist).toHaveLength(200);
  });
});
