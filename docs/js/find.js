// The Find tab: pick something to look for. The Sky tab then shows an arrow and directions to it.
// Each row says whether the object is up right now ("34° up, south-west") or below the horizon.
import { loadCatalog, distanceLy, fmt } from "./catalog.js";
import { objectAltAz, place } from "./sky.js";
import { compassWord, solarSystem } from "./sky-math.js";
import { setTarget } from "./target.js";

let cat, rows = [], box, query = "";

export async function showFind() {
  const page = document.getElementById("find");
  page.innerHTML = `
    <header>
      <div class="eyebrow">Find</div>
      <h1>What do you want to see?</h1>
      <p class="lede" id="find-where"></p>
    </header>
    <label class="search-box" for="find-q">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/></svg>
      <input id="find-q" type="search" placeholder="Search: Jupiter, Vega, Orion, Andromeda…" autocomplete="off">
    </label>
    <div id="find-list" class="find-list"><p class="loading">Loading…</p></div>`;
  box = document.getElementById("find-list");
  document.getElementById("find-q").addEventListener("input", e => { query = e.target.value.trim().toLowerCase(); render(); });
  cat = await loadCatalog();
  refresh();
  setInterval(() => { if (location.hash === "#find") refresh(); }, 60000);   // things rise and set
  addEventListener("hashchange", () => { if (location.hash === "#find") refresh(); });
}

// Everything that can be found, with where it is right now.
function refresh() {
  document.getElementById("find-where").textContent = place.source === "gps"
    ? "Positions for your location, right now." : `Positions for ${place.label}, right now. Start the Sky tab to use your own location.`;
  const S = cat.stars;
  // "* alf CMa" -> "Canis Major": stars named after their constellation (Greek letter or number + abbreviation).
  const constName = Object.fromEntries(cat.constellations.map(c => [c.abbr, c.name]));
  const inConst = id => { const m = /^\* \S+ (\w{3})(\s|$)/.exec(id); return m && constName[m[1]] ? `Star in ${constName[m[1]]}` : "Star"; };
  rows = [];
  for (const b of solarSystem(new Date(), place.lat, place.lon)) rows.push({ group: "Planets, Moon and Sun", target: { kind: "solar", name: b.name, label: b.name },
    sub: b.name === "Sun" ? "Our star · never look at it directly" : b.name === "Moon" ? `Earth's moon · ${fmt(b.phase * 100)}% lit` : `Planet · magnitude ${fmt(b.mag, 1)}`, rank: 0 });
  for (let i = 0; i < S.v.length && S.v[i] < 9; i++) if (S.name[i]) {
    const ly = distanceLy(S.plx[i]);
    rows.push({ group: "Bright stars", target: { kind: "star", i, label: S.name[i] }, rank: S.v[i],
      sub: `${inConst(S.id[i])} · magnitude ${fmt(S.v[i], 1)}${ly ? ` · ${fmt(ly)} light-years` : ""}` });
  }
  cat.deep.forEach((o, i) => rows.push({ group: "Galaxies, nebulae and clusters", target: { kind: "deep", i, label: o.name || `M ${o.m}` },
    rank: o.name ? o.m : 200 + o.m, sub: `M ${o.m} · ${o.kind}${o.dist_ly ? ` · ${o.dist_ly >= 1e6 ? fmt(o.dist_ly / 1e6, 1) + " million" : fmt(o.dist_ly)} light-years` : ""}` }));
  cat.constellations.forEach((c, i) => rows.push({ group: "Constellations", target: { kind: "constellation", i, label: c.name }, rank: c.name, sub: c.en && c.en !== c.name ? `Constellation · "${c.en}"` : "Constellation" }));
  for (const r of rows) r.pos = objectAltAz(r.target);
  render();
}

function render() {
  box.replaceChildren();
  if (query) {
    const hits = rows.filter(r => r.target.label.toLowerCase().includes(query) || r.sub.toLowerCase().includes(query)).slice(0, 60);
    addGroup(`${hits.length ? "" : "No "}Results`, hits);
    return;
  }
  // "Up right now": the Moon and planets above the horizon, the brightest stars, and the best-known galaxies.
  const up = r => r.pos.alt > 5;
  const highlights = [
    ...rows.filter(r => r.group === "Planets, Moon and Sun" && r.target.name !== "Sun" && up(r)),
    ...rows.filter(r => r.group === "Bright stars" && up(r)).sort((a, b) => a.rank - b.rank).slice(0, 8),
    ...rows.filter(r => r.group === "Galaxies, nebulae and clusters" && r.target.label !== `M ${cat.deep[r.target.i].m}` && up(r)).slice(0, 6),
  ];
  addGroup("Up right now", highlights);
  for (const g of ["Planets, Moon and Sun", "Bright stars", "Galaxies, nebulae and clusters", "Constellations"]) {
    const list = rows.filter(r => r.group === g).sort((a, b) => (a.rank > b.rank ? 1 : a.rank < b.rank ? -1 : 0));
    addGroup(g, list, g === "Bright stars" || g === "Constellations" || g === "Galaxies, nebulae and clusters");
  }
}

function addGroup(title, list, collapsed = false) {
  const wrap = document.createElement(collapsed ? "details" : "section");
  wrap.className = "find-group";
  const h = document.createElement(collapsed ? "summary" : "h2");
  h.textContent = `${title}${collapsed ? ` (${list.length})` : ""}`;
  wrap.appendChild(h);
  const ul = document.createElement("ul");
  for (const r of list) {
    const li = document.createElement("li");
    const b = document.createElement("button");
    const name = document.createElement("span"); name.className = "name"; name.textContent = r.target.label;
    const sub = document.createElement("span"); sub.className = "sub"; sub.textContent = r.sub;
    const pos = document.createElement("span");
    const isUp = r.pos.alt >= 0;
    pos.className = `pos ${isUp ? "up" : "down"}`;
    pos.textContent = isUp ? `${fmt(r.pos.alt)}° up · ${compassWord(r.pos.az)}` : "below horizon";
    const text = document.createElement("span"); text.className = "text"; text.append(name, sub);
    b.append(text, pos);
    b.addEventListener("click", () => { setTarget(r.target); location.hash = "#sky"; });
    li.appendChild(b); ul.appendChild(li);
  }
  if (!list.length) { const p = document.createElement("p"); p.className = "note"; p.textContent = title === "Up right now" ? "Nothing bright is above the horizon right now." : "Nothing matches."; wrap.appendChild(p); }
  wrap.appendChild(ul); box.appendChild(wrap);
}
