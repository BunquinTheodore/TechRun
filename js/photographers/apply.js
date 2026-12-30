// Photographer onboarding (photographers/index.html, served at the root of the photographers. subdomain).
// Sign in, send the application straight to Firestore (firestore.rules checks it), then follow the review live.
// The free plan has no functions or file storage, so there are no uploads and no emails.
import { SDK, auth, db } from "../photos/firebase.js";
import { fullLink, localMobile, validate } from "./form.js";

const [
  { onAuthStateChanged, signInWithPopup, signInWithRedirect, GoogleAuthProvider, sendSignInLinkToEmail, isSignInWithEmailLink, signInWithEmailLink, signOut },
  { doc, onSnapshot, setDoc, serverTimestamp },
] = await Promise.all(["auth", "firestore"].map((name) => import(`${SDK}/firebase-${name}.js`)));

const EMAIL_KEY = "techrun.photos.signinEmail"; // shared with photos/upload.html
const VIEWS = ["signin", "form", "submitted", "approved", "rejected"];
const TEXT_FIELDS = ["fullName", "displayName", "gcashName", "gcashNumber"];
const LINK_FIELDS = ["links", "link2", "link3"];

const $ = (id) => document.getElementById(id);
const show = (node, on) => node.classList.toggle("ph-hidden", !on);

let view = null;
let sending = false;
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
  if (code === "unavailable") return "Connection lost. Try again.";
  if (code === "permission-denied") return "The application was not accepted. Check your details and try again.";
  if (code === "resource-exhausted") return "Applications are not available right now. Try again later.";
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
  showErrors({});
  show($("who"), Boolean(user));
  show($("signout"), Boolean(user));
  if (!user) { setView("signin"); return; }
  note("");
  $("who").textContent = user.email || "Signed in";
  $("sent-email").textContent = user.email || "you";

  stops = [onSnapshot(doc(db, "photographerApplications", user.uid), { includeMetadataChanges: true },
    // A write still waiting for the server is not sent yet, so the page waits for the confirmed one.
    (snap) => { if (!snap.metadata.hasPendingWrites) applyState(user, snap.data() ?? null); },
    (err) => { show($("loading"), false); note(`Could not load your application: ${friendlyError(err)}`, "warn"); })];
}

function applyState(user, application) {
  const status = application?.status;
  if (status === "rejected") $("rejected-note").textContent = application.reviewNote || "";
  if (status === "submitted" || status === "approved" || status === "rejected") { setView(status); return; }
  if (view === "form") return; // keep what is being typed
  show($("changes"), status === "changes_requested");
  if (status === "changes_requested") {
    $("changes-note").textContent = application.reviewNote || "";
    for (const name of TEXT_FIELDS) $(name).value = application[name] || "";
    LINK_FIELDS.forEach((name, i) => { $(name).value = application.links[i] || ""; });
  } else if (user.displayName) {
    $("fullName").value = user.displayName.slice(0, 80);
  }
  setView("form");
}

// ---------- form ----------

function showErrors(errors) {
  for (const name of [...TEXT_FIELDS, "links", "consent"]) {
    $(`${name}-error`).textContent = errors[name] || "";
    $(name).setAttribute("aria-invalid", String(Boolean(errors[name])));
  }
  const first = Object.keys(errors)[0];
  if (first) $(first).focus();
}

$("form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const user = auth.currentUser;
  if (!user || sending) return;
  const values = Object.fromEntries(TEXT_FIELDS.map((name) => [name, $(name).value.trim()]));
  values.links = LINK_FIELDS.map((name) => $(name).value.trim()).filter(Boolean);
  values.consent = $("consent").checked;
  const errors = validate(values);
  $("form-error").textContent = "";
  showErrors(errors);
  if (Object.keys(errors).length) return;

  sending = true;
  $("submit").disabled = true;
  $("submit").textContent = "Sending";
  // Firestore keeps retrying instead of failing when offline or over quota, so say so while it waits.
  const slow = setTimeout(() => { $("form-error").textContent = "Not sent yet. Check your connection and keep this page open."; }, 15000);
  try {
    await setDoc(doc(db, "photographerApplications", user.uid), {
      fullName: values.fullName,
      displayName: values.displayName,
      links: values.links.map(fullLink),
      gcashName: values.gcashName,
      gcashNumber: localMobile(values.gcashNumber),
      email: user.email,
      status: "submitted",
      reviewNote: null,
      submittedAt: serverTimestamp(),
    });
    // The application listener moves the page to "Application sent".
    $("form-error").textContent = "";
  } catch (err) {
    $("form-error").textContent = friendlyError(err);
  } finally {
    clearTimeout(slow);
    sending = false;
    $("submit").disabled = false;
    $("submit").textContent = "Send application";
  }
});

window.addEventListener("beforeunload", (event) => { if (sending) event.preventDefault(); });

// ---------- start ----------

await completeEmailLink();
onAuthStateChanged(auth, follow);
