// firestore.rules for photographer applications, which the browser writes directly (free plan, no functions).
// Skipped without the emulator. From the repo root:
//   firebase emulators:exec --project techrun-2027 --only firestore "node --test tests/applications.rules.test.mjs"
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

const PROJECT = process.env.GCLOUD_PROJECT ?? "techrun-2027";
const host = process.env.FIRESTORE_EMULATOR_HOST;
const options = { skip: !host && "needs the Firestore emulator" };
const ROOT = `projects/${PROJECT}/databases/(default)/documents`;

const part = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
function person(uid, claims = {}) {
  const now = Math.floor(Date.now() / 1000);
  const token = { iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, sub: uid, user_id: uid, iat: now, exp: now + 3600, auth_time: now, email: `${uid}@example.com`, email_verified: true, ...claims };
  return { uid, email: token.email, auth: `Bearer ${part({ alg: "none" })}.${part(token)}.` };
}
const value = (v) => v === null ? { nullValue: null } : Array.isArray(v) ? { arrayValue: { values: v.map(value) } } : { stringValue: v };

/** setDoc / updateDoc as the web SDK sends them; `times` fields get the server time. */
async function write(who, uid, data, { times = [], update = false } = {}) {
  const body = { writes: [{
    update: { name: `${ROOT}/photographerApplications/${uid}`, fields: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, value(v)])) },
    ...(update ? { updateMask: { fieldPaths: Object.keys(data) }, currentDocument: { exists: true } } : {}),
    updateTransforms: times.map((fieldPath) => ({ fieldPath, setToServerValue: "REQUEST_TIME" })),
  }] };
  const res = await fetch(`http://${host}/v1/${ROOT}:commit`, { method: "POST", headers: { ...(who ? { Authorization: who.auth } : {}), "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const text = await res.text();
  assert.ok([200, 403].includes(res.status), `unexpected answer ${res.status}: ${text.slice(0, 300)}`);
  return res.status === 200;
}

const admin = person("boss", { admin: true });
const fresh = () => person(`p-${randomUUID().slice(0, 8)}`);
const form = (who, over = {}) => ({ fullName: "Ana Reyes", displayName: "Ana", links: ["https://instagram.com/ana"], gcashName: "ANA R.", gcashNumber: "09171234567", email: who.email, status: "submitted", reviewNote: null, ...over });
const send = (who, over, extra) => write(extra?.as ?? who, who.uid, form(who, over), { times: ["submittedAt"] });
const decide = (who, uid, status, reviewNote = null) => write(who, uid, { status, reviewNote }, { update: true, times: ["reviewedAt"] });

test("a verified person can send their own application once", options, async () => {
  const me = fresh();
  assert.equal(await send(me), true);
  assert.equal(await send(me), false);
});

test("nobody else can send it, and the email must be verified", options, async () => {
  const me = fresh();
  assert.equal(await send(me, {}, { as: fresh() }), false);
  assert.equal(await write(null, me.uid, form(me), { times: ["submittedAt"] }), false);
  assert.equal(await send(person(me.uid, { email_verified: false })), false);
});

test("bad or extra fields are refused", options, async () => {
  for (const over of [
    { status: "approved" }, { reviewNote: "ok" }, { email: "someone@else.com" }, { extra: "x" },
    { fullName: "" }, { fullName: "x".repeat(81) }, { gcashNumber: "12345" }, { links: [] },
    { links: ["javascript:alert(1)"] }, { links: ["https://a.co", "https://b.co", "https://c.co", "https://d.co"] },
    { links: ["https://a.co", "data:text/html,x"] },
    { links: ["https://instagram.com@evil.example/x"] }, { links: ["https://a.co/x\ny"] },
  ]) assert.equal(await send(fresh(), over), false, JSON.stringify(over));
});

test("the send time must be the server time", options, async () => {
  const me = fresh();
  assert.equal(await write(me, me.uid, { ...form(me), submittedAt: "yesterday" }), false);
});

test("only an admin decides, and the applicant cannot approve themselves", options, async () => {
  const me = fresh();
  await send(me);
  assert.equal(await decide(me, me.uid, "approved"), false);
  assert.equal(await decide(admin, me.uid, "rejected"), false, "a note is needed");
  assert.equal(await decide(admin, me.uid, "approved"), true);
  assert.equal(await decide(admin, me.uid, "rejected", "no"), false, "already decided");
  assert.equal(await send(me), false);
});

test("after a change request the applicant can send again", options, async () => {
  const me = fresh();
  await send(me);
  assert.equal(await decide(admin, me.uid, "changes_requested", "Add a link"), true);
  assert.equal(await send(me), true);
});
