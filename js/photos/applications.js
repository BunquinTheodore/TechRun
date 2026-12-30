// Photographer application queue on photos/admin.html. Reads photographerApplications (rules: admins only) and
// decides by writing the status, which firestore.rules allows for admins only. No emails are sent.
import { SDK, auth, db } from "./firebase.js";

const [
  { onIdTokenChanged, getIdTokenResult }, { collection, doc, getDocs, limit, orderBy, query, runTransaction, serverTimestamp, where },
] = await Promise.all(["auth", "firestore"].map((name) => import(`${SDK}/firebase-${name}.js`)));

const PAGE = 25;
const list = document.getElementById("apps");
const empty = document.getElementById("apps-empty");
const refresh = document.getElementById("apps-refresh");

/** Element with properties and children. Text only ever goes in as text, never as HTML. */
function h(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function setEmpty(text) {
  empty.textContent = text;
  empty.classList.toggle("ph-hidden", !text);
}

function fact(label, value) {
  return h("div", {}, h("dt", { textContent: label }), h("dd", {}, value));
}

function card(uid, app) {
  const links = h("span", {}, ...app.links.flatMap((href) => [h("a", { href, textContent: href, target: "_blank", rel: "noopener noreferrer" }), h("br")]));
  const note = h("textarea", { className: "ph-input", id: `note-${uid}`, maxLength: 300 });
  const status = h("p", { className: "ord-msg" });
  status.setAttribute("role", "status");
  const buttons = [["approved", "Approve"], ["changes_requested", "Ask for changes"], ["rejected", "Decline"]].map(([action, label]) =>
    h("button", { type: "button", className: `ph-btn small${action === "approved" ? " primary" : ""}`, textContent: label, onclick: () => decide(action) }));

  async function decide(action) {
    const text = note.value.trim();
    if (action !== "approved" && !text) { status.textContent = "Write a note to the applicant first."; note.focus(); return; }
    if (action === "rejected" && !window.confirm(`Decline ${app.fullName}? They cannot apply again with this account.`)) return;
    buttons.forEach((b) => { b.disabled = true; });
    status.textContent = "Saving";
    try {
      // Refuses to decide on a card that is out of date, so nothing is approved unseen.
      await runTransaction(db, async (tx) => {
        const ref = doc(db, "photographerApplications", uid);
        const now = (await tx.get(ref)).data();
        if (now?.status !== "submitted" || !now.submittedAt.isEqual(app.submittedAt)) throw new Error("This application changed since you loaded it. Press Refresh.");
        tx.update(ref, { status: action, reviewNote: action === "approved" ? null : text, reviewedAt: serverTimestamp() });
      });
      li.remove();
      if (!list.children.length) setEmpty("No applications waiting.");
    } catch (err) {
      status.textContent = err?.message || "Something went wrong.";
      buttons.forEach((b) => { b.disabled = false; });
    }
  }

  const li = h("li", { className: "ad-panel" },
    h("h3", { textContent: app.fullName }),
    h("dl", { className: "ord-dl" },
      fact("Credit name", app.displayName), fact("Email", app.email),
      fact("GCash name", app.gcashName), fact("GCash number", app.gcashNumber),
      fact("Sent", app.submittedAt.toDate().toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short" })),
      fact("Portfolio", links)),
    h("div", {}, h("label", { className: "ph-label", htmlFor: note.id, textContent: "Note to the applicant (needed unless approving)" }), note),
    h("div", { className: "ph-row" }, ...buttons), status);
  return li;
}

async function load() {
  refresh.disabled = true;
  try {
    const snap = await getDocs(query(collection(db, "photographerApplications"), where("status", "==", "submitted"), orderBy("submittedAt"), limit(PAGE)));
    list.replaceChildren(...snap.docs.map((d) => card(d.id, d.data())));
    setEmpty(snap.empty ? "No applications waiting." : snap.size === PAGE ? `Showing the oldest ${PAGE}. Refresh for more after deciding these.` : "");
  } catch (err) {
    list.replaceChildren();
    setEmpty(`Could not load applications: ${err?.message || "unknown error"}`);
  } finally {
    refresh.disabled = false;
  }
}

refresh.addEventListener("click", load);
// Loads once per admin sign in; hourly token refreshes must not wipe a half written note.
let loadedFor = null;
onIdTokenChanged(auth, async (user) => {
  const isAdmin = Boolean(user) && (await getIdTokenResult(user)).claims.admin === true;
  if (!isAdmin) { loadedFor = null; list.replaceChildren(); return; }
  if (loadedFor === user.uid) return;
  loadedFor = user.uid;
  load();
});
