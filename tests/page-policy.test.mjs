// Each page carries its own Content-Security-Policy, so it holds on any host. These tests keep it in step with what the
// page really uses and with the headers in firebase.json. Run: node --test tests/*.test.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { CONTENT } from "../js/content.js";

const FILM = "index.html";
const PHOTO_PAGES = ["photos/index.html", "photos/order.html", "photos/upload.html", "photos/admin.html"];
const PAGES = [FILM, ...PHOTO_PAGES];

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const parse = (policy) => new Map(policy.split(";").map((d) => d.trim().split(/\s+/)).filter(([name]) => name).map(([name, ...sources]) => [name, sources]));
const policyText = (html) => /<meta http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html)?.[1] ?? "";
const headers = Object.fromEntries(JSON.parse(read("firebase.json")).hosting.headers.find((h) => h.source === "**").headers.map((h) => [h.key, h.value]));
const site = parse(headers["Content-Security-Policy"]);
const allows = (policy, directive, url) => (policy.get(directive) ?? policy.get("default-src"))
  .some((source) => (source.endsWith("/") ? url.startsWith(source) : new URL(url).origin === source));

for (const page of PAGES) {
  const html = read(page);
  const policy = parse(policyText(html));

  test(`${page}: the policy comes before anything it has to cover`, () => {
    const at = html.indexOf('http-equiv="Content-Security-Policy"');
    assert.ok(at > 0, "the page has no policy");
    for (const tag of ["<script", "<link", "<style"]) assert.ok(at < html.indexOf(tag) || !html.includes(tag), `${tag} comes first`);
  });

  test(`${page}: only named hosts, no inline or evaluated scripts`, () => {
    for (const directive of ["object-src", "base-uri", "form-action"]) assert.deepEqual(policy.get(directive), ["'none'"], directive);
    for (const word of ["'unsafe-inline'", "'unsafe-eval'", "data:", "blob:", "https:"]) {
      assert.ok(!policy.get("script-src").includes(word), `script-src has ${word}`);
    }
    assert.ok(![...policy.values()].flat().some((source) => source.includes("*") || source.startsWith("http:")), "a host is too wide");
    assert.doesNotMatch(html, /<[^>]+\son[a-z]+\s*=/i, "an inline event handler would not run");
  });

  test(`${page}: every inline script is allowed by its hash`, () => {
    for (const [, body] of html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)) {
      const hash = `'sha256-${createHash("sha256").update(body).digest("base64")}'`;
      assert.ok(policy.get("script-src").includes(hash), `put ${hash} in script-src of ${page}`);
      assert.ok(site.get("script-src").includes(hash), `put ${hash} in script-src of firebase.json`);
    }
  });

  test(`${page}: files from other hosts are allowed by name`, () => {
    for (const [, url] of html.matchAll(/<script[^>]*\ssrc="(https:[^"]+)"/g)) assert.ok(allows(policy, "script-src", url), url);
    for (const [tag] of html.matchAll(/<script[^>]*\ssrc="https:[^>]*>/g)) assert.match(tag, /\sintegrity="sha384-/, "add an integrity hash");
  });

  test(`${page}: the headers in firebase.json do not block what the page needs`, () => {
    for (const [directive, sources] of policy) {
      const missing = sources.filter((source) => !(site.get(directive) ?? site.get("default-src")).includes(source));
      assert.deepEqual(missing, [], `${directive} in firebase.json`);
    }
  });
}

test("the photo pages share one policy, and it matches js/photos/firebase.js", () => {
  const [first, ...rest] = PHOTO_PAGES.map((page) => policyText(read(page)));
  for (const other of rest) assert.equal(other, first);
  const policy = parse(first);
  const setup = read("js/photos/firebase.js");
  const value = (name) => new RegExp(`${name}(?:: | = )"([^"]+)"`).exec(setup)[1];
  assert.ok(allows(policy, "connect-src", `https://${value("REGION")}-${value("projectId")}.cloudfunctions.net/x`), "functions address");
  assert.ok(allows(policy, "frame-src", `https://${value("authDomain")}/__/auth/iframe`), "sign in address");
  assert.ok(allows(policy, "script-src", `${value("SDK")}/firebase-app.js`), "Firebase SDK version");
  for (const file of readdirSync(new URL("../js/photos/", import.meta.url))) {
    for (const [url] of read(`js/photos/${file}`).matchAll(/https:\/\/www\.gstatic\.com\/firebasejs\/[^"`]+\.js/g)) assert.ok(allows(policy, "script-src", url), `${file}: ${url}`);
  }
});

test("the film page can reach the waitlist", () => {
  assert.ok(allows(parse(policyText(read(FILM))), "connect-src", CONTENT.waitlist.endpoint));
});

test("firebase.json sends the headers a page cannot set itself", () => {
  assert.deepEqual(site.get("frame-ancestors"), ["'none'"]);
  assert.equal(headers["X-Frame-Options"], "DENY");
  assert.equal(headers["X-Content-Type-Options"], "nosniff");
  assert.match(headers["Strict-Transport-Security"], /^max-age=31536000/);
  assert.equal(headers["Cross-Origin-Opener-Policy"], "same-origin-allow-popups"); // the Google sign in window needs its opener
});

test("App Check is switched on in both places or in neither", () => {
  const keySet = !/APP_CHECK_SITE_KEY = "PASTE_/.test(read("js/photos/firebase.js"));
  const enforced = /ENFORCE_APP_CHECK = true/.test(read("functions/src/config.ts"));
  assert.equal(keySet, enforced, "set APP_CHECK_SITE_KEY and ENFORCE_APP_CHECK together, or every buyer call fails");
});
