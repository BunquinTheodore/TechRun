// The TTL policy deletes unpaid orders, but not the buyer's details stored under them or the receipts they uploaded.
import { onDocumentDeleted } from "firebase-functions/v2/firestore";
import { REGION } from "../config";
import { bucket, db } from "../firebase";
import { COLLECTIONS, receiptPathPrefix } from "../types";
import { orderBuyerRef } from "./access";

export const cleanupOrderReceipts = onDocumentDeleted({ document: `${COLLECTIONS.orders}/{orderId}`, region: REGION }, async (event) => {
  const { orderId } = event.params;
  await Promise.all([
    orderBuyerRef(db().collection(COLLECTIONS.orders).doc(orderId)).delete(),
    bucket().deleteFiles({ prefix: receiptPathPrefix(orderId) }),
  ]);
});
