// Run: node --test tests/photographers.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { validate, isLink, fullLink, isPhMobile, localMobile } from "../js/photographers/form.js";

const values = { fullName: "Ana Reyes", displayName: "Ana", links: ["instagram.com/ana"], gcashName: "ANA R.", gcashNumber: "0917 123 4567", consent: true };

test("a complete application has no errors", () => {
  assert.deepEqual(validate(values), {});
});
test("an empty application names every missing part", () => {
  const empty = { fullName: "", displayName: "", links: [], gcashName: "", gcashNumber: "", consent: false };
  assert.deepEqual(Object.keys(validate(empty)), ["fullName", "displayName", "links", "gcashName", "gcashNumber", "consent"]);
});
test("links and numbers", () => {
  assert.ok(isLink("ana.ph") && isLink("https://ana.ph/x"));
  assert.ok(!isLink("javascript:alert(1)") && !isLink("ana") && !isLink("a b.co") && !isLink("me@gmail.com"));
  assert.ok(isPhMobile("+63 917 123 4567") && !isPhMobile("12345"));
});
test("values are stored in the one form the database rules accept", () => {
  assert.equal(fullLink("instagram.com/ana"), "https://instagram.com/ana");
  assert.equal(fullLink("HTTP://ana.ph"), "http://ana.ph/");
  assert.equal(localMobile("+63 917-123-4567"), "09171234567");
  assert.equal(localMobile("639171234567"), "09171234567");
});
