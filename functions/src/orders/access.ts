// Shared plumbing for the order callables: buyer token checks, Storage object checks, time formatting.
import type { DocumentReference, Timestamp, Transaction } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { bucket, db } from "../firebase";
import { cleanImage, saveOverUpload } from "../lib/cleanUpload";
import { tokenMatchesAny } from "../lib/tokens";
import { invalid, requireId } from "../lib/validate";
import {
  COLLECTIONS,
  ORDER_BUYER_DOC,
  ORDER_PRIVATE_SUBCOLLECTION,
  type OrderAccessRequest,
  type OrderBuyer,
  type OrderDoc,
} from "../types";

export interface OrderAccess {
  orderId: string;
  token: string;
  ref: DocumentReference;
}

/** Validates { orderId, token } shapes. The token itself is checked against the order later. */
export function parseOrderAccess(data: unknown): OrderAccess {
  const d = (data ?? {}) as Partial<OrderAccessRequest>;
  const orderId = requireId(d.orderId, "orderId");
  if (typeof d.token !== "string" || d.token.length === 0 || d.token.length > 256) invalid("token is required");
  return { orderId, token: d.token, ref: db().collection(COLLECTIONS.orders).doc(orderId) };
}

/** One error for a missing order and a wrong token, so the link reveals nothing. */
export function deniedLink(): HttpsError {
  return new HttpsError("permission-denied", "This order link is not valid.");
}

export function orderBuyerRef(order: DocumentReference): DocumentReference {
  return order.collection(ORDER_PRIVATE_SUBCOLLECTION).doc(ORDER_BUYER_DOC);
}

/** The buyer's details. Orders made before they moved to private/buyer hold them on the order itself. */
export function buyerOf(order: OrderDoc | undefined, buyer: OrderBuyer | undefined): OrderBuyer | undefined {
  if (buyer) return buyer;
  const old = order as (OrderDoc & { buyerEmail?: string; accessTokenHashes?: string[] }) | undefined;
  return old?.accessTokenHashes ? { email: old.buyerEmail ?? "", accessTokenHashes: old.accessTokenHashes } : undefined;
}

/** The order when the token matches, otherwise throws deniedLink. Hashes are always compared in constant time. */
export function requireOrderForToken(order: OrderDoc | undefined, buyer: OrderBuyer | undefined, token: string): OrderDoc {
  const ok = tokenMatchesAny(token, buyerOf(order, buyer)?.accessTokenHashes);
  if (!order || !ok) throw deniedLink();
  return order;
}

/** Reads the order and its buyer details, inside the transaction when one is given. */
export async function readOrder(ref: DocumentReference, tx?: Transaction): Promise<[OrderDoc | undefined, OrderBuyer | undefined]> {
  const [order, buyer] = await (tx ?? db()).getAll(ref, orderBuyerRef(ref));
  return [order.data() as OrderDoc | undefined, buyer.data() as OrderBuyer | undefined];
}

/** The buyer's order, once the token in the link is right. */
export async function openOrder(access: OrderAccess, tx?: Transaction): Promise<OrderDoc> {
  return requireOrderForToken(...(await readOrder(access.ref, tx)), access.token);
}

export function iso(t: Timestamp | null | undefined): string | null {
  return t ? t.toDate().toISOString() : null;
}

export interface ObjectInfo {
  size: number;
  contentType: string;
  generation: string;
}

/** Size, content type and generation of a Storage object, or null when it does not exist. */
export async function objectInfo(path: string): Promise<ObjectInfo | null> {
  const file = bucket().file(path);
  const [exists] = await file.exists();
  if (!exists) return null;
  const [meta] = await file.getMetadata();
  return { size: Number(meta.size ?? 0), contentType: String(meta.contentType ?? ""), generation: String(meta.generation ?? "") };
}

export type UploadProblem = "missing" | "size" | "type";

/**
 * Accepts an image somebody uploaded, going by its content: null when it is fine and now holds only the picture,
 * otherwise what is wrong with it. A file that is not an image is removed, so its name can be used again.
 */
export async function acceptImageUpload(path: string, maxBytes: number): Promise<UploadProblem | null> {
  const info = await objectInfo(path);
  if (!info) return "missing";
  if (info.size <= 0 || info.size > maxBytes) return "size";
  const file = bucket().file(path);
  const [input] = await file.download();
  const clean = await cleanImage(input);
  if (!clean) {
    await file.delete({ ignoreNotFound: true, ifGenerationMatch: info.generation });
    return "type";
  }
  await saveOverUpload(file, info.generation, clean);
  return null;
}
