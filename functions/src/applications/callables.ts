// Photographer applications (photographers/index.html and the queue on photos/admin.html).
// submitApplication: any signed in account with a verified email. reviewApplication: admins only.
// The ID and selfie are personal data: only admins can read them, and a final decision deletes them.
import { FieldValue, type DocumentSnapshot } from "firebase-admin/firestore";
import { logger } from "firebase-functions/v2";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { setPhotographerPhotoStatus } from "../admin";
import {
  APPLICATIONS_LIMIT_GLOBAL_HOUR,
  APPLICATIONS_LIMIT_PER_IP_HOUR,
  ENFORCE_APP_CHECK,
  MAX_REJECT_REASON_CHARS,
  ORGANISER_EMAIL,
  REGION,
  photographersUrl,
  siteOrigin,
} from "../config";
import { auth, bucket, db } from "../firebase";
import { keepOnlyOwnerSignIn } from "../lib/accounts";
import { callerOf, requireCurrentAdmin } from "../lib/authz";
import { clientIp, consumeRateLimit, HOUR_MS } from "../lib/rateLimit";
import { invalid, requireEmail, requireId, requireText } from "../lib/validate";
import { objectInfo } from "../orders/access";
import { applicationDecisionMail, applicationReceivedMail, queueMail } from "../orders/emails";
import {
  COLLECTIONS,
  PHOTOGRAPHER_GCASH_DOC,
  PHOTOGRAPHER_PRIVATE_SUBCOLLECTION,
  PHOTOGRAPHER_PROFILE_DOC,
  VERIFICATION_SLOTS,
  portfolioPath,
  verificationPath,
  type ApplicationDoc,
  type PhotographerDoc,
  type PhotographerGcash,
  type ReviewApplicationRequest,
  type ReviewApplicationResponse,
  type SubmitApplicationRequest,
  type SubmitApplicationResponse,
} from "../types";
import { canSubmit, parseApplication, STATUS_AFTER } from "./logic";

/* ---------- submitApplication ---------- */

export const submitApplication = onCall<SubmitApplicationRequest, Promise<SubmitApplicationResponse>>(
  { region: REGION, enforceAppCheck: ENFORCE_APP_CHECK },
  async (request) => {
    const { uid } = callerOf(request);
    if (request.auth?.token.email_verified !== true) throw new HttpsError("permission-denied", "Verify your email address first.");
    const email = requireEmail(request.auth.token.email);
    const fields = parseApplication(request.data);

    const firestore = db();
    const ip = clientIp(request.rawRequest.headers["x-forwarded-for"], request.rawRequest.ip);
    const busy = () => new HttpsError("resource-exhausted", "Too many applications right now. Try again in an hour.");
    if (!(await consumeRateLimit(firestore, { scope: "applications:ip", subject: ip, limit: APPLICATIONS_LIMIT_PER_IP_HOUR, windowMs: HOUR_MS }))) throw busy();

    const ref = firestore.collection(COLLECTIONS.applications).doc(uid);
    const photographerRef = firestore.collection(COLLECTIONS.photographers).doc(uid);
    const requireOpen = (current: DocumentSnapshot, photographer: DocumentSnapshot) => {
      if (photographer.exists) throw new HttpsError("failed-precondition", "This account already has a photographer profile.");
      if (!canSubmit((current.data() as ApplicationDoc | undefined)?.status)) {
        throw new HttpsError("failed-precondition", "Your application was already sent.");
      }
    };
    requireOpen(await ref.get(), await photographerRef.get());

    // storage.rules already checked type and size; here only that every file the application names is there.
    const paths = [
      ...VERIFICATION_SLOTS.map((slot) => verificationPath(uid, slot)),
      ...fields.sampleSlots.map((slot) => portfolioPath(uid, slot)),
    ];
    const found = await Promise.all(paths.map(objectInfo));
    if (found.some((info) => info === null)) {
      throw new HttpsError("failed-precondition", "A photo is missing. Choose your ID, selfie and samples again.");
    }
    // Shared by everyone, so only a call that is about to email the organisers counts against it.
    if (!(await consumeRateLimit(firestore, { scope: "applications:global", subject: "all", limit: APPLICATIONS_LIMIT_GLOBAL_HOUR, windowMs: HOUR_MS }))) throw busy();

    await firestore.runTransaction(async (tx) => {
      requireOpen(...(await Promise.all([tx.get(ref), tx.get(photographerRef)])));
      tx.set(ref, {
        ...fields,
        email,
        status: "submitted",
        reviewNote: null,
        consentAt: FieldValue.serverTimestamp(),
        submittedAt: FieldValue.serverTimestamp(),
        reviewedAt: null,
      });
      queueMail(firestore, tx, applicationReceivedMail(ORGANISER_EMAIL, { fullName: fields.fullName, link: `${siteOrigin()}/photos/admin.html` }));
    });
    logger.info("photographer application submitted", { uid });
    return { status: "submitted" };
  },
);

/* ---------- reviewApplication ---------- */

async function deleteFolder(prefix: string): Promise<boolean> {
  try {
    await bucket().deleteFiles({ prefix });
    return true;
  } catch (err) {
    logger.error("application files not deleted", { prefix, error: err instanceof Error ? err.message : String(err) });
    return false;
  }
}

export const reviewApplication = onCall<ReviewApplicationRequest, Promise<ReviewApplicationResponse>>(
  { region: REGION },
  async (request) => {
    const admin = await requireCurrentAdmin(request, auth());
    const data = (request.data ?? {}) as Partial<ReviewApplicationRequest>;
    const uid = requireId(data.uid, "uid");
    const action = data.action;
    if (action !== "approve" && action !== "request_changes" && action !== "reject") invalid("Unknown action.");
    const note = action === "approve" ? null : requireText(data.note, "A note to the applicant", MAX_REJECT_REASON_CHARS);

    const firestore = db();
    const ref = firestore.collection(COLLECTIONS.applications).doc(uid);
    const requireSubmitted = (app: ApplicationDoc | undefined): ApplicationDoc => {
      if (!app) throw new HttpsError("not-found", "Application not found.");
      if (app.status !== "submitted") throw new HttpsError("failed-precondition", "This application was already reviewed.");
      return app;
    };

    // Approval creates the profile. An existing one came from an invite, which already prepared the account: keep it.
    // A revoked one stays revoked (invite again to restore it).
    const isInvited = (profile: DocumentSnapshot) => {
      if (profile.exists && profile.get("active") !== true) {
        throw new HttpsError("failed-precondition", "This photographer was revoked. Invite them again, or decline the application.");
      }
      return profile.exists;
    };

    if (action === "approve") {
      requireSubmitted((await ref.get()).data() as ApplicationDoc | undefined);
      if (!isInvited(await firestore.collection(COLLECTIONS.photographers).doc(uid).get())) {
        // Claim first: it grants nothing without the active photographers/{uid} doc written below, and a failure
        // here leaves the application in the queue so the admin can simply try again.
        const user = await auth().getUser(uid);
        // Before the role is granted: only the owner of the address may be able to use this account.
        await keepOnlyOwnerSignIn(auth(), user);
        await auth().setCustomUserClaims(uid, { ...(user.customClaims ?? {}), photographer: true });
      }
    }

    const status = STATUS_AFTER[action];
    await firestore.runTransaction(async (tx) => {
      const photographerRef = firestore.collection(COLLECTIONS.photographers).doc(uid);
      const privateRef = photographerRef.collection(PHOTOGRAPHER_PRIVATE_SUBCOLLECTION);
      const gcashRef = privateRef.doc(PHOTOGRAPHER_GCASH_DOC);
      const [snap, gcashSnap, profileSnap] = await Promise.all([tx.get(ref), tx.get(gcashRef), tx.get(photographerRef)]);
      const app = requireSubmitted(snap.data() as ApplicationDoc | undefined);
      const invited = action === "approve" && isInvited(profileSnap);
      // An invite saves no GCash details, so take them from the application. Never replace saved ones.
      if (action === "approve" && !gcashSnap.exists) {
        const gcash: PhotographerGcash = { gcashName: app.gcashName, gcashNumber: app.gcashNumber, qrPath: null };
        tx.set(gcashRef, gcash);
      }
      if (action === "approve" && !invited) {
        const profile: PhotographerDoc = {
          name: app.displayName,
          credit: `Photo by ${app.displayName}`,
          active: true,
        };
        tx.set(photographerRef, profile);
        tx.set(privateRef.doc(PHOTOGRAPHER_PROFILE_DOC), {
          email: app.email,
          invitedBy: admin.uid,
          invitedAt: FieldValue.serverTimestamp(),
        });
      }
      tx.update(ref, { status, reviewNote: note, reviewedAt: FieldValue.serverTimestamp() });
      queueMail(firestore, tx, applicationDecisionMail(app.email, { action, note, link: photographersUrl() }));
    });

    let filesDeleted = true;
    if (action !== "request_changes") filesDeleted = await deleteFolder(`${verificationPath(uid, "")}`);
    if (action === "reject") filesDeleted = (await deleteFolder(`${portfolioPath(uid, "")}`)) && filesDeleted;
    // Same as a re-invite: photos hidden by an earlier revoke go back on sale.
    if (action === "approve") await setPhotographerPhotoStatus(firestore, uid, "withdrawn", "tagged");
    logger.info("photographer application reviewed", { uid, status, filesDeleted, by: admin.uid });
    return { uid, status, filesDeleted };
  },
);
