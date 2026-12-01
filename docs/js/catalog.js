// Loads the data files in catalog/ (written by prototypes/sky_build_data.py) once, and offers
// small helpers that every tab uses.
let loading = null;

export function loadCatalog() {
  if (!loading) {
    const get = f => fetch(`catalog/${f}`).then(r => {
      if (!r.ok) throw new Error(`catalog/${f} returned HTTP ${r.status}`);
      return r.json();
    });
    loading = Promise.all([get("stars.json"), get("deep_sky.json"), get("constellations.json")])
      .then(([stars, deep, constellations]) => ({ stars, deep: deep.objects, constellations: constellations.constellations }));
  }
  return loading;
}

// Distance in light-years from parallax (milliarcseconds). 1 parsec = 3.2616 light-years.
export const distanceLy = plx => (plx && plx > 0 ? (1000 / plx) * 3.2616 : null);

// Absolute magnitude: how bright the star would look from a standard distance of 10 parsecs.
export const absoluteMag = (v, plx) => (plx && plx > 0 ? v + 5 * Math.log10(plx / 100) : null);

// "Sun-like" comparison: the Sun's absolute visual magnitude is 4.83.
export const timesSun = absMag => Math.pow(10, -0.4 * (absMag - 4.83));

// SIMBAD writes "* alf CMa" for α CMa (alpha in Canis Major), "V* AX Mic" for a variable star, and so on.
const GREEK = { alf: "α", bet: "β", gam: "γ", del: "δ", eps: "ε", zet: "ζ", eta: "η", tet: "θ", iot: "ι", kap: "κ", lam: "λ",
  "mu.": "μ", "nu.": "ν", ksi: "ξ", omi: "ο", "pi.": "π", rho: "ρ", sig: "σ", tau: "τ", ups: "υ", phi: "φ", chi: "χ", psi: "ψ", ome: "ω" };
export function prettyId(id) {
  if (!id) return "";
  const s = id.replace(/^NAME /, "").replace(/^(\*\*|\*|V\*) /, "");
  return s.replace(/^(alf|bet|gam|del|eps|zet|eta|tet|iot|kap|lam|mu\.|nu\.|ksi|omi|pi\.|rho|sig|tau|ups|phi|chi|psi|ome)(0?(\d))?(?= )/,
    (m, g, _, n) => GREEK[g] + (n || ""));
}
export const starName = (S, i) => S.name[i] || prettyId(S.id[i]);

// Roughly what colour a star with this B - V colour looks (blue-white hot stars to orange-red cool ones).
const TINTS = [[-0.35, [155, 176, 255]], [0, [170, 191, 255]], [0.3, [213, 224, 255]], [0.5, [246, 244, 255]],
               [0.65, [255, 244, 230]], [0.9, [255, 214, 165]], [1.2, [255, 187, 115]], [1.5, [255, 157, 85]],
               [2.0, [255, 128, 64]]];
export function tintRGB(bv) {
  const c = bv == null ? 0.6 : bv;
  if (c <= TINTS[0][0]) return TINTS[0][1];
  for (let k = 1; k < TINTS.length; k++) if (c <= TINTS[k][0]) {
    const [c0, a] = TINTS[k - 1], [c1, b] = TINTS[k], t = (c - c0) / (c1 - c0);
    return a.map((v, j) => Math.round(v + (b[j] - v) * t));
  }
  return TINTS[TINTS.length - 1][1];
}
export const tintCSS = bv => `rgb(${tintRGB(bv).join(",")})`;

export const fmt = (v, d = 0) => v.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
export function fmtLy(ly) {
  if (ly == null) return "unknown distance";
  if (ly >= 1e6) return `${fmt(ly / 1e6, 1)} million light-years`;
  return `${fmt(ly, ly < 10 ? 1 : 0)} light-years`;
}
