// The Learn tab: what the numbers in the app mean, with two charts made from the app's own star data.
//   1. The magnitude scale: what "magnitude 5" or "magnitude 9" looks like in practice.
//   2. Brightness vs distance: how bright each star looks from Earth against how far away it is.
//   3. HR diagram: each star's colour against how bright it really is (its absolute magnitude).
// Tap any dot in a chart to see which star it is.
import { loadCatalog, distanceLy, absoluteMag, timesSun, starName, tintRGB, tintCSS, fmt, fmtLy } from "./catalog.js";

// A few well-known stars to label, picked so their names do not overlap on a phone screen.
const LABELS_BD = ["Sirius", "Rigel Kentaurus", "Canopus", "Deneb", "Polaris"];
const LABELS_HR = ["Sirius", "Deneb", "Betelgeuse", "Arcturus", "Polaris"];

export async function showLearn() {
  const page = document.getElementById("learn");
  page.innerHTML = `
    <header>
      <div class="eyebrow">Learn</div>
      <h1>Reading the sky</h1>
      <p class="lede">The words and numbers the app uses, and two charts of the 130,000 stars it knows about.</p>
    </header>

    <section>
      <h2>The magnitude scale</h2>
      <p>Astronomers measure brightness in <b>magnitudes</b>. Smaller numbers are brighter, and each step of 1 is about
         2.5 times fainter; a step of 5 is exactly 100 times fainter. The Sky tab shows stars down to magnitude 5 at first,
         about what you can see from the suburbs. You can go down to 9, the limit for binoculars, in Settings.</p>
      <div class="chart-card"><div class="magscale" id="magscale"></div></div>
      <p class="note">Brighter than this scale: Venus at its brightest is about −4.6, the full Moon about −12.7, the Sun −26.7.</p>
    </section>

    <section>
      <h2>How bright a star looks vs how far away it is</h2>
      <p>Each dot is a star, in roughly the colour it shines. Stars that look bright are not always close:
         Deneb looks almost as bright as nearby stars but is about 1,400 light-years away, because it really is
         enormously bright. The lines show the faintest stars you can see in different places.</p>
      <div class="chart-card">
        <canvas id="chart-bd" aria-label="Scatter chart: apparent magnitude against distance for every star brighter than magnitude 9"></canvas>
        <div class="readout" id="readout-bd"><span class="note">Tap a dot to see which star it is.</span></div>
      </div>
    </section>

    <section>
      <h2>The HR diagram</h2>
      <p>Here each star is placed by its colour and its <b>absolute magnitude</b>: how bright it would look if every star
         were the same distance away (10 parsecs, or 32.6 light-years). That shows what stars are really like.
         Most lie on the <b>main sequence</b>, where stars spend most of their lives; <b>giants</b> and
         <b>supergiants</b> are stars near the end of their lives that have swollen up (supergiants are heavy stars
         that burn out fast, so they can be only a few million years old). Only stars within 1,630 light-years are shown,
         where distances are reliable.</p>
      <div class="chart-card">
        <canvas id="chart-hr" aria-label="HR diagram: colour against absolute magnitude for stars within 1,630 light-years"></canvas>
        <div class="readout" id="readout-hr"><span class="note">Tap a dot to see which star it is.</span></div>
      </div>
      <p class="note">Why so few small red stars? They are by far the most common stars, but they are so dim that only
         the nearest ones are brighter than magnitude 9. That is why the app's list of stars leans towards bright ones.</p>
    </section>

    <section>
      <h2>Glossary</h2>
      <div class="glossary" id="glossary"></div>
    </section>

    <section class="credits">
      <h2>Where the data comes from</h2>
      <ul>
        <li>Stars, names, and galaxies and nebulae: SIMBAD (Wenger et al. 2000), CDS, Strasbourg, via its mirror at the CfA.</li>
        <li>Star distances: mostly ESA's Gaia satellite, Data Release 3 (Gaia Collaboration, Vallenari et al. 2023).</li>
        <li>Constellation lines: <a href="https://github.com/ofrohn/d3-celestial">d3-celestial</a> by Olaf Frohn (BSD 3-clause licence).</li>
      </ul>
    </section>`;

  drawMagnitudeScale();
  fillGlossary();

  let cat;
  try { cat = await loadCatalog(); }
  catch (err) {
    for (const id of ["readout-bd", "readout-hr"]) document.getElementById(id).textContent = `Could not load the star data (${err.message}).`;
    return;
  }
  const S = cat.stars;
  const N = S.v.length;
  const byName = Object.fromEntries(S.name.map((n, i) => [n, i]).filter(([n]) => n));

  // ---- chart 1: brightness (apparent magnitude) vs distance
  const bd = [];
  for (let i = 0; i < N; i++) {
    const ly = distanceLy(S.plx[i]);
    if (ly && ly < 12000) bd.push({ i, x: Math.log10(ly), y: S.v[i] });
  }
  scatterChart({
    canvas: document.getElementById("chart-bd"), readout: document.getElementById("readout-bd"), S, points: bd,
    x: { min: 0.3, max: 4.1, ticks: [[0.30103, "2"], [1, "10"], [2, "100"], [3, "1,000"], [4, "10,000"]], label: "Distance (light-years, each step ×10)" },
    y: { min: -2, max: 9.5, ticks: [-1, 1, 3, 5, 7, 9].map(v => [v, String(v)]), label: "Magnitude (brighter ↑)" },
    lines: [[3, "City"], [5, "Suburbs (app default)"], [6, "Dark sky"], [9, "Binoculars"]],
    labels: LABELS_BD.map(n => byName[n]).filter(i => i != null),
  });

  // ---- chart 2: HR diagram (colour vs absolute magnitude), stars within 500 parsecs (1,630 ly)
  const hr = [];
  for (let i = 0; i < N; i++) {
    if (S.bv[i] == null || !(S.plx[i] > 2)) continue;
    hr.push({ i, x: S.bv[i], y: absoluteMag(S.v[i], S.plx[i]) });
  }
  scatterChart({
    canvas: document.getElementById("chart-hr"), readout: document.getElementById("readout-hr"), S, points: hr,
    x: { min: -0.4, max: 2.1, ticks: [0, 0.5, 1, 1.5, 2].map(v => [v, String(v)]), label: "Colour B − V (blue ← → red)" },
    y: { min: -8, max: 12, ticks: [-6, -3, 0, 3, 6, 9, 12].map(v => [v, String(v)]), label: "Absolute magnitude (brighter ↑)" },
    labels: LABELS_HR.map(n => byName[n]).filter(i => i != null && hr.some(p => p.i === i)),
    regions: [[1.0, -7.2, "Supergiants"], [1.8, -2.6, "Giants"], [1.15, 7.6, "Main sequence"]],
    sun: [0.65, 4.83],
  });
}

// ------------------------------------------------------------------------------------------------
// A scatter chart on a canvas: thousands of dots, reference lines, a few labelled stars, tap to identify.
function scatterChart({ canvas, readout, S, points, x, y, lines = [], labels = [], regions = [], sun = null }) {
  const M = { l: 38, r: 10, t: 10, b: 38 };          // margins in pixels
  let W, H, selected = -1;
  const px = v => M.l + (v - x.min) / (x.max - x.min) * (W - M.l - M.r);
  const py = v => M.t + (v - y.min) / (y.max - y.min) * (H - M.t - M.b);    // y.min (bright) at the top
  const colours = points.map(p => tintRGB(S.bv[p.i]));

  function draw() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    W = canvas.clientWidth; H = Math.round(Math.min(Math.max(W * 0.95, 300), 460));
    canvas.style.height = H + "px"; canvas.width = W * dpr; canvas.height = H * dpr;
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = "11px Inter, system-ui, sans-serif";

    // grid and axes
    ctx.strokeStyle = "#1b2538"; ctx.fillStyle = "#9aa6ba"; ctx.lineWidth = 1;
    ctx.textAlign = "center";
    for (const [v, t] of x.ticks) { ctx.beginPath(); ctx.moveTo(px(v), M.t); ctx.lineTo(px(v), H - M.b); ctx.stroke(); ctx.fillText(t, px(v), H - M.b + 14); }
    ctx.textAlign = "right";
    for (const [v, t] of y.ticks) { ctx.beginPath(); ctx.moveTo(M.l, py(v)); ctx.lineTo(W - M.r, py(v)); ctx.stroke(); ctx.fillText(t, M.l - 6, py(v) + 4); }
    ctx.textAlign = "center"; ctx.fillText(x.label, M.l + (W - M.l - M.r) / 2, H - 6);
    ctx.save(); ctx.translate(11, M.t + (H - M.t - M.b) / 2); ctx.rotate(-Math.PI / 2); ctx.fillText(y.label, 0, 0); ctx.restore();

    ctx.save(); ctx.beginPath(); ctx.rect(M.l, M.t, W - M.l - M.r, H - M.t - M.b); ctx.clip();
    // the stars
    const s = W < 500 ? 1.3 : 1.6;
    for (let k = 0; k < points.length; k++) {
      const c = colours[k];
      ctx.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},0.42)`;
      ctx.fillRect(px(points[k].x) - s / 2, py(points[k].y) - s / 2, s, s);
    }
    // reference lines (faintest star visible in different places)
    for (const [v, t] of lines) {
      ctx.strokeStyle = "rgba(127,212,255,0.55)"; ctx.lineWidth = 1; ctx.setLineDash([5, 4]);
      ctx.beginPath(); ctx.moveTo(M.l, py(v)); ctx.lineTo(W - M.r, py(v)); ctx.stroke(); ctx.setLineDash([]);
      ctx.textAlign = "right"; haloText(ctx, t, W - M.r - 4, py(v) - 4, "#7fd4ff");
    }
    // region names
    ctx.font = "600 12px Inter, system-ui, sans-serif"; ctx.textAlign = "center";
    for (const [rx, ry, t] of regions) haloText(ctx, t, px(rx), py(ry), "#c9d3e6");
    // famous stars
    ctx.font = "11px Inter, system-ui, sans-serif";
    for (const i of labels) {
      const p = points.find(q => q.i === i); if (!p) continue;
      ctx.strokeStyle = "#e6ebf5"; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(px(p.x), py(p.y), 3.5, 0, 7); ctx.stroke();
      const text = S.name[i] === "Rigel Kentaurus" ? "α Centauri" : S.name[i];
      const fitsRight = px(p.x) + 8 + ctx.measureText(text).width < W - M.r;     // otherwise put it on the left
      ctx.textAlign = fitsRight ? "left" : "right";
      haloText(ctx, text, px(p.x) + (fitsRight ? 6 : -6), py(p.y) + 4, "#e6ebf5");
    }
    // the Sun (not in the data: it is not a dot in our sky like the others)
    if (sun) {
      ctx.strokeStyle = "#ffc94d"; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(px(sun[0]), py(sun[1]), 5, 0, 7); ctx.stroke();
      ctx.textAlign = "right"; haloText(ctx, "Sun", px(sun[0]) - 8, py(sun[1]) + 4, "#ffc94d");
    }
    // the tapped star
    if (selected >= 0) {
      const p = points[selected];
      ctx.strokeStyle = "#7fd4ff"; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(px(p.x), py(p.y), 8, 0, 7); ctx.stroke();
    }
    ctx.restore();
  }

  // Tap or click: pick the nearest dot within 16 pixels and describe it below the chart.
  canvas.addEventListener("click", e => {
    const r = canvas.getBoundingClientRect(), cx = e.clientX - r.left, cy = e.clientY - r.top;
    let best = -1, bestD = 16;
    for (let k = 0; k < points.length; k++) {
      const d = Math.hypot(px(points[k].x) - cx, py(points[k].y) - cy);
      if (d < bestD) { bestD = d; best = k; }
    }
    selected = best; draw();
    if (best < 0) return;
    const i = points[best].i, ly = distanceLy(S.plx[i]), abs = absoluteMag(S.v[i], S.plx[i]);
    const dot = `<span class="dot" style="color:${tintCSS(S.bv[i])};background:${tintCSS(S.bv[i])}"></span>`;
    readout.innerHTML = `${dot}<span><b></b><br><span class="num">mag ${fmt(S.v[i], 1)}</span> · ${fmtLy(ly)}` +
      (abs != null ? ` · ≈ ${fmtTimes(timesSun(abs))} the Sun's light` : "") + `</span>`;
    readout.querySelector("b").textContent = starName(S, i);          // names are data: set as text, not HTML
  });
  addEventListener("resize", draw);
  draw();
}
// Text with a dark outline, so it stays readable on top of thousands of dots.
function haloText(ctx, text, x, y, colour) {
  ctx.lineWidth = 3.5; ctx.strokeStyle = "#0f1626"; ctx.lineJoin = "round";
  ctx.strokeText(text, x, y); ctx.fillStyle = colour; ctx.fillText(text, x, y);
}
function fmtTimes(x) { return x >= 10 ? `${fmt(x)}×` : x >= 0.1 ? `${fmt(x, 1)}×` : `${x.toPrecision(1)}×`; }

// ------------------------------------------------------------------------------------------------
function drawMagnitudeScale() {
  const box = document.getElementById("magscale");
  const lo = -2, hi = 9.5, at = m => `${(m - lo) / (hi - lo) * 100}%`;
  const dotSize = m => Math.max(3, 18 - 1.6 * (m - lo));
  const examples = [[-1.46, "Sirius"], [2.0, "Polaris"], [5.7, "Uranus"], [7.8, "Neptune"]];
  const limits = [[3, "City"], [5, "Suburbs"], [6.5, "Dark sky"], [9, "Binoculars"]];
  let html = `<div class="axis"></div>`;
  for (let m = -1; m <= 9; m += 2) html += `<div class="tick" style="left:${at(m)}"><i></i><span>${m}</span></div>`;
  for (const [m, t] of examples) html += `<div class="star" style="left:${at(m)}"><i style="width:${dotSize(m)}px;height:${dotSize(m)}px"></i><span>${t}</span></div>`;
  limits.forEach(([m, t], k) => {   // alternate heights so neighbouring labels never overlap
    html += `<div class="limit${k % 2 ? " low" : ""}" style="left:${at(m)}">${t} ≈ ${m}</div>`;
  });
  box.innerHTML = html;
}

function fillGlossary() {
  const terms = [
    ["Apparent magnitude", "How bright something looks from Earth. Smaller numbers are brighter; very bright objects have negative magnitudes. This is the brightness the Sky tab uses."],
    ["Absolute magnitude", "How bright a star would look from a standard distance of 10 parsecs (32.6 light-years). It tells you how much light a star really gives out, so it is used for the HR diagram."],
    ["Light-year", "The distance light travels in a year: about 9.5 trillion kilometres. Sirius is 8.6 light-years away, so the light you see left it 8.6 years ago."],
    ["Parsec", "Astronomers' unit of distance: 3.26 light-years. It comes from parallax: a star 1 parsec away shifts by 1 arcsecond as Earth goes round the Sun."],
    ["Parallax", "The small back-and-forth shift of a nearby star against faraway stars as Earth orbits the Sun. The smaller the shift, the farther the star. ESA's Gaia satellite measured it for over a billion stars."],
    ["Colour (B − V)", "How blue or red a star is, measured by comparing its brightness through a blue (B) and a visual (V) filter. Blue stars (B − V near 0) are hot; red ones (B − V above 1.5) are cool."],
    ["Constellation", "One of 88 official regions of the sky, often named after the pattern its bright stars make. The stars in a constellation are usually not close to each other in space."],
    ["Planet", "Planets orbit the Sun, so they move against the stars from night to night. The app calculates where they are for the current time."],
    ["Galaxy", "A huge system of billions of stars, like our own Milky Way. The Andromeda Galaxy is 2.5 million light-years away, yet on a dark night you can see it without binoculars."],
    ["Nebula", "A cloud of gas and dust in space. Some glow because new, hot stars inside them light them up, like the Orion Nebula."],
    ["Star cluster", "A group of stars born together. Open clusters (like the Pleiades) are loose and young; globular clusters are tight balls of very old stars."],
    ["Messier object", "One of 110 fuzzy objects listed by Charles Messier in the 1700s so comet hunters would not confuse them with comets. They are now favourite targets for binoculars."],
    ["Horizon, altitude and azimuth", "Altitude is how high above the horizon something is (0° on the horizon, 90° straight up). Azimuth is its compass direction (0° north, 90° east). The app uses these to tell you where to point."],
  ];
  const box = document.getElementById("glossary");
  for (const [term, text] of terms) {
    const d = document.createElement("details");
    const s = document.createElement("summary"); s.textContent = term;
    const p = document.createElement("p"); p.textContent = text;
    d.append(s, p); box.appendChild(d);
  }
}
