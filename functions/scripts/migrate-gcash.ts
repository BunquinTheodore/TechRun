// One time migration: moves GCash details from photographers/{uid} to photographers/{uid}/private/gcash, and QR
// images from qr/{uid}.{ext} to qr/{uid}/{uuid}.{ext}. Safe to run again.
//
// Run from functions/ with Application Default Credentials, right after deploying the functions. Dry run first:
//   npx tsx scripts/migrate-gcash.ts --project <project-id> --bucket <default bucket>
//   npx tsx scripts/migrate-gcash.ts --project <project-id> --bucket <default bucket> --apply
import { randomUUID } from "node:crypto";
import { initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";

const flag = (name: string): string | undefined => {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] : undefined;
};
const projectId = flag("--project");
const bucketName = flag("--bucket");
const apply = process.argv.includes("--apply");

async function main(): Promise<void> {
  if (!projectId || !bucketName) throw new Error("--project and --bucket are required");
  initializeApp({ projectId, storageBucket: bucketName });
  const db = getFirestore();
  const bucket = getStorage().bucket();

  for (const doc of (await db.collection("photographers").get()).docs) {
    const data = doc.data();
    if (!["gcashName", "gcashNumber", "qrPath"].some((key) => key in data)) continue;
    console.log(`${apply ? "moving" : "would move"} ${doc.id}`);
    if (!apply) continue;

    const target = doc.ref.collection("private").doc("gcash");
    // Details saved after the new functions went live win over the old fields.
    if (!(await target.get()).exists) {
      let qrPath: string | null = null;
      const old = typeof data.qrPath === "string" ? data.qrPath : "";
      const ext = /\.(png|jpg|webp)$/.exec(old)?.[1];
      if (ext && (await bucket.file(old).exists())[0]) {
        qrPath = `qr/${doc.id}/${randomUUID()}.${ext}`;
        await bucket.file(old).copy(bucket.file(qrPath));
      }
      await target.set({ gcashName: data.gcashName ?? null, gcashNumber: data.gcashNumber ?? null, qrPath });
    }
    await Promise.all(["png", "jpg", "webp"].map((ext) => bucket.file(`qr/${doc.id}.${ext}`).delete({ ignoreNotFound: true })));
    await doc.ref.update({ gcashName: FieldValue.delete(), gcashNumber: FieldValue.delete(), qrPath: FieldValue.delete() });
  }
}

main().catch((err: unknown) => {
  console.error("migrate-gcash failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
