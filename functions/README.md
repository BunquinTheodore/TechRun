# TechRun race photos: backend

Cloud Functions (Node 22, TypeScript) behind `photos/*.html`: the upload pipeline (Cloud Vision bib reading),
per photographer GCash orders, and the admin setup callables. Settings live in `src/config.ts`.

## Setup for a real project

1. Create the Firebase project (or change `.firebaserc`) and switch it to the Blaze plan. Set a budget alert.
2. Use `asia-southeast1` for Firestore and the default Storage bucket. It must match `REGION` in `src/config.ts`
   and `js/photos/firebase.js`.
3. Turn on Authentication (Google and Email link), Firestore, Storage, and the Cloud Vision API
   (`gcloud services enable vision.googleapis.com iamcredentials.googleapis.com`).
4. **Download links.** `getDownloads` signs URLs to the originals, which needs the functions runtime service account
   to hold Service Account Token Creator on itself. Without it every approved buyer gets an error. Grant it once
   (the account is shown on the function's details page, usually the Compute Engine default service account):

   ```sh
   SA="PROJECT_NUMBER-compute@developer.gserviceaccount.com"
   gcloud iam service-accounts add-iam-policy-binding "$SA" \
     --member="serviceAccount:$SA" --role="roles/iam.serviceAccountTokenCreator" --project techrun-2027
   ```

5. The web app config for `techrun-2027` is already in `FIREBASE_CONFIG` in `js/photos/firebase.js`. Restrict that
   API key in the Cloud console (HTTP referrers for the hosting domains, Firebase APIs only) before launch.
6. Install the Trigger Email extension (`firebase ext:install firebase/firestore-send-email`), collection `mail`,
   SMTP credentials kept in Secret Manager.
7. Create `functions/.env` with `SITE_URL=https://<hosting domain>` so links in emails are correct.
8. Make the first admin: sign in once on `photos/admin.html`, then
   `npx tsx scripts/grant-admin.ts <email> --project techrun-2027`.
9. Before launch, add the reCAPTCHA Enterprise key to `js/photos/firebase.js` and set `ENFORCE_APP_CHECK = true`
   in `src/config.ts` together.
10. Deploy: `npm ci && npm run typecheck && npm test`, then from the repo root and in this order
    `firebase deploy --only functions`, `firebase deploy --only hosting`,
    `firebase deploy --only firestore:rules,firestore:indexes,storage`. Wait for the indexes and the TTL policies on
    `orders.expireAt`, `mail.expireAt` and `rateLimits.expireAt` before announcing.

## Photographer onboarding subdomain

While the project is on the free plan, the page writes applications straight to Firestore (checked by
`firestore.rules`): no ID or photo uploads and no emails, and approval only changes the status the applicant sees.
Publish rule changes by hand with `firebase deploy --only firestore`; merging does not. The rest of this section
describes the paid setup.

`photographers/index.html` takes applications: name, government ID and selfie, portfolio, GCash details. Admins decide
in the queue on `photos/admin.html`. Approval creates the photographer, and the page links to `photos/upload.html`.
The page also works at `/photographers/` on the main site, so it can be tested before the subdomain exists.

1. Vercel > Project > Settings > Domains: add `photographers.<domain>` and create the DNS record it shows. With no
   domain yet, add `techrun-photographers.vercel.app` instead (free, no DNS). Merging does not create either one.
   `vercel.json` sends the root of both to the onboarding page; any other name needs adding there.
2. Firebase console > Authentication > Settings > Authorized domains: add the subdomain, or sign in fails.
   If the web API key has HTTP referrer limits, add it there too.
3. `functions/.env`: `PHOTOGRAPHERS_URL=https://photographers.<domain>` for the links in decision emails.
4. Deploy the Firestore rules and indexes, the Storage rules and the functions (setup step 10).
5. Files from people who upload an ID but never finish applying are not deleted by a decision. Add a lifecycle rule
   to the default Storage bucket: delete objects with prefix `verification/` older than 30 days. An application
   left waiting longer than that loses its ID photos, so review before then or ask for new ones.

`verification/{uid}/` (ID and selfie) is readable by admins only and deleted when an application is approved or
declined. If that delete fails, the admin page says so and the function logs `application files not deleted`.

## Upgrading a project that already has photographers

After deploying the functions, move saved GCash details and QR images to their private locations
(`npx tsx scripts/migrate-gcash.ts --project <project-id> --bucket <default bucket>`, then again with `--apply`),
then deploy the rules and hosting. Photographers cannot take orders between the functions deploy and the migration.

Then run `scripts/migrate-private.ts` the same way, which brings older orders and photos to the current format. Invite
every active photographer once more on `photos/admin.html` (same email, name and credit line) and run `grant-admin.ts`
once more for every admin: they keep the role and sign in again, with an email link or Google.

## Local emulators with sample data

From the repo root, `npm install` once, then `npm run dev` (http://localhost:5000). The emulators need Java 25 or
newer; without it `npm run dev` serves the pages only.

```sh
npm run dev                                              # from the repo root
# in another terminal, from functions/:
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 \
FIREBASE_STORAGE_EMULATOR_HOST=127.0.0.1:9199 node scripts/seed-emulator.mjs
```

The seed adds an admin and two photographers (`admin@techrun.test`, `lens@techrun.test`, `shutter@techrun.test`;
sign in with an email link, the link appears at http://127.0.0.1:4000/auth), bibs, 12 sample photos and two orders,
and prints the order page links. Emulator data is not kept between restarts, so run the seed again after each start.
Vision and URL signing need real credentials, so on the emulator every scan lands in review and downloads fail.
