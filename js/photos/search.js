// Runner photo search (photos/index.html): bib search, watermarked grid, lightbox, cart and checkout.
// Reads only public data: events/{id} and photos where bibs array-contains the bib. Checkout calls createOrders,
// which splits the cart into one GCash order per photographer (PHP 150 per photo).
import {
  collection, query, where, orderBy, limit, startAfter, getDocs,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { ref, getDownloadURL } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-storage.js";
import { roadRunner } from "../runner.js";
import { db, storage, EVENT_ID, IS_CONFIGURED, USING_EMULATORS } from "./firebase.js";
import {
  CONTACT_EMAIL, MAX_PHOTOS_PER_ORDER, PRICE_PER_PHOTO, STATUS_LABELS, TICK, el, fadeIn, icon, setNote, setWorking, plural, formatPeso, createCart,
  validateEmail, validateName, createOrders, checkoutErrorMessage, unavailablePhotoIds, readSavedOrders,
  orderPageHref, forgetOrderLink,
} from "./checkout.js";

/** Bib format accepted by the form. TBA: must match functions/src/config.ts BIB_PATTERN once confirmed. */
const BIB_PATTERN = /^\d{3,5}$/;
const PAGE_SIZE = 48;
const TIME_ZONE = "Asia/Manila";
// Search as you type: a full 5 digit bib is looked up almost at once, a shorter one waits in case more digits follow.
const FULL_BIB = 5;
const typeDelay = (bib) => (bib.length < FULL_BIB ? 600 : 150);
const GHOSTS = 4;              // empty cards shown while searching: one row on a wide screen, two on a phone
const SWIPE_PX = 48;           // photo viewer: a sideways drag this long turns the page
const BAR_MS = 200;            // same as the cart bar's transition in css/photos.css

const $ = (id) => document.getElementById(id);
const ui = {
  form: $("search-form"), bib: $("bib"), bibError: $("bib-error"), searchBtn: $("search-btn"),
  eventField: $("event-field"), event: $("event"), setup: $("setup-note"),
  results: $("results"), road: $("road"), status: $("status"), grid: $("grid"), moreRow: $("more-row"), moreBtn: $("more-btn"),
  checkout: $("checkout"), checkoutTitle: $("checkout-title"), groups: $("cart-groups"), checkoutNote: $("checkout-note"), checkoutLive: $("checkout-live"),
  checkoutForm: $("checkout-form"), name: $("buyer-name"), nameError: $("name-error"),
  email: $("email"), emailError: $("email-error"), buySelected: $("buy-selected"),
  created: $("created"), createdList: $("created-list"), myOrders: $("my-orders"), myOrdersList: $("my-orders-list"),
  cart: $("cart"), cartCount: $("cart-count"), cartTotal: $("cart-total"), cartSplit: $("cart-split"),
  cartClear: $("cart-clear"), cartCheckout: $("cart-checkout"),
  lb: $("lightbox"), lbTitle: $("lb-title"), lbImg: $("lb-img"), lbCaption: $("lb-caption"),
  lbClose: $("lb-close"), lbPrev: $("lb-prev"), lbNext: $("lb-next"), lbPick: $("lb-pick"),
};

const state = {
  events: [], eventId: EVENT_ID,
  bib: "", photos: [], lastDoc: null, hasMore: false, loading: false, searching: false, seq: 0, busy: false,
};
const found = new Map();       // what earlier searches brought, so typing the same bib again reads nothing
const runner = roadRunner(ui.road, ui.road.querySelector(".ph-runner"), ui.road.querySelector("i"));
const bar = { wanted: false, atCheckout: false, timer: 0 };
let typing = 0;
let cart = createCart(EVENT_ID, renderCart);

/* ---------- formatting ---------- */

const timeFormat = new Intl.DateTimeFormat("en-PH", { timeZone: TIME_ZONE, hour: "numeric", minute: "2-digit" });
const toDate = (ts) => (ts && typeof ts.toDate === "function" ? ts.toDate() : null);
const photoTime = (photo) => {
  const date = toDate(photo.takenAt) || toDate(photo.uploadedAt);
  return date ? timeFormat.format(date) : "";
};
const canPick = () => true;
/** Credits are stored as "Photo by Name" or just "Name". */
const photographer = (photo) => String(photo.photographerCredit || "").replace(/^photo by\s+/i, "");
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const touch = () => matchMedia("(pointer: coarse)").matches; // a focused field would open the on-screen keyboard

/** Puts a new number in place: it comes up from below when it grows and down from above when it shrinks. */
function roll(node, text) {
  if (node.textContent === text) return;
  const digits = (t) => Number(t.replace(/\D/g, ""));
  const from = digits(text) > digits(node.textContent) ? 70 : -70;
  node.textContent = text;
  if (!calm()) node.animate({ transform: [`translateY(${from}%)`, "none"], opacity: [0, 1] }, { duration: 160, easing: "ease-out" });
}

export function normaliseBib(value) {
  return String(value || "").trim().replace(/^#/, "").replace(/[\s-]+/g, "").toUpperCase();
}

/* ---------- storage URLs (thumbs/ and previews/ are public read) ---------- */

const urlCache = new Map();
function storageUrl(path) {
  if (!path) return Promise.reject(new Error("missing path"));
  if (!urlCache.has(path)) {
    const pending = getDownloadURL(ref(storage, path));
    pending.catch(() => urlCache.delete(path));
    urlCache.set(path, pending);
  }
  return urlCache.get(path);
}

function loadImage(img, path, fallbackLabel) {
  const failed = () => { img.alt = fallbackLabel; img.closest(".ph-card")?.classList.add("broken"); };
  fadeIn(img, failed);
  storageUrl(path).then((url) => { img.src = url; }).catch(failed);
}

/* ---------- events ---------- */

async function loadEvents() {
  try {
    const snap = await getDocs(collection(db, "events"));
    state.events = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch {
    state.events = [];
  }
  const wanted = new URLSearchParams(location.search).get("event");
  const ids = state.events.map((e) => e.id);
  state.eventId = ids.includes(wanted) ? wanted : ids.includes(EVENT_ID) || !ids.length ? EVENT_ID : ids[0];
  if (state.events.length > 1) {
    ui.event.replaceChildren(...state.events.map((e) =>
      el("option", { value: e.id, selected: e.id === state.eventId }, e.name || e.id)));
    ui.eventField.hidden = false;
  }
  applyEvent();
}

function applyEvent() {
  cart = createCart(state.eventId, renderCart);
  renderCart();
}

/* ---------- search ---------- */

function showBibError(message) {
  setNote(ui.bibError, message, "warn");
  ui.bib.setAttribute("aria-invalid", message ? "true" : "false");
}

function setStatus(children, { error = false } = {}) {
  ui.status.replaceChildren(...[].concat(children));
  ui.status.classList.toggle("ph-hidden", !children || (Array.isArray(children) && !children.length));
  ui.status.setAttribute("role", error ? "alert" : "status");
}

const searchKey = () => `${state.eventId}/${state.bib}`;

/** `typed`: started by typing, not by the button. It never complains and shows what an earlier search already found. */
async function runSearch(rawBib, { typed = false } = {}) {
  clearTimeout(typing);
  const bib = normaliseBib(rawBib);
  if (!typed) {
    ui.bib.value = bib;
    if (!bib) return showBibError("Enter the number printed on your bib.");
    if (!BIB_PATTERN.test(bib)) return showBibError("Bib numbers are 3 to 5 digits. Check the number on your bib.");
  }
  showBibError("");
  if (bib === state.bib && (state.loading || (typed && state.photos.length))) return; // under way, or on screen already

  const url = new URL(location.href);
  url.searchParams.set("bib", bib);
  if (state.events.length > 1) url.searchParams.set("event", state.eventId);
  history.replaceState(null, "", url);

  Object.assign(state, { bib, photos: [], lastDoc: null, hasMore: false, seq: state.seq + 1 });
  const known = typed && found.get(searchKey());
  if (known) {
    Object.assign(state, known, { loading: false });
    ui.grid.replaceChildren(...state.photos.map(renderCard));
    settle();
    return;
  }
  await fetchPage();
}

const ghostCard = () => el("li", { class: "ph-card ghost", "aria-hidden": "true" }, el("span", { class: "pic" }), el("div", { class: "meta" }, el("span", {}, "\u00a0"), el("span", {}, "\u00a0")));

function showSearching() {
  ui.results.classList.add("on");
  ui.status.className = "ph-found";
  setStatus(el("span", {}, "Searching for bib ", el("strong", {}, state.bib), "..."));
  if (state.searching) return; // another digit while he is on his way: he keeps going
  state.searching = true;
  ui.grid.replaceChildren(...Array.from({ length: GHOSTS }, ghostCard));
  ui.road.classList.add("running");
  runner.run();
}

/** The answer is in: the runner runs home when there are photos and stops where he is when there are none. */
function settle(error = null) {
  state.loading = state.searching = false;
  ui.grid.removeAttribute("aria-busy");
  ui.moreRow.classList.toggle("ph-hidden", !state.hasMore);
  if (error) renderSearchError(error); else renderResultsStatus();
  const stand = () => ui.road.classList.remove("running");
  if (state.photos.length) runner.finish().then(() => { if (!state.loading) stand(); });
  else { runner.halt(); stand(); }
  renderCheckout();
}

async function fetchPage() {
  const seq = state.seq, start = state.photos.length;
  state.loading = true;
  ui.grid.setAttribute("aria-busy", "true");
  if (start) setWorking(ui.moreBtn, true, "Loading more photos...");
  else showSearching();

  // Filtered on the server so paging and the empty state only count photos a buyer can actually see.
  const constraints = [where("bibs", "array-contains", state.bib), where("status", "==", "tagged")];
  if (state.events.length > 1) constraints.push(where("eventId", "==", state.eventId));
  constraints.push(orderBy("takenAt", "desc"), limit(PAGE_SIZE));
  if (state.lastDoc) constraints.push(startAfter(state.lastDoc));

  let failure = null;
  try {
    const snap = await getDocs(query(collection(db, "photos"), ...constraints));
    if (seq !== state.seq) return;
    const fresh = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((p) => p.thumbPath);
    state.lastDoc = snap.docs[snap.docs.length - 1] || state.lastDoc;
    state.hasMore = snap.docs.length === PAGE_SIZE;
    state.photos = [...state.photos, ...fresh];
    found.set(searchKey(), { photos: state.photos, lastDoc: state.lastDoc, hasMore: state.hasMore });
    const cards = fresh.map((p, i) => renderCard(p, start + i));
    if (start) ui.grid.append(...cards); else ui.grid.replaceChildren(...cards);
    if (start && !state.hasMore) cards[0]?.querySelector("button")?.focus({ preventScroll: true }); // the button goes away
  } catch (error) {
    if (seq !== state.seq) return;
    failure = error;
    if (!start) ui.grid.replaceChildren();
  } finally {
    setWorking(ui.moreBtn, false, "Show more photos");
  }
  settle(failure);
}

function renderResultsStatus() {
  const n = state.photos.length;
  if (n) {
    ui.status.className = "ph-found";
    setStatus([
      el("span", { class: "n" }, el("strong", {}, `${state.hasMore ? `${n}+` : n} ${n === 1 ? "photo" : "photos"}`), ` of bib ${state.bib}, newest first. `),
      canPick() ? el("span", { class: "hint" }, "Tap the circle on a photo to select it.") : null,
    ].filter(Boolean));
    return;
  }
  ui.status.className = "ph-empty";
  setStatus(el("span", {},
    el("strong", {}, `No photos of bib ${state.bib} yet.`), el("br"),
    "Photos appear here as soon as they are processed, so check back later. Think we missed you? Email ",
    el("a", { href: `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(`TechRun 2027 photos for bib ${state.bib}`)}` }, CONTACT_EMAIL),
    "."));
}

/** The button goes away with the message, so the keyboard focus moves to the place where the answer will be. */
function retry() {
  ui.status.focus({ preventScroll: true });
  fetchPage();
}

function renderSearchError(error) {
  ui.status.className = "ph-note warn ph-retry";
  const offline = error?.code === "unavailable" || !navigator.onLine;
  setStatus([
    el("span", {}, offline ? "We could not reach the photo library. Check your connection." : "Something went wrong while searching."),
    el("button", { class: "ph-btn small", type: "button", onclick: retry }, "Try again"),
  ], { error: true });
}

/* ---------- grid ---------- */

function renderCard(photo, index) {
  const time = photoTime(photo);
  const credit = photographer(photo);
  const label = `Open photo ${index + 1}${time ? `, taken ${time}` : ""}${credit ? `, by ${credit}` : ""}`;
  const img = el("img", { alt: `Watermarked race photo of bib ${state.bib}`, loading: "lazy", decoding: "async",
    width: photo.width && photo.height ? 400 : null, height: photo.width && photo.height ? Math.round(400 * photo.height / photo.width) : null });
  loadImage(img, photo.thumbPath, "Preview unavailable");

  const card = el("li", { class: `ph-card${cart.has(photo.id) ? " selected" : ""}`, "data-id": photo.id },
    el("button", { type: "button", "aria-label": label, onclick: () => openLightbox(index) }, img),
    el("div", { class: "meta" }, el("span", {}, time), el("span", {}, credit)));
  if (canPick()) {
    card.append(el("button", {
      type: "button", class: "pick", "aria-pressed": String(cart.has(photo.id)),
      "aria-label": `Select photo ${index + 1}`, onclick: () => togglePick(photo),
    }, icon({ plus: "M8 3v10M3 8h10", tick: TICK })));
  }
  return card;
}

function togglePick(photo) {
  const before = cart.has(photo.id);
  const after = cart.toggle(photo);
  if (!before && !after) {
    const full = `You can check out up to ${MAX_PHOTOS_PER_ORDER} photos at a time. Create these orders first, then pick more.`;
    setNote(ui.checkoutNote, full, "warn");
    ui.cartSplit.textContent = full; // the bar is what they see while picking
  }
  syncPicks();
}

function syncPicks() {
  for (const card of ui.grid.children) {
    const on = cart.has(card.dataset.id);
    card.classList.toggle("selected", on);
    card.querySelector(".pick")?.setAttribute("aria-pressed", String(on));
  }
  if (!ui.lb.hidden) renderLightbox();
}

/* ---------- cart and checkout ---------- */

/** The bar slides in with the first photo and out with the last one. */
function showBar(on) {
  clearTimeout(bar.timer);
  bar.wanted = on;
  placeBar();
  if (on) ui.cart.classList.remove("ph-hidden");
  else bar.timer = setTimeout(() => ui.cart.classList.add("ph-hidden"), BAR_MS);
}
const placeBar = () => ui.cart.classList.toggle("away", !bar.wanted || bar.atCheckout);

/** Once the checkout itself is on screen the bar steps aside, or it would cover the form it leads to. */
function watchCheckout() {
  new IntersectionObserver(([entry]) => {
    bar.atCheckout = entry.isIntersecting || entry.boundingClientRect.top < 0;
    placeBar();
  }, { rootMargin: "0px 0px -45% 0px" }).observe(ui.checkout);
}

function renderCart() {
  if (!cart || !ui.cart) return;
  const n = cart.count();
  const groups = cart.groups();
  const put = bar.wanted ? roll : (node, text) => { node.textContent = text; }; // the bar itself is moving in with the first one
  showBar(n > 0);
  if (n) { put(ui.cartCount, plural(n, "photo")); put(ui.cartTotal, formatPeso(cart.total())); }
  ui.cartSplit.textContent = groups.length > 1 ? `${groups.length} photographers, paid separately` : "";
  renderCheckout();
}

/** One picture element per photo, moved along when the list is drawn again, so removing one never makes the others blink. */
const thumbs = new Map();
function thumbFor(item) {
  if (!thumbs.has(item.id)) {
    const img = el("img", { alt: "", loading: "lazy", decoding: "async", width: 96, height: 64 });
    if (item.thumbPath) loadImage(img, item.thumbPath, "Preview unavailable");
    thumbs.set(item.id, img);
  }
  return thumbs.get(item.id);
}

function renderGroup(group, index) {
  const name = group.credit || `Photographer ${index + 1}`;
  return el("div", { class: "ph-group" },
    el("div", { class: "ph-group-head" },
      el("span", { class: "who" }, name),
      el("span", { class: "sum" }, `${plural(group.photos.length, "photo")} x ${formatPeso(PRICE_PER_PHOTO)} = `,
        el("strong", {}, formatPeso(group.subtotal)))),
    el("ul", { class: "ph-group-photos", "aria-label": `Photos by ${name}` },
      group.photos.map((item, i) => el("li", {},
        thumbFor(item),
        el("button", {
          type: "button", class: "remove", "aria-label": `Remove photo ${i + 1} by ${photographer({ photographerCredit: name })}`,
          onclick: (e) => removeFromCart(item.id, e.currentTarget),
        }, "Remove")))));
}

/** The list is drawn again without the photo: keep the keyboard focus on the button that takes its place. */
function removeFromCart(id, button) {
  const at = [...ui.groups.querySelectorAll(".remove")].indexOf(button);
  cart.remove([id]);
  syncPicks();
  const left = ui.groups.querySelectorAll(".remove");
  (left[Math.min(at, left.length - 1)] || ui.bib).focus({ preventScroll: true });
}

function renderCheckout() {
  const n = cart.count();
  const visible = n > 0 || state.photos.length > 0;
  ui.checkout.classList.toggle("ph-hidden", !visible);
  if (!visible) return;

  const groups = cart.groups();
  ui.groups.replaceChildren(...(n
    ? [...groups.map(renderGroup),
      el("div", { class: "ph-group-total" },
        el("span", {}, groups.length > 1 ? `Total for ${groups.length} orders` : "Total"),
        el("strong", {}, formatPeso(cart.total())))]
    : [el("p", { class: "ph-note" }, "Tap the circle on a photo to add it to your cart.")]));

  ui.buySelected.disabled = n === 0;
  setWorking(ui.buySelected, state.busy, state.busy ? "Creating your orders..." : n === 0 ? "Create my orders"
    : groups.length > 1 ? `Create ${groups.length} orders for ${formatPeso(cart.total())}`
      : `Create order for ${formatPeso(cart.total())}`);
}

function setFieldError(input, node, message) {
  setNote(node, message, "warn");
  input.setAttribute("aria-invalid", message ? "true" : "false");
}

async function checkout() {
  if (state.busy || cart.count() === 0) return;
  const name = validateName(ui.name.value);
  const email = validateEmail(ui.email.value);
  setFieldError(ui.name, ui.nameError, name.message);
  setFieldError(ui.email, ui.emailError, email.message);
  if (!name.ok) { ui.name.focus(); return; }
  if (!email.ok) { ui.email.focus(); return; }

  state.busy = true;
  ui.checkout.setAttribute("aria-busy", "true");
  renderCheckout();
  setNote(ui.checkoutNote, "", "");
  ui.checkoutLive.textContent = "Creating your orders...";
  try {
    const orders = await createOrders({ buyerName: name.name, buyerEmail: email.email, photoIds: cart.ids() });
    cart.clear();
    syncPicks();
    renderCreated(orders);
  } catch (error) {
    const refused = unavailablePhotoIds(error);
    if (refused.length) { cart.remove(refused); syncPicks(); }
    setNote(ui.checkoutNote, checkoutErrorMessage(error), "warn");
  } finally {
    state.busy = false;
    ui.checkoutLive.textContent = "";
    ui.checkout.removeAttribute("aria-busy");
    renderCheckout();
    renderMyOrders();
  }
}

/* ---------- order links ---------- */

function orderRow(order, { showStatus = false, onForget = null } = {}) {
  const href = order.href || orderPageHref(order.orderId, order.token);
  const facts = [
    Number.isFinite(order.count) ? plural(order.count, "photo") : "",
    Number.isFinite(order.amount) ? formatPeso(order.amount) : "",
    showStatus && STATUS_LABELS[order.status] ? STATUS_LABELS[order.status] : "",
  ].filter(Boolean).join(". ");
  return el("li", { class: "ph-order-row" },
    el("div", { class: "info" },
      el("span", { class: "code" }, order.code || "Order"),
      el("span", { class: "who" }, order.photographerName ? `Pay ${order.photographerName}` : "Photographer"),
      facts ? el("span", { class: "facts" }, facts) : null),
    el("div", { class: "ph-row" },
      el("a", { class: "ph-btn small primary", href }, "Open order"),
      onForget ? el("button", {
        class: "ph-btn small", type: "button", onclick: onForget,
        "aria-label": `Remove ${order.code || "this order"} from this device`,
      }, "Hide") : null));
}

function renderCreated(orders) {
  ui.createdList.replaceChildren(...orders.map((o) => orderRow(o)));
  ui.created.classList.remove("ph-hidden");
  ui.created.scrollIntoView({ block: "start" });
  ui.created.focus({ preventScroll: true });
}

function renderMyOrders() {
  const saved = readSavedOrders();
  ui.myOrders.classList.toggle("ph-hidden", saved.length === 0);
  ui.myOrdersList.replaceChildren(...saved.map((o) => orderRow(o, {
    showStatus: true,
    onForget: () => { forgetOrderLink(o.orderId); renderMyOrders(); },
  })));
}

/* ---------- lightbox ---------- */

const lb = { index: 0, shown: "", returnFocus: null };
const outside = () => [document.querySelector(".ph-header"), document.querySelector("main"),
  document.querySelector(".ph-footer"), ui.cart].filter(Boolean);

function openLightbox(index) {
  lb.index = index;
  lb.returnFocus = document.activeElement;
  ui.lb.hidden = false;
  outside().forEach((node) => node.setAttribute("inert", ""));
  document.documentElement.style.overflow = "hidden";
  renderLightbox();
  ui.lbClose.focus();
}

function closeLightbox() {
  ui.lb.hidden = true;
  lb.shown = "";
  ui.lbImg.removeAttribute("src");
  outside().forEach((node) => node.removeAttribute("inert"));
  document.documentElement.style.overflow = "";
  const card = ui.grid.children[lb.index]?.querySelector("button");
  (card || lb.returnFocus)?.focus?.();
}

/** The small picture from the grid stands in, at full size, until the large one has arrived. */
function showPreview(photo, index) {
  const small = ui.grid.children[index]?.querySelector("img");
  if (small?.currentSrc) ui.lbImg.src = small.currentSrc; else ui.lbImg.removeAttribute("src");
  const here = () => !ui.lb.hidden && lb.index === index;
  storageUrl(photo.previewPath || photo.thumbPath)
    .then(async (url) => {
      const large = new Image();
      large.src = url;
      await large.decode();
      if (here()) ui.lbImg.src = url;
    })
    .catch(() => { if (here()) ui.lbCaption.textContent = "This preview could not be loaded. Try again in a moment."; });
}

function renderLightbox() {
  const photo = state.photos[lb.index];
  if (!photo) return closeLightbox();
  const total = state.photos.length;
  const time = photoTime(photo), by = photographer(photo);
  ui.lbTitle.textContent = `Photo ${lb.index + 1} of ${state.hasMore ? `${total}+` : total}`;
  ui.lbImg.alt = `Watermarked preview of race photo ${lb.index + 1}, bib ${state.bib}`;
  if (lb.shown !== photo.id) { lb.shown = photo.id; showPreview(photo, lb.index); }
  ui.lbCaption.textContent = [time && `Taken ${time}.`, by && `Photo by ${by}.`].filter(Boolean).join(" ");
  ui.lbPrev.disabled = lb.index === 0;
  ui.lbNext.disabled = lb.index >= total - 1;
  const on = cart.has(photo.id);
  ui.lbPick.classList.toggle("ph-hidden", !canPick());
  ui.lbPick.setAttribute("aria-pressed", String(on));
  ui.lbPick.replaceChildren(...(on ? [icon({ tick: TICK }), "Selected"] : ["Select"]));
}

function stepLightbox(delta) {
  const next = lb.index + delta;
  if (next < 0 || next >= state.photos.length) return;
  lb.index = next;
  renderLightbox();
  if (!calm()) ui.lbImg.animate({ transform: [`translateX(${delta * 24}px)`, "none"], opacity: [0.3, 1] }, { duration: 160, easing: "ease-out" });
  if (ui.lb.querySelector(":disabled") === document.activeElement || document.activeElement === document.body) ui.lbPick.focus(); // first or last photo
}

/** The picture fills its frame, so a click counts as "outside" when it lands beside what is really drawn. */
function besidePicture(event) {
  if (event.target === ui.lb || event.target.tagName === "FIGURE") return true;
  const { naturalWidth: w, naturalHeight: h } = ui.lbImg;
  if (event.target !== ui.lbImg || !w) return false;
  const box = ui.lbImg.getBoundingClientRect(), scale = Math.min(box.width / w, box.height / h);
  return Math.abs(event.clientX - box.left - box.width / 2) > (w * scale) / 2
    || Math.abs(event.clientY - box.top - box.height / 2) > (h * scale) / 2;
}

function wireSwipe() {
  let from = null;
  ui.lb.addEventListener("touchstart", (e) => { from = e.touches.length === 1 ? e.touches[0] : null; }, { passive: true });
  ui.lb.addEventListener("touchend", (e) => {
    if (!from) return;
    const to = e.changedTouches[0], dx = to.clientX - from.clientX, dy = to.clientY - from.clientY;
    from = null;
    if (Math.abs(dx) > SWIPE_PX && Math.abs(dx) > 2 * Math.abs(dy)) stepLightbox(dx < 0 ? 1 : -1);
  }, { passive: true });
}

function onLightboxKey(event) {
  if (ui.lb.hidden) return;
  if (event.key === "Escape") { event.preventDefault(); closeLightbox(); return; }
  if (event.key === "ArrowLeft") { event.preventDefault(); stepLightbox(-1); return; }
  if (event.key === "ArrowRight") { event.preventDefault(); stepLightbox(1); return; }
  if (event.key !== "Tab") return;
  const focusable = [...ui.lb.querySelectorAll("button")].filter((b) => !b.disabled && !b.classList.contains("ph-hidden"));
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  else if (!ui.lb.contains(document.activeElement)) { event.preventDefault(); first.focus(); }
}

/* ---------- wiring ---------- */

function wire() {
  ui.form.addEventListener("submit", (e) => {
    e.preventDefault();
    runSearch(ui.bib.value);
    if (touch() && ui.bib.getAttribute("aria-invalid") !== "true") ui.bib.blur(); // the on-screen keyboard would cover the photos
  });
  ui.bib.addEventListener("input", () => {
    if (ui.bib.getAttribute("aria-invalid") === "true") showBibError("");
    clearTimeout(typing);
    const bib = normaliseBib(ui.bib.value);
    if (BIB_PATTERN.test(bib)) typing = setTimeout(() => runSearch(bib, { typed: true }), typeDelay(bib));
  });
  ui.event.addEventListener("change", () => {
    state.eventId = ui.event.value;
    applyEvent();
    if (state.bib) runSearch(state.bib);
  });
  ui.moreBtn.addEventListener("click", () => { if (!state.loading) fetchPage(); });
  ui.checkoutForm.addEventListener("submit", (e) => { e.preventDefault(); checkout(); });
  for (const [input, node, check] of [[ui.name, ui.nameError, validateName], [ui.email, ui.emailError, validateEmail]]) {
    // a mistake is pointed out when the field is left, and the note goes as soon as it is right. Not on the way to
    // the button: the note would push it away under the pointer, and the button checks everything itself.
    input.addEventListener("blur", (e) => {
      if (input.value.trim() && e.relatedTarget !== ui.buySelected) setFieldError(input, node, check(input.value).message);
    });
    input.addEventListener("input", () => {
      if (input.getAttribute("aria-invalid") === "true" && check(input.value).ok) setFieldError(input, node, "");
    });
  }
  ui.cartClear.addEventListener("click", () => { cart.clear(); syncPicks(); });
  ui.cartCheckout.addEventListener("click", () => {
    ui.checkout.scrollIntoView({ block: "start" });
    (touch() ? ui.checkoutTitle : ui.name).focus({ preventScroll: true });
  });
  watchCheckout();
  // Another tab (for example an order page) may add or update saved orders.
  window.addEventListener("storage", (e) => { if (!e.key || e.key.includes("myorders")) renderMyOrders(); });
  ui.lbClose.addEventListener("click", closeLightbox);
  ui.lbPrev.addEventListener("click", () => stepLightbox(-1));
  ui.lbNext.addEventListener("click", () => stepLightbox(1));
  ui.lbPick.addEventListener("click", () => { const p = state.photos[lb.index]; if (p) togglePick(p); });
  ui.lb.addEventListener("click", (e) => { if (besidePicture(e)) closeLightbox(); });
  wireSwipe();
  document.addEventListener("keydown", onLightboxKey);
}

async function init() {
  dispatchEvent(new Event("photos-ready")); // js/photos/guard.js
  wire();
  if (!IS_CONFIGURED && !USING_EMULATORS) {
    setNote(ui.setup, "Photo search is not live yet. Photos go up after race day; please check back then.", "warn");
    ui.bib.disabled = true;
    ui.searchBtn.disabled = true;
    setStatus("");
    return;
  }
  renderMyOrders();
  const asked = normaliseBib(new URLSearchParams(location.search).get("bib"));
  if (BIB_PATTERN.test(asked)) {
    ui.bib.value = state.bib = asked;
    showSearching(); // a link with a bib in it: he is on his way from the start
  }
  await loadEvents();
  if (!asked) {
    if (!touch() && !ui.bib.value) ui.bib.focus();
  } else if (!state.bib || state.bib === asked) { // not when another one was typed meanwhile
    await runSearch(asked, { typed: state.searching });
  }
}

init();
