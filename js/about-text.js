// While the film runs, #about-text holds everything the scenes say as plain text, for screen readers (style.css hides
// it visually). Before that, and when the film cannot start, it is the visible first page written in index.html.
export function buildAbout(C) {
  const el = document.getElementById("about-text");
  if (!el) return;
  const frag = document.createDocumentFragment();
  const add = (tag, text, parent = frag) => {
    const n = document.createElement(tag);
    n.textContent = text;
    parent.appendChild(n);
    return n;
  };
  const list = (rows) => {
    const ul = document.createElement("ul");
    for (const [label, url] of rows) {
      const li = document.createElement("li");
      if (url) {
        const a = add("a", label, li);
        a.href = url; a.tabIndex = -1;
        if (/^https?:/.test(url)) { a.target = "_blank"; a.rel = "noopener"; }
      } else li.textContent = label;
      ul.appendChild(li);
    }
    frag.appendChild(ul);
  };
  const b = C.brand, o = C.organizer, loc = C.location;
  add("h1", b.title);
  add("p", `${o.line}, ${o.label.toLowerCase()} ${o.name}. ${b.tagline}`);
  add("p", `${loc.city}, ${loc.country} (${loc.tzLabel}). ${loc.venue}. ${o.date}. ${o.edition}.`);
  add("h2", "Distances");
  list(C.categories.map((x) => [`${x.name} ${x.label}: ${x.note}`, x.url]));
  add("h2", "The kit");
  list(Object.values(C.kit).map((k) => [`${k.part} · ${k.group}: ${k.items.join(", ")}`]));
  add("h2", "Highlights");
  list(C.highlights.map((x) => [`${x.name} · ${x.category}`, x.url]));
  add("h2", "Race kits");
  list(C.showcases.map((x) => [`${x.title.join(" ")}: ${x.pitch}${x.stack ? ` (${x.stack})` : ""}`, x.links?.[0]?.[1]]));
  add("h2", "Partners");
  list(C.partners.map((x) => [`${x.title}, ${x.issuer}`, x.url]));
  add("h2", "Contact");
  list(C.contact.links.map((l) => [`${l.label}: ${l.value}`, l.url]));
  add("p", C.contact.footer);
  el.replaceChildren(frag);
}
