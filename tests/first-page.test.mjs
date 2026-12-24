// Run: node --test tests/first-page.test.mjs
// index.html carries the first page and the loading screen as plain HTML, so both are there before any script runs.
// These checks keep that HTML in step with js/content.js and with the film's own READY / SET. block.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CONTENT as C } from "../js/content.js";

const read = (path) => readFileSync(new URL(path, new URL("../", import.meta.url)), "utf8");
const html = read("index.html");
const main = html.match(/<main id="about-text">([\s\S]*?)<\/main>/)[1];
const plain = (s) => s.replace(/<br>/g, " ").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
const text = plain(main);

test("the plain first page carries the event's essentials", () => {
  const o = C.organizer, l = C.location;
  assert.equal(plain(main.match(/<h1[\s\S]*?<\/h1>/)[0]), C.brand.title);
  for (const line of [`${o.label} ${o.name}`, o.line, C.brand.tagline, C.waitlist.note, `${l.city}, ${l.country}`, l.venue, o.date, C.contact.footer]) {
    assert.ok(text.includes(line), line);
  }
});

test("the plain first page lists every distance", () => {
  for (const { name, label, note } of C.categories) assert.ok(text.includes(`${name} ${label} ${note}`), name);
});

test("the plain first page links where the film links", () => {
  const links = Object.fromEntries([...main.matchAll(/<a href="([^"]+)"><span>[^<]+<\/span> <b>([^<]+)<\/b>/g)].map(([, url, label]) => [label, url]));
  for (const { value, url } of C.contact.links) assert.equal(links[value], url);
  assert.equal(links[C.photos.label], C.photos.url);
});

test("the loading screen runs before the libraries it waits for", () => {
  const at = (needle) => { const i = html.indexOf(needle); assert.ok(i > 0, needle); return i; };
  assert.ok(at('type="importmap"') < at('src="js/loader.js"'), "an import map has to come before the first module");
  assert.ok(at('src="js/loader.js"') < at("dist/gsap.min.js"));
  assert.ok(at('src="js/loader.js"') < at("dist/lenis.min.js"));
});
