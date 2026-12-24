// firestore.rules and storage.rules against the local emulators, as the people who use the site. Skipped when the
// emulators are not running. From the repo root:
//   firebase emulators:exec --project techrun-2027 --only firestore,storage "node --test tests/*.test.mjs"
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { before, test } from "node:test";

const PROJECT = process.env.GCLOUD_PROJECT ?? "techrun-2027";
const { FIRESTORE_EMULATOR_HOST: firestoreHost, FIREBASE_STORAGE_EMULATOR_HOST: storageHost } = process.env;
const options = { skip: !(firestoreHost && storageHost) && "needs the Firestore and Storage emulators" };
const DOCS = `http://${firestoreHost}/v1/projects/${PROJECT}/databases/(default)/documents`;
const FILES = `http://${storageHost}/v0/b/${PROJECT}.appspot.com/o`;

/* ---------- people: the emulators accept unsigned ID tokens ---------- */

const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
function person(uid, claims = {}) {
  const now = Math.floor(Date.now() / 1000);
  const token = { iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, sub: uid, user_id: uid, iat: now, exp: now + 3600, auth_time: now, email: `${uid}@example.com`, email_verified: true, ...claims };
  return { uid, headers: { Authorization: `Bearer ${part({ alg: "none", typ: "JWT" })}.${part(token)}.` } };
}
const tag = randomUUID().slice(0, 8);
const server = { headers: { Authorization: "Bearer owner" } }; // skips the rules, like the Admin SDK
const runner = { headers: {} };
const member = person(`member-${tag}`);
const lens = person(`lens-${tag}`, { photographer: true });
const other = person(`other-${tag}`, { photographer: true });
const revoked = person(`revoked-${tag}`, { photographer: true });
const admin = person(`admin-${tag}`, { admin: true });
const unverifiedAdmin = person(`admin-${tag}`, { admin: true, email_verified: false });
const unverifiedLens = person(lens.uid, { photographer: true, email_verified: false });
const everyone = { runner, member, lens, other, revoked, admin };

/* ---------- requests: true when the rules let it through ---------- */

const value = (v) => (typeof v === "boolean" ? { booleanValue: v } : Array.isArray(v) ? { arrayValue: { values: v.map(value) } } : { stringValue: v });
const json = (who, body) => ({ method: "POST", headers: { ...who.headers, "Content-Type": "application/json" }, body: JSON.stringify(body) });
async function allowed(request) {
  const res = await request;
  const body = await res.text();
  assert.ok([200, 204, 403, 404].includes(res.status), `unexpected answer ${res.status}: ${body.slice(0, 300)}`);
  return res.status !== 403;
}
const readDoc = (who, path) => allowed(fetch(`${DOCS}/${path}`, { headers: who.headers }));
const writeDoc = (who, path, data) => allowed(fetch(`${DOCS}/${path}`, { ...json(who, { fields: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, value(v)])) }), method: "PATCH" }));
const deleteDoc = (who, path) => allowed(fetch(`${DOCS}/${path}`, { method: "DELETE", headers: who.headers }));
function listDocs(who, collectionId, where = [], { allDescendants = false } = {}) {
  const filters = where.map(([field, op, v]) => ({ fieldFilter: { field: { fieldPath: field }, op, value: value(v) } }));
  return allowed(fetch(`${DOCS}:runQuery`, json(who, { structuredQuery: { from: [{ collectionId, allDescendants }], limit: 5, ...(filters.length ? { where: { compositeFilter: { op: "AND", filters } } } : {}) } })));
}
const readFile = (who, path) => allowed(fetch(`${FILES}/${encodeURIComponent(path)}?alt=media`, { headers: who.headers }));
const deleteFile = (who, path) => allowed(fetch(`${FILES}/${encodeURIComponent(path)}`, { method: "DELETE", headers: who.headers }));
const listFiles = (who, folder) => allowed(fetch(`${FILES}?prefix=${encodeURIComponent(folder)}&delimiter=/`, { headers: who.headers }));
function upload(who, path, { type = "image/jpeg", bytes = 200 } = {}) {
  const body = Buffer.concat([Buffer.from(`--b\r\nContent-Type: application/json\r\n\r\n${JSON.stringify({ name: path, contentType: type })}\r\n--b\r\nContent-Type: ${type}\r\n\r\n`), Buffer.alloc(bytes, 1), Buffer.from("\r\n--b--")]);
  return allowed(fetch(`${FILES}?name=${encodeURIComponent(path)}`, { method: "POST", headers: { ...who.headers, "X-Goog-Upload-Protocol": "multipart", "Content-Type": "multipart/related; boundary=b" }, body }));
}
async function onlyFor(names, request) {
  const passed = [];
  for (const [name, who] of Object.entries(everyone)) if (await request(who)) passed.push(name);
  assert.deepEqual(passed, names);
}

/* ---------- sample data ---------- */

const EVENT = `event-${tag}`;
const id = Object.fromEntries(["photo", "group", "waiting", "theirs"].map((name) => [name, randomUUID()]));
const order = Object.fromEntries(["open", "approved", "theirs"].map((name) => [name, `order-${name}-${tag}`]));
const original = (uid, name = `${randomUUID()}.jpg`) => `originals/${EVENT}/${uid}/${name}`;
const docs = {
  [`events/${EVENT}`]: { name: "TechRun" },
  [`bibs/${EVENT}__1001`]: { bib: "1001", eventId: EVENT },
  [`photos/${id.photo}`]: { eventId: EVENT, photographerUid: lens.uid, status: "tagged", bibs: ["1001"] },
  [`photos/${id.group}`]: { eventId: EVENT, photographerUid: lens.uid, status: "tagged", bibs: ["1001", "1002"] },
  [`photos/${id.waiting}`]: { eventId: EVENT, photographerUid: lens.uid, status: "review", bibs: [] },
  [`photos/${id.theirs}`]: { eventId: EVENT, photographerUid: other.uid, status: "tagged", bibs: ["1001"] },
  [`photos/${id.photo}/private/paths`]: { originalPath: "originals/x" },
  [`photographers/${lens.uid}`]: { name: "Lena Cruz", active: true },
  [`photographers/${other.uid}`]: { name: "Paolo Reyes", active: true },
  [`photographers/${revoked.uid}`]: { name: "Rey Santos", active: false },
  [`photographers/${lens.uid}/private/gcash`]: { gcashNumber: "09171234567" },
  [`photographers/${lens.uid}/private/profile`]: { email: "lens@example.com" },
  [`orders/${order.open}`]: { photographerUid: lens.uid, status: "awaiting_payment", buyerName: "Ana Reyes" },
  [`orders/${order.approved}`]: { photographerUid: lens.uid, status: "approved", buyerName: "Ana Reyes" },
  [`orders/${order.theirs}`]: { photographerUid: other.uid, status: "submitted", buyerName: "Ana Reyes" },
  [`orders/${order.open}/private/buyer`]: { email: "ana@example.com" },
  [`mail/mail-${tag}`]: { to: "ana@example.com" },
  [`rateLimits/limit-${tag}`]: { scope: "orders:ip" },
  [`gcashRefs/ref-${tag}`]: { ref: "1234567890123" },
};
const files = {
  preview: `previews/${EVENT}/${id.photo}.jpg`, thumb: `thumbs/${EVENT}/${id.photo}.jpg`, scan: `scans/${EVENT}/${id.photo}.jpg`,
  original: original(lens.uid, `${id.photo}.jpg`), qr: `qr/${lens.uid}/${randomUUID()}.png`, receipt: `receipts/${order.open}/receipt-1`,
};

before(async () => {
  if (options.skip) return;
  await Promise.all(Object.entries(docs).map(([path, data]) => writeDoc(server, path, data)));
  await Promise.all(Object.values(files).map((path) => upload(server, path)));
}, options);

/* ---------- firestore.rules ---------- */

test("race photos are listed by their photographer and admins only", options, async () => {
  await onlyFor(["admin"], (who) => listDocs(who, "photos"));
  await onlyFor(["admin"], (who) => listDocs(who, "photos", [["status", "EQUAL", "tagged"]]));
  await onlyFor(["admin"], (who) => listDocs(who, "photos", [["bibs", "ARRAY_CONTAINS", "1001"], ["status", "EQUAL", "tagged"]]));
  await onlyFor(["lens", "admin"], (who) => listDocs(who, "photos", [["photographerUid", "EQUAL", lens.uid]]));
  for (const photo of [id.photo, id.group, id.waiting]) await onlyFor(["lens", "admin"], (who) => readDoc(who, `photos/${photo}`));
});

test("the upload page can wait for a photo that is not there yet", options, async () => {
  await onlyFor(["member", "lens", "other", "revoked", "admin"], (who) => readDoc(who, `photos/${randomUUID()}`));
});

test("orders are read by their own photographer only", options, async () => {
  await onlyFor([], (who) => listDocs(who, "orders"));
  await onlyFor(["lens"], (who) => listDocs(who, "orders", [["photographerUid", "EQUAL", lens.uid]]));
  await onlyFor(["lens"], (who) => readDoc(who, `orders/${order.open}`));
  await onlyFor(["other"], (who) => readDoc(who, `orders/${order.theirs}`));
});

test("payout details are read by that photographer only, profiles also by admins", options, async () => {
  await onlyFor(["lens"], (who) => readDoc(who, `photographers/${lens.uid}/private/gcash`));
  await onlyFor(["lens", "admin"], (who) => readDoc(who, `photographers/${lens.uid}`));
  await onlyFor(["admin"], (who) => listDocs(who, "photographers"));
});

test("server only documents are closed to everyone", options, async () => {
  for (const path of [`photos/${id.photo}/private/paths`, `photographers/${lens.uid}/private/profile`, `orders/${order.open}/private/buyer`, `mail/mail-${tag}`, `rateLimits/limit-${tag}`, `gcashRefs/ref-${tag}`]) {
    await onlyFor([], (who) => readDoc(who, path));
  }
  for (const name of ["mail", "rateLimits", "gcashRefs"]) await onlyFor([], (who) => listDocs(who, name));
  await onlyFor([], (who) => listDocs(who, "private", [], { allDescendants: true }));
});

test("the bib list is for admins, the event is public", options, async () => {
  await onlyFor(["admin"], (who) => listDocs(who, "bibs"));
  await onlyFor(["admin"], (who) => readDoc(who, `bibs/${EVENT}__1001`));
  await onlyFor(Object.keys(everyone), (who) => readDoc(who, `events/${EVENT}`));
});

test("an admin role counts only with a verified email", options, async () => {
  for (const name of ["photos", "bibs", "photographers"]) assert.equal(await listDocs(unverifiedAdmin, name), false, name);
});

test("nobody writes to the database from a browser", options, async () => {
  for (const path of [...Object.keys(docs), `orders/new-${tag}`, `mail/new-${tag}`, `photos/${randomUUID()}`, `photographers/${member.uid}`]) {
    await onlyFor([], (who) => writeDoc(who, path, { status: "approved" }));
    await onlyFor([], (who) => deleteDoc(who, path));
  }
});

/* ---------- storage.rules ---------- */

test("folders cannot be listed, except the receipts of an order by its photographer", options, async () => {
  for (const folder of ["", "originals/", original(lens.uid, ""), `previews/${EVENT}/`, `thumbs/${EVENT}/`, "scans/", "qr/", `qr/${lens.uid}/`, "receipts/"]) {
    await onlyFor([], (who) => listFiles(who, folder));
  }
  await onlyFor(["other"], (who) => listFiles(who, `receipts/${order.theirs}/`));
});

test("full size photos are closed to everyone, previews open by exact name", options, async () => {
  for (const path of [files.original, files.scan]) await onlyFor([], (who) => readFile(who, path));
  for (const path of [files.preview, files.thumb, files.qr]) await onlyFor(Object.keys(everyone), (who) => readFile(who, path));
});

test("an active photographer uploads new originals under their own name only", options, async () => {
  await onlyFor(["lens"], (who) => upload(who, original(lens.uid)));
  assert.equal(await upload(revoked, original(revoked.uid)), false, "access was switched off");
  assert.equal(await upload(unverifiedLens, original(lens.uid)), false, "unverified email");
  assert.equal(await upload(member, original(member.uid)), false, "no photographer role");
  assert.equal(await upload(lens, files.original), false, "the name is taken");
  assert.equal(await upload(lens, original(lens.uid, `${id.photo}.png`)), false, "the photo exists");
  for (const name of ["photo.jpg", `${randomUUID()}.svg`, `${randomUUID()}.html`, `${randomUUID()}.jpg/x.jpg`]) assert.equal(await upload(lens, original(lens.uid, name)), false, name);
  for (const type of ["image/svg+xml", "text/html", "image/jpeg; charset=utf-8"]) assert.equal(await upload(lens, original(lens.uid), { type }), false, type);
  assert.equal(await upload(lens, original(lens.uid), { bytes: 0 }), false, "empty file");
  assert.equal(await upload(lens, original(lens.uid), { bytes: 25 * 1024 * 1024 + 1 }), false, "larger than 25 MB");
});

test("a receipt goes to an order that waits for payment, once per name", options, async () => {
  assert.equal(await upload(runner, `receipts/${order.open}/receipt-2`, { type: "image/png" }), true);
  assert.equal(await upload(runner, `receipts/${order.open}/receipt-2`, { type: "image/png" }), false, "the name is taken");
  for (const name of ["receipt-0", "receipt-6", "receipt-1.png", "x"]) assert.equal(await upload(runner, `receipts/${order.open}/${name}`), false, name);
  assert.equal(await upload(runner, `receipts/${order.approved}/receipt-1`), false, "already approved");
  assert.equal(await upload(runner, `receipts/missing-${tag}/receipt-1`), false, "no such order");
  assert.equal(await upload(runner, `receipts/${order.open}/receipt-3`, { type: "text/html" }), false, "not an image");
  await onlyFor(["lens"], (who) => readFile(who, files.receipt));
});

test("a photographer adds and removes only their own QR codes", options, async () => {
  await onlyFor(["lens"], (who) => upload(who, `qr/${lens.uid}/${randomUUID()}.png`, { type: "image/png" }));
  assert.equal(await upload(revoked, `qr/${revoked.uid}/${randomUUID()}.png`, { type: "image/png" }), false, "access was switched off");
  assert.equal(await upload(lens, files.qr, { type: "image/png" }), false, "the name is taken");
  assert.equal(await deleteFile(other, files.qr), false);
  assert.equal(await deleteFile(lens, files.qr), true);
});

test("nobody changes or removes other files from a browser", options, async () => {
  for (const path of [files.preview, files.thumb, files.scan, files.original, files.receipt]) {
    await onlyFor([], (who) => upload(who, path));
    await onlyFor([], (who) => deleteFile(who, path));
  }
});
