// Photo search for runners (no sign in): the photos of one bib number, newest first. Browsers cannot list photos
// themselves (firestore.rules), and the answer leaves out the other bibs in a group shot, so a search shows the
// photos of the bib somebody typed and nothing about other runners.
import { logger } from "firebase-functions/v2";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { ENFORCE_APP_CHECK, REGION, SEARCH_LIMIT_PER_IP_HOUR, SEARCH_PAGE_SIZE } from "../config";
import { db } from "../firebase";
import { clientIp, consumeRateLimit, HOUR_MS } from "../lib/rateLimit";
import { invalid, normalizeBib, requireId } from "../lib/validate";
import { COLLECTIONS, type FoundPhoto, type PhotoDoc, type SearchPhotosRequest, type SearchPhotosResponse } from "../types";

/** What a buyer sees of a photo. */
export function toFoundPhoto(id: string, p: PhotoDoc): FoundPhoto {
  return {
    id,
    photographerUid: p.photographerUid,
    photographerCredit: p.photographerCredit,
    thumbPath: p.thumbPath,
    previewPath: p.previewPath,
    width: p.width,
    height: p.height,
    takenAt: p.takenAt.toDate().toISOString(),
  };
}

export const searchPhotos = onCall<SearchPhotosRequest, Promise<SearchPhotosResponse>>(
  { region: REGION, enforceAppCheck: ENFORCE_APP_CHECK },
  async (request) => {
    const data = (request.data ?? {}) as Partial<SearchPhotosRequest>;
    const bib = normalizeBib(data.bib);
    if (!bib) invalid("bib must be 3 to 5 digits");
    const eventId = data.eventId ? requireId(data.eventId, "eventId") : null;
    const after = data.after ? requireId(data.after, "after") : null;

    const firestore = db();
    const ip = clientIp(request.rawRequest?.headers?.["x-forwarded-for"], request.rawRequest?.ip);
    // Many phones share one address, so a busy counter must never stop a search: only a real "too many" does.
    const allowed = await consumeRateLimit(firestore, { scope: "photos:ip", subject: ip, limit: SEARCH_LIMIT_PER_IP_HOUR, windowMs: HOUR_MS })
      .catch((err: unknown) => {
        logger.warn("searchPhotos: could not count this search", { error: err instanceof Error ? err.message : String(err) });
        return true;
      });
    if (!allowed) throw new HttpsError("resource-exhausted", "Too many searches from this connection. Try again in an hour.");

    const photos = firestore.collection(COLLECTIONS.photos);
    let query = photos.where("bibs", "array-contains", bib).where("status", "==", "tagged").orderBy("takenAt", "desc").limit(SEARCH_PAGE_SIZE);
    if (eventId) query = query.where("eventId", "==", eventId);
    if (after) {
      const last = await photos.doc(after).get();
      if (!last.exists) invalid("after is not a photo of this search");
      query = query.startAfter(last);
    }
    const { docs } = await query.get();
    return { photos: docs.map((d) => toFoundPhoto(d.id, d.data() as PhotoDoc)) };
  },
);
