// Run: node --test tests/photographers.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { validate, isLink, isPhMobile, fileProblem, sessionEnded, MAX_BYTES } from "../js/photographers/form.js";

const img = (over = {}) => ({ name: "a.jpg", type: "image/jpeg", size: 1000, ...over });
const values = { fullName: "Ana Reyes", displayName: "Ana", idType: "passport", links: ["instagram.com/ana"], gcashName: "ANA R.", gcashNumber: "0917 123 4567", consent: true };
const none = { id: false, selfie: false, samples: 0 };

test("a complete application has no errors", () => {
  assert.deepEqual(validate(values, { id: img(), selfie: img(), samples: [] }, none), {});
});
test("an empty application names every missing part", () => {
  const empty = { fullName: "", displayName: "", idType: "", links: [], gcashName: "", gcashNumber: "", consent: false };
  assert.deepEqual(Object.keys(validate(empty, { id: null, selfie: null, samples: [] }, none)),
    ["fullName", "displayName", "idType", "id", "selfie", "links", "gcashName", "gcashNumber", "consent"]);
});
test("files the server already has do not need choosing again", () => {
  assert.deepEqual(validate({ ...values, links: [] }, { id: null, selfie: null, samples: [] }, { id: true, selfie: true, samples: 2 }), {});
});
test("bad files are named", () => {
  assert.match(fileProblem(img({ type: "image/heic" })), /not a JPG/);
  assert.match(fileProblem(img({ size: MAX_BYTES + 1 })), /larger than 10 MB/);
  assert.ok(validate(values, { id: img(), selfie: img(), samples: Array(7).fill(img()) }, none).samples);
});
test("links and numbers", () => {
  assert.ok(isLink("ana.ph") && isLink("https://ana.ph/x"));
  assert.ok(!isLink("javascript:alert(1)") && !isLink("ana") && !isLink("a b.co"));
  assert.ok(isPhMobile("+63 917 123 4567") && !isPhMobile("12345"));
});

test("only an ended session counts as signed out, not a lost connection", () => {
  assert.equal(sessionEnded({ code: "auth/user-token-expired" }), true);
  assert.equal(sessionEnded({ code: "auth/invalid-user-token" }), true);
  assert.equal(sessionEnded({ code: "auth/network-request-failed" }), false);
  assert.equal(sessionEnded(undefined), false);
});

test("a link with a username part is refused before anything uploads", () => {
  assert.equal(isLink("me@gmail.com"), false);
});
