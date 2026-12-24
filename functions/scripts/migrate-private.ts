// One time upgrade of orders and photos made before this version: the buyer's email and link tokens of every order go
// to orders/{id}/private/buyer, and every original is saved the way the pipeline saves new ones (lib/cleanUpload.ts).
// Links already sent to buyers keep working. Safe to run again.
//
// Run from functions/ with Application Default Credentials, after deploying the functions. Dry run first:
//   npx tsx scripts/migrate-private.ts --project <project-id> --bucket <default bucket>
//   npx tsx scripts/migrate-private.ts --project <project-id> --bucket <default bucket> --apply
import { initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore, type DocumentReference } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { cleanImage, saveOverUpload } from "../src/lib/cleanUpload";
import { buyerOf, orderBuyerRef, readOrder } from "../src/orders/access";
import { COLLECTIONS, PHOTO_PRIVATE_DOC, PHOTO_PRIVATE_SUBCOLLECTION } from "../src/types";

const flag = (name: string): string | undefined => {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] : undefined;
};
const projectId = flag("--project");
const bucketName = flag("--bucket");
const apply = process.argv.includes("--apply");

async function moveBuyer(ref: DocumentReference): Promise<void> {
  await getFirestore().runTransaction(async (tx) => {
    const [order, buyer] = await readOrder(ref, tx);
    const details = buyerOf(order, buyer);
    if (!order || !details) return;
    if (!buyer) tx.create(orderBuyerRef(ref), details);
    tx.update(ref, { buyerEmail: FieldValue.delete(), accessTokenHashes: FieldValue.delete() });
  });
}

async function cleanOriginal(paths: DocumentReference, path: string, state: unknown): Promise<string> {
  const file = getStorage().bucket().file(path);
  if (!(await file.exists())[0]) return "file is gone, left alone";
  const [meta] = await file.getMetadata();
  const [original] = await file.download();
  const clean = await cleanImage(original);
  if (!clean) return "not an image, left alone";
  let generation = String(meta.generation);
  if (!clean.bytes.equals(original)) {
    // Saving fires onPhotoUploaded, which leaves a photo alone while its state is running.
    await paths.update({ pipelineState: "running", pipelineStartedAtMs: Date.now() });
    const { originalName } = (meta.metadata ?? {}) as Record<string, string | undefined>;
    generation = await saveOverUpload(file, generation, clean, originalName ? { originalName } : {});
  }
  await paths.update({ pipelineState: state ?? "done", cleanGeneration: generation, contentType: clean.contentType, sizeBytes: clean.bytes.length });
  return "clean";
}

async function main(): Promise<void> {
  if (!projectId || !bucketName) throw new Error("--project and --bucket are required");
  initializeApp({ projectId, storageBucket: bucketName });
  const db = getFirestore();

  for (const order of (await db.collection(COLLECTIONS.orders).get()).docs) {
    if (!["buyerEmail", "accessTokenHashes"].some((key) => key in order.data())) continue;
    console.log(`${apply ? "moving" : "would move"} buyer details of order ${order.id}`);
    if (apply) await moveBuyer(order.ref);
  }

  for (const photo of (await db.collection(COLLECTIONS.photos).select().get()).docs) {
    const paths = photo.ref.collection(PHOTO_PRIVATE_SUBCOLLECTION).doc(PHOTO_PRIVATE_DOC);
    const { originalPath, cleanGeneration, pipelineState } = (await paths.get()).data() ?? {};
    if (!originalPath || cleanGeneration) continue;
    console.log(`photo ${photo.id}: ${apply ? await cleanOriginal(paths, originalPath as string, pipelineState) : "would clean"}`);
  }
}

main().catch((err: unknown) => {
  console.error("migrate-private failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
