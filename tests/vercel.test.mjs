// Vercel serves the live site, so vercel.json must send the same headers firebase.json does.
// Run: node --test tests/vercel.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));
const firebase = read("firebase.json").hosting.headers;
const vercel = read("vercel.json").headers;

/** Headers a path gets: every matching block in order, a later one winning. */
const resolve = (blocks, matches, path) => Object.fromEntries(blocks.filter((b) => matches(b.source, path)).flatMap((b) => b.headers.map((h) => [h.key, h.value])));
const glob = (source, path) => new RegExp(`^${source.replace(/\./g, "\\.").replace(/@\(([^)]*)\)/g, "($1)").replace(/\*\*/g, ".*")}$`).test(path.slice(1));
const route = (source, path) => new RegExp(`^${source}$`).test(path);

for (const path of ["/", "/index.html", "/photos/index.html", "/photos/upload.html", "/photos/admin.html", "/photos/order.html", "/photographers/"]) {
  test(`vercel.json sends firebase.json's headers for ${path}`, () => {
    assert.deepEqual(resolve(vercel, route, path), resolve(firebase, glob, path));
  });
}
