// Cloud Functions entry point (gen 2). Every deployed function is re-exported here.
import { ensureApp } from "./firebase";
import "./globalOptions";

ensureApp();

export { searchPhotos } from "./photos/search";
export { onPhotoUploaded } from "./pipeline/onPhotoUploaded";
export { createOrders, getOrder, submitReceipt, getDownloads } from "./orders/buyer";
export { reviewOrder, saveGcashProfile } from "./orders/photographer";
export { submitApplication, reviewApplication } from "./applications/callables";
export { cleanupOrderReceipts } from "./orders/cleanup";
export { invitePhotographer, revokePhotographer, importBibs, tagPhoto } from "./admin";
