// Photographer application queue on photos/admin.html. Reads photographerApplications (rules: admins only) and
// decides through reviewApplication. ID photos load only when the admin asks for them.
import { SDK, auth, db, functions, storage } from "./firebase.js";
import { ID_TYPES } from "../photographers/form.js";

const [
  { onIdTokenChanged, getIdTokenResult }, { collection, getDocs, limit, orderBy, query, where },
  { ref, getDownloadURL }, { httpsCallable },
] = await Promise.all(["auth", "firestore", "storage", "functions"].map((name) => import(`${SDK}/firebase-${name}.js`)));

const PAGE = 25;
const review = httpsCallable(functions, "reviewApplication");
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

async function figure(path, label) {
  try {
    const url = await getDownloadURL(ref(storage, path));
    return h("figure", {}, h("a", { href: url, target: "_blank", rel: "noopener" }, h("img", { src: url, alt: label })), h("figcaption", { textContent: label }));
  } catch {
    return h("p", { textContent: `${label}: could not load.` });
  }
}

function card(uid, app) {
  const links = h("span", {}, ...app.links.flatMap((href) => [h("a", { href, textContent: href, target: "_blank", rel: "noopener noreferrer" }), h("br")]));
  const files = h("div", { className: "ad-files" });
  const showFiles = h("button", { type: "button", className: "ph-btn small", textContent: "Show ID and samples" });
  const note = h("textarea", { className: "ph-input", id: `note-${uid}`, maxLength: 300 });
  const status = h("p", { className: "ord-msg" });
  status.setAttribute("role", "status");
  const buttons = [["approve", "Approve"], ["request_changes", "Ask for changes"], ["reject", "Decline"]].map(([action, label]) =>
    h("button", { type: "button", className: `ph-btn small${action === "approve" ? " primary" : ""}`, textContent: label, onclick: () => decide(action) }));

  showFiles.addEventListener("click", async () => {
    showFiles.disabled = true;
    files.replaceChildren(...await Promise.all([
      figure(`verification/${uid}/id`, "ID"), figure(`verification/${uid}/selfie`, "Selfie"),
      ...app.sampleSlots.map((slot) => figure(`portfolio/${uid}/${slot}`, `Sample ${slot}`)),
    ]));
    showFiles.disabled = false;
  });

  async function decide(action) {
    const text = note.value.trim();
    if (action !== "approve" && !text) { status.textContent = "Write a note to the applicant first."; note.focus(); return; }
    if (action === "reject" && !window.confirm(`Decline ${app.fullName}? They cannot apply again with this account.`)) return;
    buttons.forEach((b) => { b.disabled = true; });
    status.textContent = "Saving";
    try {
      const { data } = await review({ uid, action, note: text });
      if (data.filesDeleted) li.remove();
      else {
        files.replaceChildren();
        showFiles.remove();
        status.textContent = `Decision saved, but the ID photos were not deleted. Delete verification/${uid}/ in Firebase Storage by hand.`;
      }
      if (!list.children.length) setEmpty("No applications waiting.");
    } catch (err) {
      status.textContent = err?.message || "Something went wrong.";
      buttons.forEach((b) => { b.disabled = false; });
    }
  }

  const li = h("li", { className: "ad-panel" },
    h("h3", { textContent: app.fullName }),
    h("dl", { className: "ord-dl" },
      fact("Credit name", app.displayName), fact("Email", app.email), fact("ID", ID_TYPES[app.idType] || app.idType),
      fact("GCash name", app.gcashName), fact("GCash number", app.gcashNumber),
      fact("Sent", app.submittedAt.toDate().toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short" })),
      fact("Portfolio", app.links.length ? links : "Samples only")),
    h("div", {}, showFiles), files,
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
