// The TTL policy deletes unpaid orders but not what the buyer uploaded for them.
import { onDocumentDeleted } from "firebase-functions/v2/firestore";
import { REGION } from "../config";
import { bucket } from "../firebase";
import { COLLECTIONS, receiptPathPrefix } from "../types";

export const cleanupOrderReceipts = onDocumentDeleted({ document: `${COLLECTIONS.orders}/{orderId}`, region: REGION }, async (event) => {
  await bucket().deleteFiles({ prefix: receiptPathPrefix(event.params.orderId) });
});
