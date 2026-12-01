// The Settings tab: how much the Sky tab shows. Every change is saved on the phone (prefs.js)
// and the Sky tab redraws straight away.
import { loadCatalog, distanceLy, fmt } from "./catalog.js";
import { prefs, setPref } from "./prefs.js";
import { place, compassCorrection } from "./sky.js";

// Distance limits offered by the slider (0 = no limit).
const DISTANCES = [0, 10000, 3000, 1000, 300, 100, 30];
const PLACES = [[3.5, "a city"], [5.5, "the suburbs"], [7, "a dark sky"], [9.1, "binoculars"]];

export async function showSettings() {
  const page = document.getElementById("settings");
  page.innerHTML = `
    <header>
      <div class="eyebrow">Settings</div>
      <h1>What the Sky tab shows</h1>
    </header>

    <section class="setting">
      <div class="setting-head"><label for="set-mag">Faintest stars</label><output id="out-mag"></output></div>
      <input id="set-mag" type="range" min="1" max="9" step="0.5">
      <p class="note" id="note-mag"></p>
    </section>

    <section class="setting">
      <div class="setting-head"><label for="set-dist">Distance</label><output id="out-dist"></output></div>
      <input id="set-dist" type="range" min="0" max="${DISTANCES.length - 1}" step="1">
      <p class="note">Hide stars and galaxies farther away than this, to see which stars are our neighbours. Planets are always shown.</p>
    </section>

    <section class="setting toggles">
      ${toggle("constellations", "Constellation lines and names")}
      ${toggle("deepSky", "Galaxies, nebulae and star clusters")}
      ${toggle("planets", "Planets, the Moon and the Sun")}
      ${toggle("camera", "Camera picture behind the stars")}
    </section>

    <section class="setting">
      <div class="setting-head"><label for="set-tweak">Compass fine-tune</label><output id="out-tweak"></output></div>
      <input id="set-tweak" type="range" min="-30" max="30" step="1">
      <p class="note">Phone compasses can be off by a few degrees, especially indoors or near metal. If the labels sit to
         the side of the real stars or the Moon, slide this until they line up. Waving the phone in a figure-of-eight
         also helps the compass. <span id="note-place"></span></p>
    </section>

    <button class="secondary" id="set-reset">Reset to defaults</button>`;

  const cat = await loadCatalog();
  const S = cat.stars;
  const mag = document.getElementById("set-mag"), dist = document.getElementById("set-dist"), tweak = document.getElementById("set-tweak");
  mag.value = prefs.magLimit; dist.value = Math.max(0, DISTANCES.indexOf(prefs.maxDistLy || 0)); tweak.value = prefs.headingTweak || 0;

  // How many stars would be shown with the current limits.
  const countStars = () => {
    let n = 0;
    for (let i = 0; i < S.v.length && S.v[i] <= prefs.magLimit; i++) {
      const ly = distanceLy(S.plx[i]);
      if (!prefs.maxDistLy || (ly != null && ly <= prefs.maxDistLy)) n++;
    }
    return n;
  };
  const update = () => {
    const where = PLACES.find(([m]) => prefs.magLimit <= m)[1];
    document.getElementById("out-mag").textContent = `magnitude ${fmt(prefs.magLimit, 1)}`;
    document.getElementById("note-mag").textContent =
      `About what you can see in ${where}. ${fmt(countStars())} stars shown. Brighter stars have smaller numbers.`;
    document.getElementById("out-dist").textContent = prefs.maxDistLy ? `closer than ${fmt(prefs.maxDistLy)} light-years` : "no limit";
    document.getElementById("out-tweak").textContent = `${prefs.headingTweak > 0 ? "+" : ""}${prefs.headingTweak || 0}°`;
    document.getElementById("note-place").textContent = place.source === "gps"
      ? `Already corrected for your location by ${fmt(Math.abs(compassCorrection()), 1)}° (magnetic north vs true north).` : "";
    for (const k of ["constellations", "deepSky", "planets", "camera"]) document.getElementById(`set-${k}`).checked = !!prefs[k];
  };
  mag.addEventListener("input", () => { setPref("magLimit", +mag.value); update(); });
  dist.addEventListener("input", () => { setPref("maxDistLy", DISTANCES[+dist.value]); update(); });
  tweak.addEventListener("input", () => { setPref("headingTweak", +tweak.value); update(); });
  for (const k of ["constellations", "deepSky", "planets", "camera"])
    document.getElementById(`set-${k}`).addEventListener("change", e => { setPref(k, e.target.checked); update(); });
  document.getElementById("set-reset").addEventListener("click", () => {
    const defaults = { magLimit: 5, maxDistLy: 0, constellations: true, deepSky: true, planets: true, camera: true, headingTweak: 0 };
    for (const [k, v] of Object.entries(defaults)) setPref(k, v);
    mag.value = 5; dist.value = 0; tweak.value = 0; update();
  });
  addEventListener("hashchange", () => { if (location.hash === "#settings") update(); });
  update();
}

function toggle(key, text) {
  return `<label class="toggle" for="set-${key}"><span>${text}</span><input type="checkbox" id="set-${key}" role="switch"><i aria-hidden="true"></i></label>`;
}
