// The viewer's settings, saved on their phone (in the browser's local storage) so they stay next time.
// The Settings tab (step 4) will change them; the Sky tab reads them and redraws when they change.
const DEFAULTS = {
  magLimit: 5,            // faintest star shown (apparent magnitude); 5 is about the limit in the suburbs
  maxDistLy: 0,           // only show stars and galaxies closer than this many light-years (0 = no limit)
  constellations: true,   // constellation lines and names
  deepSky: true,          // galaxies, nebulae and clusters (Messier objects)
  planets: true,          // planets, the Moon and the Sun
  camera: true,           // camera picture behind the stars
  headingTweak: 0,        // extra compass correction in degrees, if the phone's compass is a little off
};
const KEY = "sky-pointer-prefs";
const listeners = new Set();

function load() {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; }
  catch { return { ...DEFAULTS }; }          // private browsing or blocked storage: just use the defaults
}
export const prefs = load();

export function setPref(name, value) {
  prefs[name] = value;
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* not saved, still works this time */ }
  for (const fn of listeners) fn(name, value);
}
export function onPrefChange(fn) { listeners.add(fn); }
