// Search, orders, uploads and roles against the local Firebase emulators. Skipped when they are not running. From the
// repo root: firebase emulators:exec --project techrun-2027 --only auth,firestore,storage "npm --prefix functions test"
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { Timestamp } from "firebase-admin/firestore";
import type { StorageObjectData } from "firebase-functions/v2/storage";
import sharp from "sharp";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { HOUR_MS, rateLimitDocId, windowStart } from "../src/lib/rateLimit";
import { hashToken } from "../src/lib/tokens";

vi.mock("../src/pipeline/ocr", () => ({ detectText: async () => ({ tokens: [] }) }));
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const PROJECT = process.env.GCLOUD_PROJECT ?? "techrun-2027";
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const running = Boolean(authHost && process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_STORAGE_EMULATOR_HOST);
process.env.FIREBASE_CONFIG ??= JSON.stringify({ projectId: PROJECT, storageBucket: `${PROJECT}.appspot.com` });

const EVENT = `test-${randomUUID().slice(0, 8)}`;
const SEARCH_FIELDS = ["height", "id", "photographerCredit", "photographerUid", "previewPath", "takenAt", "thumbPath", "width"];
const uniqueBib = () => String(randomInt(10_000, 99_999));
const uniqueRef = () => String(randomInt(10 ** 12, 10 ** 13));
const picture = (options: object = {}) => sharp({ create: { width: 640, height: 480, channels: 3, background: "#456", ...options } });

describe.skipIf(!running)("functions on the emulators", async () => {
  const { auth, bucket, db } = await import("../src/firebase");
  const { importBibs, invitePhotographer, revokePhotographer, tagPhoto } = await import("../src/admin");
  const { createOrders, getDownloads, getOrder, submitReceipt } = await import("../src/orders/buyer");
  const { reviewOrder, saveGcashProfile } = await import("../src/orders/photographer");
  const { searchPhotos } = await import("../src/photos/search");
  const { reviewApplication, submitApplication } = await import("../src/applications/callables");
  const { processOriginal } = await import("../src/pipeline/onPhotoUploaded");

  /** Calls a function as its emulator would: `who` signed in, from an address of its own unless one is given. */
  type Runnable = { run: (request: never) => unknown };
  const call = async <F extends Runnable>(fn: F, data: unknown, who?: object, ip = [10, randomInt(256), randomInt(256), randomInt(256)].join(".")) =>
    (await fn.run({ data, auth: who, rawRequest: { headers: { "x-forwarded-for": ip } } } as never)) as Awaited<ReturnType<F["run"]>>;
  const signedIn = (uid: string, claims: object = {}) => ({ uid, token: { uid, email_verified: true, auth_time: Math.floor(Date.now() / 1000), ...claims } });
  const refused = (code: string, message?: RegExp) => expect.objectContaining({ code, ...(message ? { message: expect.stringMatching(message) } : {}) });

  async function addPhotographer(): Promise<string> {
    const uid = `p-${randomUUID()}`;
    await db().doc(`photographers/${uid}`).set({ name: "Lena Cruz", credit: "Photo by Lena Cruz", active: true });
    await db().doc(`photographers/${uid}/private/gcash`).set({ gcashName: "LENA C.", gcashNumber: "09171234567", qrPath: null });
    return uid;
  }
  async function addPhoto(photographerUid: string, bibs: string[], more: object = {}): Promise<string> {
    const id = randomUUID();
    const [previewPath, thumbPath] = ["previews", "thumbs"].map((folder) => `${folder}/${EVENT}/${id}.jpg`);
    await db().doc(`photos/${id}`).set({ eventId: EVENT, photographerUid, photographerCredit: "Photo by Lena Cruz", bibs, suggestedBibs: [], status: "tagged",
      source: "manual", confidence: 1, takenAt: Timestamp.now(), uploadedAt: Timestamp.now(), previewPath, thumbPath, width: 640, height: 480, ...more });
    return id;
  }
  const order = async (photoIds: string[], buyerEmail = `${randomUUID()}@example.com`) => (await call(createOrders, { buyerName: "Ana Reyes", buyerEmail, photoIds }))[0];
  async function pay({ orderId, token }: { orderId: string; token: string }, gcashRef = uniqueRef()): Promise<void> {
    const receiptPath = `receipts/${orderId}/receipt-1`;
    await bucket().file(receiptPath).save(await picture().png().toBuffer(), { contentType: "image/png" });
    await call(submitReceipt, { orderId, token, gcashRef, receiptPath });
  }

  const clearCount = (scope: string, subject: string) => db().doc(`rateLimits/${rateLimitDocId(scope, subject, windowStart(Date.now(), HOUR_MS))}`).delete();
  let lens = "";
  let other = "";
  beforeAll(async () => {
    await clearCount("orders:global", "all"); // so the tests can run many times against the same emulators
    [lens, other] = [await addPhotographer(), await addPhotographer()];
  });

  describe("search", () => {
    it("answers with the photos of one bib and does not name the other runners in them", async () => {
      const bib = uniqueBib();
      const shared = await addPhoto(lens, [bib, uniqueBib()]);
      await Promise.all(["review", "untagged", "withdrawn"].map((status) => addPhoto(lens, [bib], { status })));
      const { photos } = await call(searchPhotos, { bib: ` #${bib} ` });
      expect(photos.map((p) => p.id)).toEqual([shared]);
      expect(Object.keys(photos[0]).sort()).toEqual(SEARCH_FIELDS);
    });

    it("goes on after the last photo, newest first, inside one event", async () => {
      const bib = uniqueBib();
      const at = (seconds: number) => ({ takenAt: Timestamp.fromMillis(1_800_000_000_000 + seconds * 1000) });
      const [first, second] = [await addPhoto(lens, [bib], at(20)), await addPhoto(lens, [bib], at(10))];
      expect((await call(searchPhotos, { bib, eventId: EVENT })).photos.map((p) => p.id)).toEqual([first, second]);
      expect((await call(searchPhotos, { bib, eventId: EVENT, after: first })).photos.map((p) => p.id)).toEqual([second]);
      expect((await call(searchPhotos, { bib, eventId: "another-event" })).photos).toEqual([]);
    });

    it("needs a bib number", async () => {
      for (const bib of [undefined, "", "12", "123456", "10*", ["1001"], { in: ["1001"] }]) await expect(call(searchPhotos, { bib })).rejects.toEqual(refused("invalid-argument"));
      await expect(call(searchPhotos, { bib: "1001", after: "../orders/x" })).rejects.toEqual(refused("invalid-argument"));
    });
  });

  describe("orders", () => {
    it("keeps the buyer's email and link keys off the order the photographer reads", async () => {
      const buyerEmail = `${randomUUID()}@example.com`;
      const { orderId, token } = await order([await addPhoto(lens, [uniqueBib()])], buyerEmail);
      const saved = JSON.stringify((await db().doc(`orders/${orderId}`).get()).data());
      for (const secret of [buyerEmail, token, hashToken(token)]) expect(saved).not.toContain(secret);
      expect((await db().doc(`orders/${orderId}/private/buyer`).get()).data()).toEqual({ email: buyerEmail, accessTokenHashes: [hashToken(token)] });
      expect(JSON.stringify(await call(getOrder, { orderId, token }))).not.toContain(buyerEmail);
    });

    it("opens with its own link only, and a wrong link says nothing about the order", async () => {
      const { orderId, token } = await order([await addPhoto(lens, [uniqueBib()])]);
      const another = await order([await addPhoto(lens, [uniqueBib()])]);
      const answers = await Promise.all([{ orderId, token: another.token }, { orderId, token: "x" }, { orderId: "missing", token }]
        .map((access) => (call(getOrder, access) as Promise<unknown>).catch((err: Error) => `${(err as Error & { code: string }).code}: ${err.message}`)));
      expect(new Set(answers)).toEqual(new Set(["permission-denied: This order link is not valid."]));
      await expect(call(getDownloads, { orderId, token })).rejects.toEqual(refused("failed-precondition"));
    });

    it("sets price and status itself", async () => {
      const [a, b] = [await addPhoto(lens, [uniqueBib()]), await addPhoto(lens, [uniqueBib()])];
      const [created] = await call(createOrders, { buyerName: "Ana Reyes", buyerEmail: `${randomUUID()}@example.com`, photoIds: [a, b], amount: 1, pricePerPhoto: 1, status: "approved" });
      const saved = (await db().doc(`orders/${created.orderId}`).get()).data();
      expect(saved).toMatchObject({ status: "awaiting_payment", count: 2, amount: 2 * saved?.pricePerPhoto });
      expect(saved?.pricePerPhoto).toBeGreaterThan(1);
    });

    it("keeps links of older orders working and moves the buyer's details on review", async () => {
      const { orderId, token } = await order([await addPhoto(lens, [uniqueBib()])]);
      const [ref, buyer] = [db().doc(`orders/${orderId}`), db().doc(`orders/${orderId}/private/buyer`)];
      await ref.update({ buyerEmail: "ana@example.com", accessTokenHashes: [hashToken(token)] });
      await buyer.delete();
      await expect(call(getOrder, { orderId, token: "x" })).rejects.toEqual(refused("permission-denied"));
      await pay({ orderId, token });
      await call(reviewOrder, { orderId, action: "approve" }, signedIn(lens));
      const saved = (await ref.get()).data() ?? {};
      expect(["buyerEmail" in saved, "accessTokenHashes" in saved, saved.status]).toEqual([false, false, "approved"]);
      expect((await buyer.get()).data()).toMatchObject({ email: "ana@example.com", accessTokenHashes: [hashToken(token), expect.any(String)] });
      expect((await call(getOrder, { orderId, token })).status).toBe("approved");
    });

    it("limits unpaid orders per inbox, also for orders sent at the same time", async () => {
      const photoIds = [await addPhoto(lens, [uniqueBib()]), await addPhoto(other, [uniqueBib()])];
      const name = `ana${randomBytes(6).toString("hex")}`;
      const create = (tag: string) => call(createOrders, { buyerName: "Ana Reyes", buyerEmail: `${name.slice(0, 4)}.${name.slice(4)}${tag}@gmail.com`, photoIds });
      const results = await Promise.allSettled(["", "+a", "+b", "+c", "+d", "+e", "+f"].map(create));
      let unpaid = results.flatMap((r) => (r.status === "fulfilled" ? r.value : [])).length;
      expect(unpaid).toBeLessThanOrEqual(10);
      await clearCount("orders:email", `${name}@gmail.com`); // the hourly limit would answer first
      for (; unpaid < 10; unpaid += 2) await create("");
      await expect(create("+g")).rejects.toEqual(refused("resource-exhausted", /^You have 10 unpaid orders/));
    });

    it("can be reviewed once, by its own photographer", async () => {
      const created = await order([await addPhoto(lens, [uniqueBib()])]);
      const review = (who?: object, action = "approve") => call(reviewOrder, { orderId: created.orderId, action, reason: "The amount is different." }, who);
      await expect(review(signedIn(lens))).rejects.toEqual(refused("failed-precondition"));
      await pay(created);
      await expect(review()).rejects.toEqual(refused("unauthenticated"));
      await expect(review(signedIn(other, { photographer: true }))).rejects.toEqual(refused("permission-denied"));
      await expect(review(signedIn("someone", { admin: true }))).rejects.toEqual(refused("permission-denied"));
      expect(await review(signedIn(lens))).toMatchObject({ status: "approved" });
      await expect(review(signedIn(lens), "reject")).rejects.toEqual(refused("failed-precondition"));
    });

    it("flags a reference number used twice and names only the photographer's own orders", async () => {
      const gcashRef = uniqueRef();
      const [mine, again, theirs] = [await order([await addPhoto(lens, [uniqueBib()])]), await order([await addPhoto(lens, [uniqueBib()])]), await order([await addPhoto(other, [uniqueBib()])])];
      for (const created of [mine, again, theirs]) await pay(created, gcashRef);
      const flags = async (id: string) => { const d = await db().doc(`orders/${id}`).get(); return [d.get("duplicateRef"), d.get("duplicateOrderIds")]; };
      expect(await Promise.all([mine, again, theirs].map((o) => flags(o.orderId)))).toEqual([[false, []], [true, [mine.orderId]], [true, []]]);
    });
  });

  describe("uploads", () => {
    it("takes a receipt only when it is a picture, and keeps only the picture", async () => {
      const { orderId, token } = await order([await addPhoto(lens, [uniqueBib()])]);
      const file = bucket().file(`receipts/${orderId}/receipt-1`);
      const send = () => call(submitReceipt, { orderId, token, gcashRef: uniqueRef(), receiptPath: file.name });
      await expect(send()).rejects.toEqual(refused("invalid-argument", /Upload the receipt/));
      await file.save(Buffer.from("<html>not a picture</html>".repeat(20)), { contentType: "image/png" });
      await expect(send()).rejects.toEqual(refused("invalid-argument", /JPG, PNG or WEBP/));
      expect((await file.exists())[0]).toBe(false);

      await file.save(Buffer.concat([await picture().jpeg().toBuffer(), Buffer.from("<html>after the picture</html>")]),
        { contentType: "image/webp", metadata: { cacheControl: "public, max-age=31536000", contentDisposition: 'attachment; filename="receipt.exe"' } });
      expect((await send()).status).toBe("submitted");
      const [[bytes], [meta]] = await Promise.all([file.download(), file.getMetadata()]);
      expect(bytes.includes("<html>")).toBe(false);
      expect(meta).toMatchObject({ contentType: "image/jpeg", contentDisposition: "inline", cacheControl: "private, max-age=0, no-store" });
    });

    it("saves payout details for active photographers only, with a QR code that is a picture", async () => {
      const uid = await addPhotographer();
      const qrPath = `qr/${uid}/${randomUUID()}.png`;
      const save = (more: object = {}, who = signedIn(uid, { photographer: true })) => call(saveGcashProfile, { gcashName: "Lena Cruz", gcashNumber: "0917 123 4567", qrPath: null, ...more }, who);
      await expect(save({}, signedIn(uid))).rejects.toEqual(refused("permission-denied"));
      await expect(save({ qrPath: `qr/${lens}/${randomUUID()}.png` })).rejects.toEqual(refused("invalid-argument"));
      await bucket().file(qrPath).save("not a picture", { contentType: "image/png" });
      await expect(save({ qrPath })).rejects.toEqual(refused("invalid-argument"));
      await bucket().file(qrPath).save(await picture().png().toBuffer(), { contentType: "image/png" });
      expect(await save({ qrPath })).toMatchObject({ gcashNumber: "09171234567", qrPath });
      await db().doc(`photographers/${uid}`).update({ active: false });
      await expect(save({ gcashNumber: "09999999999" })).rejects.toEqual(refused("permission-denied"));
      expect((await db().doc(`photographers/${uid}/private/gcash`).get()).get("gcashNumber")).toBe("09171234567");
    });

    it("keeps no location or serial number in a race photo, and handles each upload once", async () => {
      const user = await auth().createUser({ email: `${randomUUID()}@example.com`, emailVerified: true });
      await auth().setCustomUserClaims(user.uid, { photographer: true });
      await db().doc(`photographers/${user.uid}`).set({ name: "Lena Cruz", credit: "Photo by Lena Cruz", active: true });
      const [id, taken] = [randomUUID(), "2026:03:14 06:30:05"];
      const file = bucket().file(`originals/${EVENT}/${user.uid}/${id}.jpg`);
      await file.save(await picture().withExif({ IFD0: { Artist: "Lena Cruz" }, IFD2: { DateTimeOriginal: taken, BodySerialNumber: "SN-123456" },
        IFD3: { GPSLatitudeRef: "N", GPSLatitude: "14/1 35/1 0/1" } }).jpeg().toBuffer(), { contentType: "image/jpeg", metadata: { metadata: { originalName: "IMG_1.jpg" } } });
      const event = async () => ({ ...(await file.getMetadata())[0], bucket: bucket().name }) as unknown as StorageObjectData;
      await processOriginal(await event());

      const [clean] = await file.download();
      const exif = (await sharp(clean).metadata()).exif?.toString("latin1") ?? "";
      expect([exif.includes(taken), exif.includes("Lena Cruz"), exif.includes("SN-123456"), clean.includes("GPS")]).toEqual([true, true, false, false]);
      const paths = db().doc(`photos/${id}/private/paths`);
      const first = (await paths.get()).data();
      expect(first).toMatchObject({ pipelineState: "done", pipelineError: null, originalName: "IMG_1.jpg", contentType: "image/jpeg", sizeBytes: clean.length });
      await processOriginal(await event()); // the event of the clean copy the server saved
      expect((await paths.get()).data()).toEqual(first);
    });
  });

  describe("roles", () => {
    const signInWithPassword = async (email: string, password: string) =>
      (await fetch(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=test`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password, returnSecureToken: true }) })).status;
    async function addAdmin() {
      const { uid } = await auth().createUser({ email: `${randomUUID()}@example.com`, emailVerified: true });
      await auth().setCustomUserClaims(uid, { admin: true });
      return signedIn(uid, { admin: true });
    }

    it("gives the photographer role to the owner of the address", async () => {
      const [email, password] = [`${randomUUID()}@example.com`, "an-older-password"];
      const { uid } = await auth().createUser({ email, password, emailVerified: true });
      expect(await signInWithPassword(email, password)).toBe(200);
      expect(await call(invitePhotographer, { email, name: "Lena Cruz", credit: "" }, await addAdmin())).toEqual({ uid, created: false });
      expect(await signInWithPassword(email, password)).toBe(400);
      expect((await auth().getUser(uid)).customClaims).toEqual({ photographer: true });
    });

    it("stops an admin whose role was removed, whatever their session still says", async () => {
      const photoId = await addPhoto(lens, [uniqueBib()]);
      const admin = await addAdmin();
      const actions: [Runnable, object][] = [[invitePhotographer, { email: `${randomUUID()}@example.com`, name: "Lena Cruz" }], [revokePhotographer, { uid: lens }],
        [importBibs, { eventId: EVENT, csvText: "9999,3K" }], [tagPhoto, { photoId, bibs: [] }]];
      expect(await call(importBibs, { eventId: EVENT, csvText: "9999,3K" }, admin)).toMatchObject({ imported: 1 });
      await auth().setCustomUserClaims(admin.uid, {});
      for (const [fn, data] of actions) await expect(call(fn, data, admin)).rejects.toEqual(refused("permission-denied"));
      for (const [fn, data] of actions) await expect(call(fn, data, signedIn("p", { photographer: true }))).rejects.toEqual(refused("permission-denied"));
      expect((await db().doc(`photographers/${lens}`).get()).get("active")).toBe(true);
    });

    it("shuts out an earlier password and session when an application is approved", async () => {
      const email = `${randomUUID()}@example.com`;
      const password = "a-strangers-password";
      const { uid } = await auth().createUser({ email, password, emailVerified: true });
      type Reply = { idToken: string; refreshToken: string; error?: { message: string } };
      const post = async (path: string, body: object): Promise<Reply> =>
        (await fetch(`http://${authHost}/${path}?key=fake`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json() as Promise<Reply>;
      const signIn = () => post("identitytoolkit.googleapis.com/v1/accounts:signInWithPassword", { email, password, returnSecureToken: true });
      const earlier = await signIn();
      expect(earlier.refreshToken).toBeTruthy();

      for (const path of [`verification/${uid}/id`, `verification/${uid}/selfie`, `portfolio/${uid}/1`]) {
        await bucket().file(path).save(await picture().png().toBuffer(), { contentType: "image/png" });
      }
      await clearCount("applications:global", "all");
      await call(submitApplication, { fullName: "Ana Reyes", displayName: "Studio 8", idType: "passport", links: ["instagram.com/ana"], sampleSlots: ["1"],
        gcashName: "ANA R.", gcashNumber: "09171234567", consent: true }, signedIn(uid, { email }));
      await new Promise((resolve) => setTimeout(resolve, 1100)); // token times count whole seconds
      await call(reviewApplication, { uid, action: "approve" }, await addAdmin());

      expect((await signIn()).error?.message).toBe("INVALID_PASSWORD");
      await expect(auth().verifyIdToken(earlier.idToken, true)).rejects.toEqual(expect.objectContaining({ code: "auth/id-token-revoked" }));
      expect((await auth().getUser(uid)).customClaims).toEqual({ photographer: true });
      expect((await db().doc(`photographers/${uid}`).get()).get("active")).toBe(true);
    });
  });
});
