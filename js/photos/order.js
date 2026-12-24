// Buyer order page (photos/order.html#id=..&t=..). One order is one photographer: the buyer pays them by GCash,
// uploads the receipt with the 13 digit reference number, the photographer approves it, and downloads unlock.
// Every call carries the order id and access token from the link; nothing here needs a sign in.
import { httpsCallable } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-functions.js";
import { ref, getDownloadURL, uploadBytesResumable } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-storage.js";
import { roadRunner } from "../runner.js";
import { functions, storage, IS_CONFIGURED, USING_EMULATORS } from "./firebase.js";
import {
  CONTACT_EMAIL, STATUS_LABELS, TICK, el, fadeIn, icon, setNote, setWorking, plural, formatPeso, isOrderAccess, readSavedOrders, saveOrderLink,
} from "./checkout.js";

const POLL_MS = 20000;
const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;
/** Must match the receipt-{n} names storage.rules accepts. */
const RECEIPT_SLOTS = 5;
const RECEIPT_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const GCASH_REF_PATTERN = /^\d{13}$/;
const TIME_ZONE = "Asia/Manila";
/** Where the runner stands on the line: at the step the buyer is on. A refused receipt sends him back to step 2. */
const STOPS = { awaiting_payment: 0, submitted: 0.5, rejected: 0.5, approved: 1 };
const RUN_MS = 700;            // from one step to the next
const UPLOAD_MS = 200;         // from one progress report to the next
const SAY_MS = 2000;           // how long a button says "Copied" or "No change yet"

const $ = (id) => document.getElementById(id);
const ui = {
  main: $("main"), code: $("order-code"), lead: $("order-lead"), status: $("status"), actions: $("actions"), refresh: $("refresh"),
  road: $("road"), steps: $("steps"), help: $("help-link"), live: $("live"),
  pay: $("pay-section"), qrBox: $("qr-box"), qrImg: $("qr-img"), qrCaption: $("qr-caption"),
  payAmount: $("pay-amount"), payName: $("pay-name"), payNumber: $("pay-number"), payCode: $("pay-code"),
  howtoAmount: $("howto-amount"), howtoCode: $("howto-code"),
  receipt: $("receipt-section"), form: $("receipt-form"), file: $("receipt-file"), gcashRef: $("gcash-ref"),
  preview: $("receipt-preview"), fileError: $("receipt-error"), refError: $("ref-error"),
  progress: $("upload-progress"), pct: $("upload-pct"), submit: $("receipt-submit"), sendError: $("send-error"),
  filesSection: $("files-section"), files: $("files"), expires: $("expires"), fresh: $("fresh-links"),
  photosSection: $("photos-section"), photos: $("photos"),
};

const getOrderCall = httpsCallable(functions, "getOrder");
const submitReceiptCall = httpsCallable(functions, "submitReceipt");
const getDownloadsCall = httpsCallable(functions, "getDownloads");

const state = { access: null, order: null, answer: "", loading: false, sending: false, pollTimer: 0, previewUrl: "", uploaded: null, downloadsFor: "", at: 0, runs: 0 };
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const manOn = (road) => roadRunner(road, road.querySelector(".ph-runner"), road.querySelector("i"));
const runner = manOn(ui.road), courier = manOn(ui.progress.querySelector(".ph-road")); // the order, and the receipt on its way up

/* ---------- helpers ---------- */

const timeFormat = new Intl.DateTimeFormat("en-PH", { timeZone: TIME_ZONE, hour: "numeric", minute: "2-digit" });
const dateTimeFormat = new Intl.DateTimeFormat("en-PH", {
  timeZone: TIME_ZONE, month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
});
const formatTime = (iso, format = dateTimeFormat) => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? format.format(d) : "";
};

/** Only https links (or http on the local emulators) ever reach an href or src. */
const safeUrl = (url) => typeof url === "string" && (/^https:\/\//.test(url) || (USING_EMULATORS && /^http:\/\//.test(url)));

function contactLink(subject) {
  return el("a", { href: `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}` }, CONTACT_EMAIL);
}

function helpSubject() {
  return `TechRun 2027 photo order ${state.order?.code || ""}`.trim();
}

function showActions(label) {
  if (!label && ui.actions.contains(document.activeElement)) ui.status.focus({ preventScroll: true }); // the button goes away
  ui.actions.classList.toggle("ph-hidden", !label);
  if (label) setWorking(ui.refresh, false, label);
}

/** Public Storage file (thumbs/, qr/) through the SDK, falling back to the URL the server built. */
async function publicImage(img, path, fallbackUrl) {
  const failed = () => img.closest("figure, li")?.classList.add("broken");
  fadeIn(img, failed);
  try {
    if (!path) throw new Error("no path");
    img.src = await getDownloadURL(ref(storage, path));
  } catch {
    if (safeUrl(fallbackUrl)) img.src = fallbackUrl;
    else failed();
  }
}

const picture = (alt, photo) => {
  const img = el("img", { alt, loading: "lazy", decoding: "async" });
  const box = el("span", { class: "pic" }, img);
  return { box, load: () => { if (photo) publicImage(img, photo.thumbPath, photo.thumbUrl); } };
};

/* ---------- reading the link ---------- */

function readAccess() {
  const params = new URLSearchParams(location.search);
  const hash = new URLSearchParams(location.hash.replace(/^#/, ""));
  const orderId = params.get("id") || hash.get("id") || "";
  let token = params.get("t") || hash.get("t") || "";
  if (orderId && !token) token = readSavedOrders().find((o) => o.orderId === orderId)?.token || "";
  return isOrderAccess(orderId, token) ? { orderId, token } : null;
}

/* ---------- rendering ---------- */

/** The runner goes to where the order is now and stands still there. Returns how long he needs. */
function runTo(stop) {
  const run = state.runs += 1, ms = Math.abs(stop - state.at) * 2 * RUN_MS;
  // after a receipt the page scrolls back up to the line first
  const wait = ms && ui.road.getBoundingClientRect().bottom < 0 ? RUN_MS / 2 : 0;
  state.at = stop;
  const go = async () => {
    if (run !== state.runs) return;
    ui.road.classList.toggle("running", ms > 0);
    await runner.to(stop, ms);
    if (run === state.runs && !state.loading) ui.road.classList.remove("running");
  };
  if (wait) setTimeout(go, wait); else go();
  return calm() ? 0 : wait + ms;
}

let stepTimers = [];
function renderSteps(status) {
  const order = ["awaiting_payment", "submitted", "done"];
  const at = status === "approved" || status === "rejected" ? 2 : Math.max(0, order.indexOf(status));
  const from = state.at, stop = STOPS[status] ?? 0, ms = runTo(stop);
  stepTimers.forEach(clearTimeout);
  stepTimers = [...ui.steps.children].map((li) => {
    const i = order.indexOf(li.dataset.step);
    const done = i < at || status === "approved";
    const current = i === at && status !== "approved";
    const bad = li.dataset.step === "done" && status === "rejected";
    const mark = () => {
      li.classList.toggle("done", done && !bad);
      li.classList.toggle("current", current && !bad);
      li.classList.toggle("bad", bad);
      if (current || bad) li.setAttribute("aria-current", "step");
      else li.removeAttribute("aria-current");
      if (li.dataset.step === "done") li.querySelector(".name").textContent = status === "rejected" ? STATUS_LABELS.rejected : STATUS_LABELS.approved;
      li.querySelector(".state").textContent = bad ? ", not approved" : done ? ", done" : current ? ", current step" : ", not yet";
    };
    const passed = stop > from ? Math.min(1, Math.max(0, (i / 2 - from) / (stop - from))) : 0; // ticked off as he passes
    if (!ms || !passed) { mark(); return 0; }
    return setTimeout(mark, ms * passed);
  });
}

function renderPay(order) {
  const p = order.photographer || {};
  const amount = formatPeso(order.amount);
  ui.payAmount.textContent = amount;
  ui.payName.textContent = p.gcashName || "Not set yet";
  ui.payNumber.textContent = p.gcashNumber || "Not set yet";
  ui.payCode.textContent = order.code;
  ui.howtoAmount.textContent = amount;
  ui.howtoCode.textContent = order.code;
  ui.pay.querySelector('[data-copy="name"]').disabled = !p.gcashName;
  ui.pay.querySelector('[data-copy="number"]').disabled = !p.gcashNumber;

  const hasQr = Boolean(p.qrPath || p.qrUrl);
  ui.qrBox.classList.toggle("ph-hidden", !hasQr);
  if (hasQr && ui.qrImg.dataset.path !== (p.qrPath || p.qrUrl)) {
    ui.qrImg.dataset.path = p.qrPath || p.qrUrl;
    ui.qrImg.alt = `GCash QR code of ${p.gcashName || p.name || "the photographer"}`;
    ui.qrCaption.textContent = `Scan with GCash to pay ${p.name || p.gcashName || "the photographer"}`;
    publicImage(ui.qrImg, p.qrPath, p.qrUrl);
  }
}

function renderPhotos(order) {
  const photos = Array.isArray(order.photos) ? order.photos : [];
  ui.photosSection.classList.toggle("ph-hidden", !photos.length || order.status === "approved");
  if (ui.photos.dataset.order === order.orderId && ui.photos.children.length === photos.length) return;
  ui.photos.dataset.order = order.orderId;
  ui.photos.replaceChildren(...photos.map((photo, i) => {
    const pic = picture(`Watermarked preview of photo ${i + 1}`, photo);
    const card = el("li", { class: "ph-card" }, pic.box, el("div", { class: "meta" }, el("span", {}, `Photo ${i + 1}`)));
    pic.load();
    return card;
  }));
}

/** False once the organisers removed the photographer: the server stops sending their GCash details. */
const photographerActive = (order) => order.photographer?.active !== false;

function statusMessage(order) {
  const p = order.photographer || {};
  const who = p.name || "the photographer";
  const amount = formatPeso(order.amount);
  const open = order.status === "awaiting_payment" || order.status === "rejected";
  if (open && !photographerActive(order)) {
    return {
      kind: "warn",
      text: [el("strong", {}, "Do not send money for this order. "),
        `${who} is no longer selling photos at TechRun 2027. If you already paid by GCash, upload that receipt below so it can still be checked. Questions? Email `,
        contactLink(helpSubject()), "."],
    };
  }
  switch (order.status) {
    case "awaiting_payment":
      return {
        kind: "",
        text: [el("strong", {}, "Waiting for your payment. "),
          `Send ${amount} for ${plural(order.count, "photo")} to ${who} by GCash with ${order.code} in the message, then upload your receipt below. `,
          "Each photographer is paid separately, so other photographers in your cart have their own order page."],
      };
    case "submitted":
      return {
        kind: "",
        text: [el("strong", {}, "Receipt sent. "),
          `${who} is checking your GCash payment${order.gcashRef ? ` (reference ${order.gcashRef})` : ""}`,
          order.submittedAt ? `, sent ${formatTime(order.submittedAt)}. ` : ". ",
          "This page checks again every 20 seconds, and we email you as soon as it is approved."],
      };
    case "approved":
      return {
        kind: "ok",
        text: [el("strong", {}, "Payment confirmed. "),
          `${who} approved your payment${order.approvedAt ? ` on ${formatTime(order.approvedAt)}` : ""}. Your photos are below. Thank you for running with us.`],
      };
    case "rejected":
      return {
        kind: "warn",
        text: [el("strong", {}, "Your payment was not approved. "),
          order.rejectReason ? [`${who} said: `, el("q", {}, order.rejectReason), ". "] : `${who} could not match your payment. `,
          "Check the amount and reference number, then send a new receipt below. Questions? Email ",
          contactLink(helpSubject()), "."],
      };
    default:
      return { kind: "warn", text: "We could not read the status of this order. Please try again." };
  }
}

function renderHead({ code, count, amount, pricePerPhoto, who }) {
  ui.code.textContent = code;
  ui.lead.textContent = `${plural(count, "photo")} by ${who || "one photographer"}, ${formatPeso(pricePerPhoto)} each, ${formatPeso(amount)} in all.`;
}

/** An order made or opened on this device: its code, photographer, amount and last step are on screen before the answer. */
function renderKnown() {
  const saved = readSavedOrders().find((o) => o.orderId === state.access.orderId);
  if (!saved?.code || !saved.count || !saved.amount) return;
  renderHead({ ...saved, who: saved.photographerName, pricePerPhoto: saved.amount / saved.count });
  state.at = STOPS[saved.status] ?? 0;
  runner.to(state.at, 0);
}

function render(order) {
  state.order = order;
  document.title = `Order ${order.code} | TechRun 2027`;
  ui.help.href = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(helpSubject())}`;
  renderHead({ ...order, who: order.photographer?.name });

  const msg = statusMessage(order);
  // the same words again would be read out again by a screen reader
  if (el("p", {}, [msg.text].flat(2)).textContent !== ui.status.textContent) setNote(ui.status, msg.text, msg.kind);
  renderSteps(order.status);

  // Receipts stay open after a revoke (someone may have paid before it); the GCash details do not.
  const canSendReceipt = order.status === "awaiting_payment" || order.status === "rejected";
  const canPay = canSendReceipt && photographerActive(order);
  ui.pay.classList.toggle("ph-hidden", !canPay);
  ui.receipt.classList.toggle("ph-hidden", !canSendReceipt);
  if (canPay) renderPay(order);
  if (!state.sending) setWorking(ui.submit, false, sendLabel());
  renderPhotos(order);

  if (order.status === "approved") {
    if (state.downloadsFor !== order.orderId) loadDownloads();
  } else {
    ui.filesSection.classList.add("ph-hidden");
  }
  showActions(order.status === "submitted" ? "Check now" : "");
}

/* ---------- loading and polling ---------- */

function schedulePoll() {
  clearTimeout(state.pollTimer);
  if (state.order?.status !== "submitted" || document.hidden) return;
  state.pollTimer = setTimeout(() => load({ quiet: true }), POLL_MS);
}

function linkError(error) {
  const code = error?.code || "";
  if (code === "functions/permission-denied" || code === "functions/invalid-argument" || code === "functions/not-found") {
    return ["This order link is not valid. Unpaid orders are removed after 7 days. Open the link from your email, or email ",
      contactLink("TechRun 2027 photo order link"), " for help."];
  }
  return null;
}

/** Nothing to follow: no order, no line. */
function hideOrder() {
  for (const part of [ui.road, ui.steps, ui.pay, ui.receipt, ui.filesSection, ui.photosSection]) part.classList.add("ph-hidden");
}

/** quiet: the page asked by itself. Then nothing on screen moves unless the order has moved on. */
async function load({ quiet = false } = {}) {
  if (state.loading || !state.access) return;
  state.loading = true;
  clearTimeout(state.pollTimer);
  if (!quiet) {
    ui.road.classList.add("running");
    if (state.order) setWorking(ui.refresh, true, "Checking...", true);
    else { setNote(ui.status, "Loading your order...", ""); showActions(""); }
  }
  ui.status.setAttribute("aria-busy", "true");
  let same = false;
  try {
    const { data } = await getOrderCall({ orderId: state.access.orderId, token: state.access.token });
    if (!data || typeof data.status !== "string") throw Object.assign(new Error("Empty order"), { code: "functions/internal" });
    saveOrderLink({ ...state.access, code: data.code, photographerName: data.photographer?.name || "",
      amount: data.amount, count: data.count, status: data.status });
    const answer = JSON.stringify(data);
    same = Boolean(state.order) && answer === state.answer;
    state.answer = answer;
    if (!same) render({ ...data, orderId: state.access.orderId });
  } catch (error) {
    const invalid = linkError(error);
    if (invalid) {
      setNote(ui.status, invalid, "warn");
      hideOrder();
      showActions("");
      state.order = null;
    } else if (!quiet || !state.order) {
      setNote(ui.status, "We could not load your order right now. Check your connection and try again.", "warn");
      state.answer = "";
      showActions("Try again");
    }
  } finally {
    state.loading = false;
    ui.main.classList.remove("loading");
    ui.status.removeAttribute("aria-busy");
    if (!quiet) settle(same);
    schedulePoll();
  }
}

/** The check the buyer asked for is over: the runner stands again, and the button says so when nothing has changed. */
function settle(same) {
  if (ui.road.getAnimations({ subtree: true }).every((a) => a.playState !== "running")) ui.road.classList.remove("running");
  if (!same) return;
  setWorking(ui.refresh, false, "No change yet");
  ui.live.textContent = "No change yet.";
  setTimeout(() => {
    ui.live.textContent = "";
    if (ui.refresh.textContent === "No change yet") setWorking(ui.refresh, false, "Check now");
  }, SAY_MS);
}

/* ---------- downloads ---------- */

async function loadDownloads() {
  if (!state.order) return;
  state.downloadsFor = state.order.orderId;
  ui.filesSection.classList.remove("ph-hidden");
  setWorking(ui.fresh, true, "Getting links...");
  ui.expires.textContent = "Preparing your download links...";
  if (!ui.files.querySelector(".ph-card")) ui.files.replaceChildren(...(state.order.photos || []).map(fileGhost));
  try {
    const { data } = await getDownloadsCall({ orderId: state.access.orderId, token: state.access.token });
    renderFiles(data || {});
  } catch (error) {
    state.downloadsFor = "";
    ui.expires.textContent = "";
    ui.files.replaceChildren(el("li", { class: "ph-note warn" },
      error?.code === "functions/failed-precondition"
        ? "Downloads open once the photographer confirms your payment."
        : "We could not get your download links. Tap Get fresh links to try again."));
  } finally {
    setWorking(ui.fresh, false, "Get fresh links");
  }
}

/** The place of a file while its link is being made. */
const fileGhost = () => el("li", { class: "ph-card ghost", "aria-hidden": "true" },
  el("span", { class: "pic" }),
  el("div", { class: "ph-file" }, el("span", { class: "name" }, "\u00a0"), el("span", { class: "ph-btn small block" }, "\u00a0")));

function renderFiles(data) {
  const files = Array.isArray(data.files) ? data.files.filter((f) => f && safeUrl(f.url)) : [];
  const thumbs = new Map((state.order?.photos || []).map((p) => [p.photoId, p]));
  const until = formatTime(data.expiresAt, timeFormat);
  ui.expires.textContent = `${plural(files.length, "photo")}.${until ? ` Links work until ${until} (Philippine time).` : ""}`;
  ui.files.replaceChildren(...files.map((file, i) => {
    const name = String(file.fileName || `techrun-2027-photo-${i + 1}.jpg`);
    const pic = picture("", thumbs.get(file.photoId));
    const card = el("li", { class: "ph-card" },
      pic.box,
      el("div", { class: "ph-file" },
        el("span", { class: "name" }, name),
        el("a", {
          class: "ph-btn small block", href: file.url, download: name, target: "_blank", rel: "noopener noreferrer",
          "aria-label": `Download ${name}`,
        }, "Download")));
    pic.load();
    return card;
  }));
  if (!files.length) {
    ui.files.replaceChildren(el("li", { class: "ph-note warn" },
      "Your order is approved, but no files are ready yet. Please email ", contactLink(helpSubject()), "."));
  }
}

/* ---------- copy buttons ---------- */

function copyValue(kind) {
  const order = state.order;
  if (!order) return "";
  const p = order.photographer || {};
  return { amount: String(order.amount), name: p.gcashName || "", number: p.gcashNumber || "", code: order.code }[kind] || "";
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = el("textarea", { readonly: true, class: "ph-sr" }, text);
    document.body.append(area);
    const back = document.activeElement;
    area.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    area.remove();
    back?.focus({ preventScroll: true });
    return ok;
  }
}

const copyTimers = new Map();
function faceCopy(button, words, paths = null) {
  button.classList.toggle("done", Boolean(paths));
  button.replaceChildren(...(paths ? [icon(paths, 16)] : []), words, el("span", { class: "ph-sr" }, ` ${button.dataset.what}`));
}

async function onCopy(button) {
  const text = copyValue(button.dataset.copy);
  if (!text) return;
  const ok = await copyText(text);
  const label = button.closest(".ph-fact")?.querySelector("dt")?.textContent || "Value";
  if (ok) faceCopy(button, "Copied", { tick: TICK });
  else {
    faceCopy(button, "Copy failed");
    getSelection().selectAllChildren(button.previousElementSibling); // ready for the phone's own copy menu
  }
  ui.live.textContent = ok ? `${label} copied.` : `Could not copy. Select the ${label.toLowerCase()} and copy it yourself.`;
  clearTimeout(copyTimers.get(button));
  copyTimers.set(button, setTimeout(() => faceCopy(button, "Copy"), SAY_MS));
}

/* ---------- receipt ---------- */

function cleanRef(value) {
  return String(value || "").replace(/[\s-]+/g, "");
}

function checkFile(file) {
  if (!file) return "Choose the screenshot of your GCash receipt.";
  if (/\.hei[cf]$/i.test(file.name) || /hei[cf]/i.test(file.type)) {
    return "HEIC photos are not accepted. Take a screenshot of the GCash receipt instead (screenshots are PNG or JPG).";
  }
  if (!RECEIPT_TYPES[file.type]) return "The receipt must be a JPG, PNG or WEBP image.";
  if (file.size <= 0) return "That file is empty. Choose the receipt screenshot again.";
  if (file.size > MAX_RECEIPT_BYTES) return "The receipt image must be 10 MB or smaller.";
  return "";
}

function setFieldError(input, node, message) {
  setNote(node, message, "warn");
  input.setAttribute("aria-invalid", message ? "true" : "false");
}

function onFileChange() {
  const file = ui.file.files?.[0];
  const problem = file ? checkFile(file) : "";
  setFieldError(ui.file, ui.fileError, problem);
  if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
  state.previewUrl = "";
  if (file && !problem) {
    state.previewUrl = URL.createObjectURL(file);
    ui.preview.src = state.previewUrl;
    ui.preview.classList.remove("ph-hidden");
  } else {
    ui.preview.removeAttribute("src");
    ui.preview.classList.add("ph-hidden");
  }
}

function setProgress(fraction) {
  const part = Math.max(0, Math.min(1, fraction));
  courier.to(part, UPLOAD_MS, "linear");
  ui.pct.textContent = `${Math.round(part * 100)}%`;
}

const sendLabel = () => (state.order?.status === "rejected" ? "Send new receipt" : "Send receipt");
const REF_PROBLEM = "Enter the 13 digit reference number from your GCash receipt.";
const refProblemOf = (value) => (GCASH_REF_PATTERN.test(cleanRef(value)) ? "" : REF_PROBLEM);

/** While the receipt is on its way nothing in the form can change. */
function setSending(on) {
  state.sending = on;
  setWorking(ui.submit, on, on ? "Sending receipt..." : sendLabel(), true);
  ui.gcashRef.readOnly = ui.file.disabled = on;
  ui.progress.querySelector(".ph-road").classList.toggle("running", on);
  if (on) ui.form.setAttribute("aria-busy", "true"); else ui.form.removeAttribute("aria-busy");
}

function uploadTo(path, file) {
  const task = uploadBytesResumable(ref(storage, path), file, { contentType: file.type });
  return new Promise((resolve, reject) => {
    task.on("state_changed",
      (snap) => setProgress(snap.totalBytes ? snap.bytesTransferred / snap.totalBytes : 0),
      reject,
      () => resolve(path));
  });
}

/**
 * Uploads to the first free receipt slot (a taken slot is refused by storage.rules, which also refuses closed
 * orders). A file that already uploaded is reused, so a mistyped reference number does not use up another slot.
 */
async function uploadReceipt(file) {
  if (state.uploaded?.file === file) return state.uploaded.path;
  for (let slot = 1; ; slot += 1) {
    try {
      const path = await uploadTo(`receipts/${state.access.orderId}/receipt-${slot}`, file);
      state.uploaded = { file, path };
      return path;
    } catch (error) {
      if (error?.code !== "storage/unauthorized" || slot >= RECEIPT_SLOTS) throw error;
    }
  }
}

function receiptError(error) {
  const code = error?.code || "";
  if (code === "storage/unauthorized") return `This order is not taking receipts right now. Reload the page to see its status, or email ${CONTACT_EMAIL}.`;
  if (code.startsWith("storage/")) return "The receipt upload failed. Check your connection and try again.";
  if (code === "functions/invalid-argument" && error.message) return error.message;
  if (code === "functions/failed-precondition") return "A receipt was already sent for this order.";
  if (code === "functions/permission-denied") return "This order link is not valid. Open the link from your email.";
  return "We could not send your receipt. Check your connection and try again.";
}

/** The server has the receipt: the page moves on at once and the next check brings the rest. */
function receiptSent(gcashRef) {
  saveOrderLink({ ...state.access, status: "submitted" });
  ui.status.focus({ preventScroll: true }); // the form goes away
  render({ ...state.order, status: "submitted", gcashRef, submittedAt: new Date().toISOString() });
  ui.road.scrollIntoView({ block: "center" });
  ui.progress.classList.add("ph-hidden");
  ui.form.reset();
  onFileChange();
  schedulePoll();
}

async function onSubmitReceipt(event) {
  event.preventDefault();
  if (state.sending || !state.order) return;
  const file = ui.file.files?.[0];
  const fileProblem = checkFile(file);
  const gcashRef = cleanRef(ui.gcashRef.value);
  const refProblem = refProblemOf(gcashRef);
  setFieldError(ui.file, ui.fileError, fileProblem);
  setFieldError(ui.gcashRef, ui.refError, refProblem);
  if (fileProblem) { ui.file.focus(); return; }
  if (refProblem) { ui.gcashRef.focus(); return; }

  clearTimeout(state.pollTimer);
  ui.progress.classList.remove("ph-hidden", "error");
  setNote(ui.sendError, "", "");
  setSending(true);
  courier.reset();
  setProgress(0);
  try {
    const receiptPath = await uploadReceipt(file);
    setProgress(1);
    await submitReceiptCall({ orderId: state.access.orderId, token: state.access.token, gcashRef, receiptPath });
    receiptSent(gcashRef);
  } catch (error) {
    ui.progress.classList.add("error");
    courier.halt();
    const message = receiptError(error);
    if (/reference/i.test(message)) setFieldError(ui.gcashRef, ui.refError, message);
    else setNote(ui.sendError, message, "warn");
    if (error?.code === "functions/failed-precondition") load();
  } finally {
    setSending(false);
  }
}

/* ---------- start ---------- */

function wire() {
  ui.refresh.addEventListener("click", () => load());
  ui.fresh.addEventListener("click", () => { state.downloadsFor = ""; loadDownloads(); });
  ui.pay.querySelectorAll(".ph-copy").forEach((b) => b.addEventListener("click", () => onCopy(b)));
  ui.file.addEventListener("change", onFileChange);
  // pointed out when the field is left (not on the way to the button, the note would push it away), gone once it is right
  ui.gcashRef.addEventListener("blur", (e) => {
    if (ui.gcashRef.value.trim() && e.relatedTarget !== ui.submit) setFieldError(ui.gcashRef, ui.refError, refProblemOf(ui.gcashRef.value));
  });
  ui.gcashRef.addEventListener("input", () => {
    if (ui.gcashRef.getAttribute("aria-invalid") === "true" && !refProblemOf(ui.gcashRef.value)) setFieldError(ui.gcashRef, ui.refError, "");
  });
  ui.form.addEventListener("submit", onSubmitReceipt);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) clearTimeout(state.pollTimer);
    else if (state.order?.status === "submitted") load({ quiet: true });
  });
}

/** The order id and token live in the URL fragment, so the fragment must survive and be watched. */
function guardHash() {
  document.querySelector('a[href="#main"]')?.addEventListener("click", (event) => {
    event.preventDefault();
    const main = $("main");
    main.setAttribute("tabindex", "-1");
    main.focus();
  });
  window.addEventListener("hashchange", () => {
    const next = readAccess();
    if (next && next.orderId !== state.access?.orderId) location.reload();
  });
}

function init() {
  dispatchEvent(new Event("photos-ready")); // js/photos/guard.js
  wire();
  guardHash();
  if (!IS_CONFIGURED && !USING_EMULATORS) {
    hideOrder();
    ui.main.classList.remove("loading");
    setNote(ui.status, "Photo orders are not live yet. Please check back after race day.", "warn");
    return;
  }
  state.access = readAccess();
  if (!state.access) {
    hideOrder();
    ui.main.classList.remove("loading");
    setNote(ui.status, ["This page needs the order link from your email. Open that link, find it under My orders on the ",
      el("a", { href: "./" }, "race photos page"), ", or email ", contactLink("TechRun 2027 photo order link"), " for help."], "warn");
    return;
  }
  renderKnown();
  load();
}

init();
