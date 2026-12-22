// Run: node --test tests/link-preview.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const PAGES = ["index.html", "photos/index.html"];
const root = new URL("../", import.meta.url);
const read = (page) => readFileSync(new URL(page, root), "utf8");
const meta = (html, key) => html.match(new RegExp(`<meta (?:property|name)="${key}" content="([^"]+)"`))?.[1];

/** Width and height from the JPEG start-of-frame marker. */
function jpegSize(buf) {
  let i = 2;
  while (i < buf.length) {
    const marker = buf[i + 1];
    if (marker >= 0xc0 && marker <= 0xc3) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    i += 2 + buf.readUInt16BE(i + 2);
  }
  throw new Error("no frame marker");
}

for (const page of PAGES) {
  test(`${page} carries a complete link preview`, () => {
    const html = read(page);
    for (const key of ["og:title", "og:description", "og:image", "og:image:alt", "twitter:card"]) assert.ok(meta(html, key), key);
    assert.equal(meta(html, "twitter:card"), "summary_large_image");
    const image = new URL(meta(html, "og:image"));
    assert.equal(image.protocol, "https:");
    const file = readFileSync(new URL(`.${image.pathname}`, root));
    assert.deepEqual(jpegSize(file), { width: Number(meta(html, "og:image:width")), height: Number(meta(html, "og:image:height")) });
    assert.ok(file.length < 300_000, "WhatsApp skips heavy images");
  });
}

test("every page uses the same preview address", () => {
  assert.equal(new Set(PAGES.map((page) => meta(read(page), "og:image"))).size, 1);
});
