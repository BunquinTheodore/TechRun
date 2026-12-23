// When the page script cannot start (a library that is blocked or never arrives), say so instead of waiting forever.
// Loaded before search.js and order.js, which send "photos-ready" once they run. The words are in the page (data-late).
const WAIT_MS = 10000;
const status = document.getElementById("status");

function speakUp() {
  clearTimeout(late);
  const before = [status.className, [...status.childNodes]];
  const text = document.createElement("span"), again = document.createElement("button");
  text.textContent = status.dataset.late;
  again.className = "ph-btn small";
  again.type = "button";
  again.textContent = "Try again";
  again.addEventListener("click", () => location.reload());
  status.className = "ph-note warn ph-retry";
  status.replaceChildren(text, again);
  document.getElementById("road").classList.remove("running");
  // late but not lost: put everything back
  addEventListener("photos-ready", () => { status.className = before[0]; status.replaceChildren(...before[1]); }, { once: true });
}

const late = setTimeout(speakUp, WAIT_MS);
const failed = (event) => { if (event.target instanceof HTMLScriptElement) speakUp(); };
addEventListener("error", failed, { capture: true, once: true });
addEventListener("photos-ready", () => { clearTimeout(late); removeEventListener("error", failed, true); }, { once: true });
