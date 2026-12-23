import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { cleanImage, saveOverUpload } from "../src/lib/cleanUpload";
import { acceptImageUpload } from "../src/orders/access";

let stored: unknown;
vi.mock("../src/firebase", () => ({ bucket: () => ({ file: () => stored }) }));

const picture = () => sharp({ create: { width: 40, height: 30, channels: 3, background: { r: 200, g: 30, b: 90 } } });
const withCamera = () => picture().withExif({ IFD0: { Make: "SecretCam" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "14/1 35/1 0/1" } });

/** A Storage object in memory, with the few calls the code uses. */
function storedFile(content: Buffer | null, declared = "image/png", generation = 7) {
  const log: string[] = [];
  const state = { content, metadata: { size: content?.length ?? 0, generation, contentType: declared, contentDisposition: "attachment; filename=setup.exe" } as Record<string, unknown> };
  const file = {
    metadata: state.metadata,
    exists: async () => [state.content !== null],
    getMetadata: async () => [state.metadata],
    download: async () => [state.content],
    delete: async (o: unknown) => { log.push(`delete ${JSON.stringify(o)}`); state.content = null; },
    save: async (bytes: Buffer, o: { contentType: string; preconditionOpts: object; metadata: Record<string, unknown> }) => {
      log.push(`save ${JSON.stringify(o.preconditionOpts)}`);
      state.content = bytes;
      Object.assign(state.metadata, { contentDisposition: undefined, metadata: undefined }, o.metadata, { size: bytes.length, contentType: o.contentType, generation: generation + 1 });
    },
  };
  stored = file;
  return { file: file as unknown as Parameters<typeof saveOverUpload>[0], state, log };
}

describe("cleanImage", () => {
  it("goes by the content, not by a name or a declared type", async () => {
    expect((await cleanImage(await withCamera().webp().toBuffer()))?.contentType).toBe("image/webp");
    for (const other of ["<html><script>1</script></html>", "<svg xmlns='http://www.w3.org/2000/svg' width='9' height='9'/>", "MZ\x90", ""]) {
      expect(await cleanImage(Buffer.from(other))).toBeNull();
    }
  });

  it("refuses a file that only starts like an image", async () => {
    expect(await cleanImage(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("not a picture")]))).toBeNull();
    expect(await cleanImage(Buffer.concat([(await picture().png().toBuffer()).subarray(0, 8), Buffer.from("not a picture")]))).toBeNull();
  });

  it("saves an unusual but readable picture again instead of refusing it", async () => {
    const jpeg = await withCamera().jpeg({ quality: 95 }).toBuffer();
    const tables = jpeg.indexOf(Buffer.from([0xff, 0xdb]));
    const padded = Buffer.concat([jpeg.subarray(0, tables), Buffer.alloc(3), jpeg.subarray(tables)]);
    const clean = await cleanImage(padded);
    expect(clean?.contentType).toBe("image/jpeg");
    expect(clean?.bytes.includes("SecretCam")).toBe(false);
    expect(await sharp(clean?.bytes).metadata()).toMatchObject({ format: "jpeg", width: 40, height: 30 });
    expect((await sharp(clean?.bytes).metadata()).exif).toBeUndefined();
  });

  it("refuses pictures that are far larger than any camera makes", async () => {
    const png = await sharp({ create: { width: 14000, height: 14000, channels: 3, background: "white" }, limitInputPixels: false }).png().toBuffer();
    expect(png.length).toBeLessThan(5 * 1024 * 1024);
    expect(await cleanImage(png)).toBeNull();
  }, 30_000);
});

describe("acceptImageUpload", () => {
  it("replaces the upload with the clean picture, its real type and the server's own headers", async () => {
    const { state, log } = storedFile(await withCamera().jpeg().toBuffer(), "image/png");
    expect(await acceptImageUpload("receipts/o1/receipt-1", 1024 * 1024)).toBeNull();
    expect(state.content?.includes("SecretCam")).toBe(false);
    expect(state.metadata).toMatchObject({ contentType: "image/jpeg", contentDisposition: "inline", cacheControl: "private, max-age=0, no-store" });
    expect(log).toEqual(['save {"ifGenerationMatch":7}']);
  });

  it("removes a file that is not an image, whatever type it declares", async () => {
    const { state, log } = storedFile(Buffer.from("<html>"), "image/png");
    expect(await acceptImageUpload("receipts/o1/receipt-1", 1024)).toBe("type");
    expect(state.content).toBeNull();
    expect(log).toEqual(['delete {"ignoreNotFound":true,"ifGenerationMatch":"7"}']);
  });

  it("reports a missing or oversized file without reading it", async () => {
    storedFile(null);
    expect(await acceptImageUpload("receipts/o1/receipt-1", 10)).toBe("missing");
    const { file, log } = storedFile(Buffer.alloc(11));
    (file as unknown as { download: unknown }).download = () => { throw new Error("read"); };
    expect(await acceptImageUpload("receipts/o1/receipt-1", 10)).toBe("size");
    expect(log).toEqual([]);
  });

  it("returns the generation of the saved picture", async () => {
    const { file } = storedFile(Buffer.alloc(1));
    expect(await saveOverUpload(file, "7", { bytes: Buffer.alloc(2), contentType: "image/png" })).toBe("8");
  });
});
