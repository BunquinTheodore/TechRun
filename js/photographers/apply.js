// Photographer onboarding (photographers/index.html, served at the root of the photographers. subdomain).
// Sign in, apply (files go straight to Storage, then submitApplication), then follow the review live. After
// approval the page hands over to the dashboard on photos/upload.html, which has the race photo uploads.
import { SDK, auth, db, functions, storage } from "../photos/firebase.js";
import { ID_TYPES, sessionEnded, validate } from "./form.js";

const [
  { onAuthStateChanged, signInWithPopup, signInWithRedirect, GoogleAuthProvider, sendSignInLinkToEmail, isSignInWithEmailLink, signInWithEmailLink, signOut },
  { doc, onSnapshot }, { ref, uploadBytesResumable }, { httpsCallable },
] = await Promise.all(["auth", "firestore", "storage", "functions"].map((name) => import(`${SDK}/firebase-${name}.js`)));

const EMAIL_KEY = "techrun.photos.signinEmail"; // shared with photos/upload.html
const VIEWS = ["signin", "form", "submitted", "approved", "rejected", "off"];
const TEXT_FIELDS = ["fullName", "displayName", "idType", "gcashName", "gcashNumber"];
const LINK_FIELDS = ["links", "link2", "link3"];
const FILE_FIELDS = ["id", "selfie", "samples"];

const $ = (id) => document.getElementById(id);
const show = (node, on) => node.classList.toggle("ph-hidden", !on);
const submitApplication = httpsCallable(functions, "submitApplication");

let view = null;
let sending = false;
/** Files the server holds from an earlier send. */
let kept = { id: false, selfie: false, samples: 0 };
let keptSlots = [];
/** Firestore listeners of the signed in account. */
let stops = [];

function note(text, kind = "") {
  $("msg").className = `ph-note ${kind}`;
  $("msg").textContent = text;
  show($("msg"), Boolean(text));
}

function setView(name) {
  show($("loading"), false);
  if (view === name) return;
  const moved = view !== null && view !== "signin";
  view = name;
  show($("pitch"), name === "signin" || name === "form");
  for (const v of VIEWS) show($(`view-${v}`), v === name);
  if (moved && $(`view-${name}`).tabIndex === -1) $(`view-${name}`).focus();
}

function friendlyError(err) {
  const code = String(err?.code || "");
  if (code === "storage/unauthorized") return "A photo was refused. Use JPG, PNG or WEBP images of 10 MB or less.";
  if (code === "storage/retry-limit-exceeded" || code === "functions/unavailable") return "Connection lost. Try again.";
  if (code === "functions/internal" || code === "functions/not-found") return "Applications are not available right now. Try again later.";
  if (code === "auth/popup-closed-by-user") return "Sign in window closed.";
  if (code === "auth/unauthorized-domain") return "Sign in is not set up for this address yet. Tell the TechRun team.";
  return err?.message || "Something went wrong.";
}

// ---------- sign in ----------

$("google").addEventListener("click", async () => {
  const provider = new GoogleAuthProvider();
  try {
    await signInWithPopup(auth, provider);
  } catch (err) {
    if (err?.code === "auth/popup-blocked") return signInWithRedirect(auth, provider);
    note(friendlyError(err), "warn");
  }
});

$("email-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const email = $("email").value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { note("Enter a valid email address.", "warn"); return; }
  $("email-btn").disabled = true;
  try {
    await sendSignInLinkToEmail(auth, email, { url: location.origin + location.pathname, handleCodeInApp: true });
    try { localStorage.setItem(EMAIL_KEY, email); } catch { /* private mode */ }
    note(`Sign in link sent to ${email}. Open it on this device.`, "ok");
  } catch (err) {
    note(friendlyError(err), "warn");
  } finally {
    $("email-btn").disabled = false;
  }
});

async function completeEmailLink() {
  if (!isSignInWithEmailLink(auth, location.href)) return;
  let email = null;
  try { email = localStorage.getItem(EMAIL_KEY); } catch { /* private mode */ }
  email = email || window.prompt("Confirm the email address the sign in link was sent to");
  try {
    if (email) await signInWithEmailLink(auth, email.trim(), location.href);
    else note("Sign in link opened without an email address. Request a new link.", "warn");
  } catch (err) {
    note(friendlyError(err), "warn");
  } finally {
    try { localStorage.removeItem(EMAIL_KEY); } catch { /* private mode */ }
    history.replaceState(null, "", location.pathname);
  }
}

$("signout").addEventListener("click", () => {
  if (sending && !window.confirm("Your application is still sending. Sign out anyway?")) return;
  signOut(auth);
});

// ---------- account state ----------

function follow(user) {
  stops.forEach((stop) => stop());
  stops = [];
  $("form").reset();
  FILE_FIELDS.forEach(renderPreview);
  showErrors({});
  show($("who"), Boolean(user));
  show($("signout"), Boolean(user));
  if (!user) { setView("signin"); return; }
  note("");
  $("who").textContent = user.email || "Signed in";
  $("sent-email").textContent = user.email || "you";

  // undefined = not loaded yet, null = no document
  let application;
  let photographer;
  const update = () => { if (application !== undefined && photographer !== undefined) applyState(user, application, photographer); };
  const failed = (err) => { show($("loading"), false); note(`Could not load your application: ${friendlyError(err)}`, "warn"); };
  stops = [
    onSnapshot(doc(db, "photographerApplications", user.uid), (snap) => { application = snap.data() ?? null; update(); }, failed),
    onSnapshot(doc(db, "photographers", user.uid), (snap) => { photographer = snap.data() ?? null; update(); }, failed),
  ];
}

async function applyState(user, application, photographer) {
  if (photographer) {
    // Fetch a token with the new photographer claim, so the dashboard opens without signing in again.
    if (photographer.active && view !== "approved") {
      try {
        await user.getIdToken(true);
      } catch (err) {
        // Approval ends earlier sessions (keepOnlyOwnerSignIn), so this one has to sign in again.
        if (sessionEnded(err)) {
          await signOut(auth);
          note("Your application is approved. Sign in again to open your dashboard.", "ok");
          return;
        }
      }
    }
    if (auth.currentUser?.uid === user.uid) setView(photographer.active ? "approved" : "off");
    return;
  }
  const status = application?.status;
  if (status === "rejected") $("rejected-note").textContent = application.reviewNote || "";
  if (status === "submitted" || status === "rejected") { setView(status); return; }
  if (status === "approved") return; // the profile snapshot follows
  if (view === "form") return; // keep what is being typed
  show($("changes"), status === "changes_requested");
  kept = { id: false, selfie: false, samples: 0 };
  keptSlots = [];
  if (status === "changes_requested") {
    $("changes-note").textContent = application.reviewNote || "";
    for (const name of TEXT_FIELDS) $(name).value = application[name] || "";
    LINK_FIELDS.forEach((name, i) => { $(name).value = application.links[i] || ""; });
    keptSlots = application.sampleSlots;
    kept = { id: true, selfie: true, samples: keptSlots.length };
  } else if (user.displayName) {
    $("fullName").value = user.displayName;
  }
  setView("form");
}

// ---------- form ----------

for (const [value, label] of Object.entries(ID_TYPES)) $("idType").add(new Option(label, value));

function renderPreview(name) {
  const box = $(`${name}-preview`);
  box.querySelectorAll("img").forEach((img) => URL.revokeObjectURL(img.src));
  box.replaceChildren(...[...$(name).files].filter((f) => f.type.startsWith("image/")).slice(0, 6).map((file) => {
    const img = new Image();
    img.src = URL.createObjectURL(file);
    img.alt = file.name;
    return img;
  }));
}
FILE_FIELDS.forEach((name) => $(name).addEventListener("change", () => renderPreview(name)));

function showErrors(errors) {
  for (const name of [...TEXT_FIELDS, ...FILE_FIELDS, "links", "consent"]) {
    $(`${name}-error`).textContent = errors[name] || "";
    $(name).setAttribute("aria-invalid", String(Boolean(errors[name])));
  }
  const first = Object.keys(errors)[0];
  if (first) $(first).focus();
}

/** Uploads every file and reports the overall percentage. */
async function uploadAll(uploads, onPercent) {
  const total = uploads.reduce((sum, u) => sum + u.file.size, 0);
  const sent = uploads.map(() => 0);
  await Promise.all(uploads.map(({ path, file }, i) => {
    const task = uploadBytesResumable(ref(storage, path), file, { contentType: file.type });
    task.on("state_changed", (snap) => {
      sent[i] = snap.bytesTransferred;
      onPercent(Math.round((sent.reduce((a, b) => a + b, 0) / total) * 100));
    });
    return task;
  }));
}

$("form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const user = auth.currentUser;
  if (!user || sending) return;
  const values = Object.fromEntries(TEXT_FIELDS.map((name) => [name, $(name).value.trim()]));
  values.links = LINK_FIELDS.map((name) => $(name).value.trim()).filter(Boolean);
  values.consent = $("consent").checked;
  const files = { id: $("id").files[0] || null, selfie: $("selfie").files[0] || null, samples: [...$("samples").files] };
  const errors = validate(values, files, kept);
  $("form-error").textContent = "";
  showErrors(errors);
  if (Object.keys(errors).length) return;

  const uploads = files.samples.map((file, i) => ({ path: `portfolio/${user.uid}/${i + 1}`, file }));
  for (const slot of ["id", "selfie"]) if (files[slot]) uploads.push({ path: `verification/${user.uid}/${slot}`, file: files[slot] });
  const sampleSlots = files.samples.length ? files.samples.map((_, i) => String(i + 1)) : keptSlots;

  sending = true;
  $("submit").disabled = true;
  $("submit").textContent = "Sending";
  show($("progress"), uploads.length > 0);
  try {
    await uploadAll(uploads, (pct) => { $("pct").textContent = `${pct}%`; $("progress").style.setProperty("--p", `${pct}%`); });
    await submitApplication({ ...values, sampleSlots });
    // The application listener moves the page to "Application sent".
  } catch (err) {
    $("form-error").textContent = friendlyError(err);
  } finally {
    sending = false;
    $("submit").disabled = false;
    $("submit").textContent = "Send application";
    show($("progress"), false);
  }
});

window.addEventListener("beforeunload", (event) => { if (sending) event.preventDefault(); });

// ---------- start ----------

await completeEmailLink();
onAuthStateChanged(auth, follow);
