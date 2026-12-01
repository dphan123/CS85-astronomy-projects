// Sky Pointer: switches between the four tabs and starts each tab the first time it is opened.
// The tab in the address (#sky, #find, #learn, #settings) decides which one is showing,
// so the phone's back button and bookmarks work.
import { showLearn } from "./learn.js";
import { showSky } from "./sky.js";
import { showFind } from "./find.js";
import { showSettings } from "./settings.js";

const TABS = ["sky", "find", "learn", "settings"];
const started = new Set();
const starters = { sky: showSky, find: showFind, learn: showLearn, settings: showSettings };

function openTab() {
  const name = TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "sky";
  for (const t of TABS) {
    document.getElementById(`tab-${t}`).hidden = t !== name;
    const link = document.querySelector(`.tabbar [data-tab="${t}"]`);
    if (t === name) link.setAttribute("aria-current", "page"); else link.removeAttribute("aria-current");
  }
  if (!started.has(name) && starters[name]) { started.add(name); starters[name](); }
}
addEventListener("hashchange", openTab);
openTab();
