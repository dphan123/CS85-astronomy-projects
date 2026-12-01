// The Sky tab: point your phone at the sky and see what is there.
//
// How it works, in four steps that repeat:
//   1. Your location (GPS) and the clock tell us where every star, planet and galaxy is in your sky
//      (sky-math.js does the astronomy).
//   2. The phone's compass and tilt sensors tell us which way the camera is pointing.
//   3. three.js draws everything as if the camera were looking at the real sky, on top of the camera picture.
//   4. Tap something to see what it is.
// If the phone has no motion sensors (or you say no), you can drag the sky with your finger instead.
import { THREE, raDecToVector, catalogToLocal, solarSystem, nextRise, altAz, compassWord, phoneQuaternion } from "./sky-math.js";
import { loadCatalog, distanceLy, starName, prettyId, tintRGB, fmt, fmtLy } from "./catalog.js";
import { prefs, onPrefChange } from "./prefs.js";

const DEFAULT_PLACE = { lat: 42.3770, lon: -71.1167, label: "Cambridge, MA" };   // used if location is not shared
const R = 100;                       // everything is drawn on a big sphere of this radius around you
const DEG = Math.PI / 180;

let el;                              // page elements
let renderer, scene, camera, skyGroup, localGroup;
let stars, starMat, planetPts, planetMat, sunMoon, messierPts, constLines, ground, horizonLine;
let cat, solar = [];
const place = { ...DEFAULT_PLACE, source: "default" };
let declination = 0;                 // degrees: how far magnetic north is from true north here
let mode = "start";                  // "start" | "sensor" | "drag"
let lastSensorTime = 0;
let iosHeadingOffset = null;         // iPhone: turns Safari's relative alpha into a compass bearing
const targetQ = new THREE.Quaternion(), smoothQ = new THREE.Quaternion();
const drag = { az: 180, alt: 30 };   // drag mode: where you are looking (start facing south, 30° up)
let selected = null;                 // what the card is showing
let running = false;

// ======================================================================================================== start
export async function showSky() {
  const tab = document.getElementById("tab-sky");
  tab.innerHTML = `
    <div class="sky">
      <video id="sky-video" playsinline muted autoplay hidden></video>
      <canvas id="sky-canvas" aria-label="The sky in the direction your phone is pointing"></canvas>
      <div id="sky-labels" class="sky-labels"></div>
      <div class="reticle" aria-hidden="true"></div>
      <div class="sky-status" id="sky-status"></div>
      <div class="sky-pointing" id="sky-pointing"></div>
      <section class="sky-card" id="sky-card" hidden aria-live="polite">
        <header><span class="dot" id="card-dot"></span><div><h2 id="card-title"></h2><div class="sub" id="card-sub"></div></div>
          <button class="close" id="card-close" aria-label="Close">×</button></header>
        <dl id="card-facts"></dl>
        <p class="warn" id="card-warn" hidden></p>
      </section>
      <div class="sky-start" id="sky-start">
        <div class="start-box">
          <div class="eyebrow">Sky Pointer</div>
          <h1>Point your phone at the sky</h1>
          <p>The app uses your location, the time and your phone's compass to show which stars, planets and
             galaxies are in front of you, even in daylight, under city lights, or through a ceiling.</p>
          <p class="safety">Watch where you walk while you look through the phone.</p>
          <button class="primary" id="sky-go">Start</button>
          <button class="link" id="sky-drag">Look around without sensors</button>
          <p class="small">Your phone will ask to use motion sensors, the camera and your location.
             Nothing leaves your phone.</p>
        </div>
      </div>
    </div>`;
  el = id => document.getElementById(id);
  setupScene();
  el("sky-go").addEventListener("click", startWithSensors);
  el("sky-drag").addEventListener("click", () => begin("drag"));
  el("card-close").addEventListener("click", closeCard);
  addEventListener("hashchange", () => (location.hash === "#sky" || location.hash === "" ? resume() : pause()));
  onPrefChange(applyPrefs);

  try { cat = await loadCatalog(); }
  catch (err) { status(`Could not load the star data (${err.message}).`, "warn"); return; }
  buildCatalogObjects();
  applyPrefs();
  updateSkyRotation();
  running = true; requestAnimationFrame(frame);
}

// Everything that needs a permission is started straight from the tap on "Start": iPhones only allow that.
function startWithSensors() {
  let askMotion = Promise.resolve("granted");
  if (typeof DeviceOrientationEvent !== "undefined" && typeof DeviceOrientationEvent.requestPermission === "function") {
    askMotion = DeviceOrientationEvent.requestPermission().catch(() => "denied");          // iPhone: shows the prompt
  }
  if (prefs.camera) startCamera();
  askMotion.then(answer => {
    if (answer !== "granted") { begin("drag", "Motion sensors were not allowed, so drag the sky with your finger."); return; }
    addEventListener("deviceorientationabsolute", e => onOrientation(e, true));         // Android: compass bearing
    addEventListener("deviceorientation", e => onOrientation(e, false));               // iPhone (and others)
    begin("sensor");
    // No readings after 2.5 seconds: this device has no motion sensors (e.g. a laptop), so fall back to dragging.
    setTimeout(() => { if (mode === "sensor" && !lastSensorTime) begin("drag", "No motion sensors found, so drag the sky with your finger."); }, 2500);
  });
  findLocation();
}

function begin(newMode, message) {
  mode = newMode;
  el("sky-start").hidden = true;
  if (newMode === "drag") {
    el("sky-canvas").classList.add("draggable");
    if (message) status(message, "warn", 6000);
    if (place.source === "default") findLocation();
  }
}

// ======================================================================================================== location
function findLocation() {
  if (!navigator.geolocation) { useDefaultPlace("Location is not available"); return; }
  navigator.geolocation.getCurrentPosition(pos => {
    place.lat = pos.coords.latitude; place.lon = pos.coords.longitude; place.source = "gps";
    status(`Location found (${fmt(Math.abs(place.lat), 1)}°${place.lat >= 0 ? "N" : "S"}, ${fmt(Math.abs(place.lon), 1)}°${place.lon >= 0 ? "E" : "W"}).`, "ok", 3500);
    setDeclination(); updateSkyRotation(); updateSolarSystem();
  }, () => useDefaultPlace("Location was not shared"), { enableHighAccuracy: false, timeout: 12000, maximumAge: 600000 });
}
function useDefaultPlace(why) {
  Object.assign(place, DEFAULT_PLACE, { source: "default" });
  status(`${why}: showing the sky from ${DEFAULT_PLACE.label}.`, "warn", 7000);
  setDeclination(); updateSkyRotation(); updateSolarSystem();
}
// Compass correction from the World Magnetic Model 2025 (geomagnetism package, Apache-2.0 licence).
async function setDeclination() {
  try {
    const geomagnetism = (await import("https://cdn.jsdelivr.net/npm/geomagnetism@0.2.0/+esm")).default;
    declination = geomagnetism.model(new Date()).point([place.lat, place.lon]).decl;
  } catch { declination = 0; status("Could not load the compass correction; directions may be off by a few degrees.", "warn", 6000); }
}

// ======================================================================================================== camera
async function startCamera() {
  const video = el("sky-video");
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
    video.srcObject = stream; video.hidden = false;
    video.addEventListener("loadedmetadata", fitFieldOfView, { once: true });
    renderer.setClearColor(0x000000, 0);
  } catch {
    status("Camera not available, so the sky is shown on a dark background.", "warn", 5000);
  }
}
function stopCamera() {
  const video = el("sky-video");
  if (video.srcObject) { video.srcObject.getTracks().forEach(t => t.stop()); video.srcObject = null; }
  video.hidden = true; renderer.setClearColor(0x05070d, 1); fitFieldOfView();
}
// Make the drawn sky match the camera picture. Phone main cameras see about 67° along the long side of the
// picture; the picture is stretched to fill the screen, so we work out how much of it is visible.
function fitFieldOfView() {
  const W = innerWidth, H = innerHeight, video = el("sky-video");
  let vfov = 60;
  if (!video.hidden && video.videoWidth) {
    const w = video.videoWidth, h = video.videoHeight;
    const focal = (Math.max(w, h) / 2) / Math.tan(67 / 2 * DEG);       // camera focal length in picture pixels
    const scale = Math.max(W / w, H / h);                                // the picture covers the whole screen
    vfov = 2 * Math.atan((H / scale / 2) / focal) / DEG;
  } else if (W > H) vfov = 45;
  camera.fov = vfov; camera.aspect = W / H; camera.updateProjectionMatrix();
}

// ======================================================================================================== sensors
function onOrientation(e, absolute) {
  if (e.alpha == null) return;
  if (!absolute && performance.now() - lastAbsoluteTime < 1000) return;   // prefer the compass-based reading
  if (absolute) lastAbsoluteTime = performance.now();
  let alpha = e.alpha;
  if (!absolute) {
    if (typeof e.webkitCompassHeading !== "number") return;              // no compass bearing: can't place the sky
    // iPhone: alpha starts from an arbitrary direction; webkitCompassHeading is the bearing (clockwise from north).
    // Keep a smoothed offset between the two, so the view turns smoothly but stays tied to north.
    const offset = (360 - e.webkitCompassHeading) - e.alpha;
    iosHeadingOffset = iosHeadingOffset == null ? offset : blendAngles(iosHeadingOffset, offset, 0.1);
    alpha = e.alpha + iosHeadingOffset;
  }
  // The compass finds magnetic north; turn that into true north, plus any extra correction from Settings.
  alpha = alpha - declination - (prefs.headingTweak || 0);
  const screenAngle = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
  phoneQuaternion(alpha, e.beta, e.gamma, screenAngle, targetQ);
  if (!lastSensorTime) smoothQ.copy(targetQ);
  lastSensorTime = performance.now();
}
let lastAbsoluteTime = -1e9;
function blendAngles(a, b, k) { const d = ((b - a + 540) % 360) - 180; return a + d * k; }

// Drag mode: move your finger to look around.
function setupDrag() {
  const c = el("sky-canvas");
  let start = null;
  c.addEventListener("pointerdown", e => { start = { x: e.clientX, y: e.clientY, az: drag.az, alt: drag.alt, moved: 0 }; c.setPointerCapture(e.pointerId); });
  c.addEventListener("pointermove", e => {
    if (!start) return;
    const k = camera.fov / innerHeight;                          // degrees per pixel
    start.moved = Math.max(start.moved, Math.hypot(e.clientX - start.x, e.clientY - start.y));
    if (mode !== "drag") return;
    drag.az = (start.az - (e.clientX - start.x) * k + 360) % 360;
    drag.alt = Math.max(-89, Math.min(89, start.alt + (e.clientY - start.y) * k));
  });
  c.addEventListener("pointerup", e => {
    if (start && start.moved < 8) tapAt(e.clientX, e.clientY);  // a tap, not a drag
    start = null;
  });
}

// ======================================================================================================== drawing
function setupScene() {
  const canvas = el("sky-canvas");
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setClearColor(0x05070d, 1);
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
  camera.up.set(0, 0, 1);                                        // "up" is straight up (z)
  skyGroup = new THREE.Group(); skyGroup.matrixAutoUpdate = false; // turned by the Earth's rotation every second
  localGroup = new THREE.Group();                                 // fixed to the ground: horizon, compass points
  scene.add(skyGroup, localGroup);

  // The ground: a dark half-sphere below the horizon, so you can tell what is below your feet.
  const half = new THREE.SphereGeometry(R * 0.98, 48, 16, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
  ground = new THREE.Mesh(half, new THREE.MeshBasicMaterial({ color: 0x2a1d10, transparent: true, opacity: 0.5, side: THREE.BackSide, depthWrite: false }));
  ground.rotation.x = Math.PI / 2;                               // the sphere's poles are on y; ours are on z
  ground.renderOrder = 5;
  const pts = []; for (let a = 0; a <= 180; a++) pts.push(new THREE.Vector3(Math.cos(a / 90 * Math.PI) * R * 0.97, Math.sin(a / 90 * Math.PI) * R * 0.97, 0));
  horizonLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x7fe0b0, transparent: true, opacity: 0.8 }));
  localGroup.add(ground, horizonLine);

  addEventListener("resize", () => { renderer.setSize(innerWidth, innerHeight, false); fitFieldOfView(); });
  renderer.setSize(innerWidth, innerHeight, false); fitFieldOfView();
  setupDrag();
}

// Soft round dots for stars and planets. Size and brightness follow the magnitude; fainter than the limit is hidden.
const DOT_VERTEX = `
  attribute float mag; attribute vec3 tint;
  uniform float uMagLimit; uniform float uPx; uniform float uScale; uniform float uMinSize;
  varying vec3 vTint; varying float vAlpha;
  void main() {
    if (mag > uMagLimit) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = max(clamp(7.5 - 1.05 * mag, 1.8, 14.0) * uScale, uMinSize) * uPx;
    vTint = tint; vAlpha = clamp(1.15 - 0.08 * mag, 0.5, 1.0);
  }`;
const DOT_FRAGMENT = `
  varying vec3 vTint; varying float vAlpha;
  void main() {
    float r = length(gl_PointCoord - 0.5); if (r > 0.5) discard;
    float core = smoothstep(0.5, 0.0, r);
    gl_FragColor = vec4(vTint * (0.6 + 0.6 * core), vAlpha * min(1.0, core * 1.6));
  }`;
function dotMaterial(minSize) {
  return new THREE.ShaderMaterial({
    vertexShader: DOT_VERTEX, fragmentShader: DOT_FRAGMENT, transparent: true, depthWrite: false, depthTest: false,
    uniforms: { uMagLimit: { value: 5 }, uPx: { value: renderer.getPixelRatio() }, uScale: { value: 1 }, uMinSize: { value: minSize } },
  });
}

function buildCatalogObjects() {
  const S = cat.stars, N = S.v.length;
  // Stars
  const pos = new Float32Array(N * 3), mag = new Float32Array(N), tint = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    const v = raDecToVector(S.ra[i], S.dec[i]);
    pos[3*i] = v[0] * R; pos[3*i+1] = v[1] * R; pos[3*i+2] = v[2] * R; mag[i] = S.v[i];
    const c = tintRGB(S.bv[i]); tint[3*i] = c[0] / 255; tint[3*i+1] = c[1] / 255; tint[3*i+2] = c[2] / 255;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("mag", new THREE.BufferAttribute(mag, 1));
  g.setAttribute("tint", new THREE.BufferAttribute(tint, 3));
  starMat = dotMaterial(0);
  stars = new THREE.Points(g, starMat); stars.frustumCulled = false; stars.renderOrder = 2;
  skyGroup.add(stars);

  // Constellation lines
  const seg = [];
  for (const c of cat.constellations) for (const line of c.lines) for (let k = 0; k + 1 < line.length; k++) {
    const a = raDecToVector(...line[k]), b = raDecToVector(...line[k + 1]);
    seg.push(a[0] * R, a[1] * R, a[2] * R, b[0] * R, b[1] * R, b[2] * R);
  }
  const lg = new THREE.BufferGeometry(); lg.setAttribute("position", new THREE.Float32BufferAttribute(seg, 3));
  constLines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x6f8fc9, transparent: true, opacity: 0.45, depthTest: false }));
  constLines.renderOrder = 1; skyGroup.add(constLines);

  // Messier objects: small rings
  const mp = [];
  for (const o of cat.deep) { const v = raDecToVector(o.ra, o.dec); mp.push(v[0] * R, v[1] * R, v[2] * R); }
  const mg = new THREE.BufferGeometry(); mg.setAttribute("position", new THREE.Float32BufferAttribute(mp, 3));
  messierPts = new THREE.Points(mg, new THREE.ShaderMaterial({
    transparent: true, depthTest: false, uniforms: { uPx: { value: renderer.getPixelRatio() } },
    vertexShader: `uniform float uPx; void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_PointSize = 13.0 * uPx; }`,
    fragmentShader: `void main(){ float r = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.44, r) * smoothstep(0.3, 0.37, r);
      if (a < 0.02) discard; gl_FragColor = vec4(0.82, 0.65, 1.0, 0.85 * a); }`,
  }));
  messierPts.frustumCulled = false; messierPts.renderOrder = 3; skyGroup.add(messierPts);

  // Planets (positions filled in by updateSolarSystem); the Sun and Moon are drawn bigger.
  const pg = new THREE.BufferGeometry();
  pg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(7 * 3), 3));
  pg.setAttribute("mag", new THREE.BufferAttribute(new Float32Array(7), 1));
  const pt = new Float32Array(7 * 3);
  [[0.75, 0.75, 0.7], [1, 0.97, 0.85], [1, 0.6, 0.45], [1, 0.9, 0.75], [0.98, 0.88, 0.65], [0.7, 0.9, 1], [0.55, 0.7, 1]]
    .forEach((c, k) => pt.set(c, 3 * k));                       // Mercury, Venus, Mars, Jupiter, Saturn, Uranus, Neptune
  pg.setAttribute("tint", new THREE.BufferAttribute(pt, 3));
  planetMat = dotMaterial(6);
  planetPts = new THREE.Points(pg, planetMat); planetPts.frustumCulled = false; planetPts.renderOrder = 4;
  const sg = new THREE.BufferGeometry();
  sg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(2 * 3), 3));
  sg.setAttribute("tint", new THREE.BufferAttribute(new Float32Array([1, 0.85, 0.35, 0.9, 0.9, 0.88]), 3));
  sunMoon = new THREE.Points(sg, new THREE.ShaderMaterial({
    transparent: true, depthTest: false, uniforms: { uPx: { value: renderer.getPixelRatio() } },
    vertexShader: `attribute vec3 tint; uniform float uPx; varying vec3 vTint;
      void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_PointSize = 26.0 * uPx; vTint = tint; }`,
    fragmentShader: `varying vec3 vTint; void main(){ float r = length(gl_PointCoord - 0.5); if (r > 0.5) discard;
      gl_FragColor = vec4(vTint, smoothstep(0.5, 0.38, r)); }`,
  }));
  sunMoon.frustumCulled = false; sunMoon.renderOrder = 4;
  skyGroup.add(planetPts, sunMoon);
  updateSolarSystem();
  setInterval(updateSolarSystem, 30000);
  setInterval(updateSkyRotation, 1000);
}

function updateSkyRotation() {
  if (!skyGroup) return;
  skyGroup.matrix.copy(catalogToLocal(new Date(), place.lat, place.lon));
  skyGroup.matrixWorldNeedsUpdate = true;
}
function updateSolarSystem() {
  if (!planetPts) return;
  solar = solarSystem(new Date(), place.lat, place.lon);
  const pos = planetPts.geometry.attributes.position.array, mag = planetPts.geometry.attributes.mag.array;
  const sm = sunMoon.geometry.attributes.position.array;
  let k = 0;
  for (const b of solar) {
    const p = b.vec.map(x => x * R * 0.99);
    if (b.name === "Sun") sm.set(p, 0); else if (b.name === "Moon") sm.set(p, 3);
    else { pos.set(p, 3 * k); mag[k] = Math.min(b.mag, 6); k++; }   // always show the planets, even faint Neptune
  }
  planetPts.geometry.attributes.position.needsUpdate = true; planetPts.geometry.attributes.mag.needsUpdate = true;
  sunMoon.geometry.attributes.position.needsUpdate = true;
}

function applyPrefs() {
  if (!stars) return;
  starMat.uniforms.uMagLimit.value = prefs.magLimit;
  planetMat.uniforms.uMagLimit.value = 99;
  constLines.visible = prefs.constellations;
  messierPts.visible = prefs.deepSky;
  planetPts.visible = sunMoon.visible = prefs.planets;
  if (prefs.camera === false && el("sky-video").srcObject) stopCamera();
}

// ======================================================================================================== each frame
const tmp = new THREE.Vector3(), lookDir = new THREE.Vector3();
function frame() {
  if (!running) return;
  requestAnimationFrame(frame);
  if (mode === "sensor" && lastSensorTime) {
    smoothQ.slerp(targetQ, 0.25);                                  // smooth out the sensor's jitter
    camera.quaternion.copy(smoothQ);
  } else {
    const a = drag.az * DEG, h = drag.alt * DEG;
    lookDir.set(Math.sin(a) * Math.cos(h), Math.cos(a) * Math.cos(h), Math.sin(h));
    camera.up.set(0, 0, 1); camera.lookAt(lookDir);
  }
  const zoom = Math.max(0.8, Math.min(2, 60 / camera.fov));
  starMat.uniforms.uScale.value = zoom; planetMat.uniforms.uScale.value = zoom;
  camera.updateMatrixWorld();
  renderer.render(scene, camera);
  placeLabels();
  showPointing();
}

function pause() { running = false; const v = el && el("sky-video"); if (v && v.srcObject) v.pause(); }
function resume() { if (!running && stars) { running = true; requestAnimationFrame(frame); const v = el("sky-video"); if (v.srcObject) v.play(); } }

// Where the middle of the screen is pointing.
function showPointing() {
  camera.getWorldDirection(tmp);
  const { alt, az } = altAz(tmp);
  el("sky-pointing").textContent = `Looking ${fmt(Math.abs(alt))}° ${alt >= 0 ? "up" : "down"}, towards the ${compassWord(az)} (${fmt(az)}°)`;
}

// ======================================================================================================== labels
const labelPool = [];
function labelCandidates() {
  const out = [];
  const S = cat.stars;
  for (const name of ["N", "NE", "E", "SE", "S", "SW", "W", "NW"]) {
    const az = { N: 0, NE: 45, E: 90, SE: 135, S: 180, SW: 225, W: 270, NW: 315 }[name] * DEG;
    out.push({ text: name, cls: "cardinal", local: new THREE.Vector3(Math.sin(az) * R, Math.cos(az) * R, 0) });
  }
  if (prefs.planets) for (const b of solar) out.push({ text: b.name, cls: b.name === "Sun" ? "sun" : "planet", sky: b.vec });
  // Names of bright stars (brightest first, as the data is sorted by brightness)
  for (let i = 0; i < S.v.length && S.v[i] < Math.min(2.6, prefs.magLimit); i++)
    if (S.name[i]) out.push({ text: S.name[i], cls: "star", sky: raDecToVector(S.ra[i], S.dec[i]) });
  if (prefs.deepSky) for (const o of cat.deep) if (o.name) out.push({ text: o.name, cls: "deep", sky: raDecToVector(o.ra, o.dec) });
  if (prefs.constellations) for (const c of cat.constellations) out.push({ text: c.name.toUpperCase(), cls: "const", sky: raDecToVector(...c.label) });
  return out;
}
let candidates = null, candidateKey = "";
function placeLabels() {
  const key = [prefs.magLimit, prefs.planets, prefs.deepSky, prefs.constellations, solar.length && solar[0].vec[0]].join();
  if (key !== candidateKey) { candidates = labelCandidates(); candidateKey = key; }
  const box = el("sky-labels"), W = innerWidth, H = innerHeight;
  const taken = [];                    // screen boxes already used, so labels never overlap
  let used = 0;
  for (const c of candidates) {
    if (c.sky) tmp.set(c.sky[0] * R, c.sky[1] * R, c.sky[2] * R).applyMatrix4(skyGroup.matrix);
    else tmp.copy(c.local);
    const below = tmp.z < 0;
    tmp.project(camera);
    if (tmp.z > 1 || Math.abs(tmp.x) > 1.05 || Math.abs(tmp.y) > 1.05) continue;   // behind you or off the screen
    const x = (tmp.x * 0.5 + 0.5) * W, y = (-tmp.y * 0.5 + 0.5) * H;
    const w = c.text.length * 7.5 + 10, h = 16;                   // rough size of the label on screen
    const bx = c.cls === "const" || c.cls === "cardinal" ? x - w / 2 : x + 9, by = c.cls === "const" || c.cls === "cardinal" ? y - h : y;
    if (taken.some(t => bx < t[2] && bx + w > t[0] && by < t[3] && by + h > t[1])) continue;   // would overlap: skip it
    taken.push([bx, by, bx + w, by + h]);
    let lab = labelPool[used];
    if (!lab) { lab = document.createElement("div"); box.appendChild(lab); labelPool.push(lab); }
    lab.hidden = false;
    lab.className = `sky-label ${c.cls}${below ? " below" : ""}`;
    if (lab.textContent !== c.text) lab.textContent = c.text;
    lab.style.transform = `translate(${x}px, ${y}px)`;
    used++;
  }
  for (let k = used; k < labelPool.length; k++) labelPool[k].hidden = true;
}

// ======================================================================================================== tapping
function screenPos(vec) {   // a catalogue-coordinate arrow -> screen pixels (or null if behind you)
  tmp.set(vec[0] * R, vec[1] * R, vec[2] * R).applyMatrix4(skyGroup.matrix).project(camera);
  if (tmp.z > 1) return null;
  return [(tmp.x * 0.5 + 0.5) * innerWidth, (-tmp.y * 0.5 + 0.5) * innerHeight];
}
function tapAt(x, y) {
  let best = null, bestD = 26;                                   // finger-sized: within 26 pixels
  const consider = (obj, vec, bonus = 0) => {
    const p = screenPos(vec); if (!p) return;
    const d = Math.hypot(p[0] - x, p[1] - y) - bonus;
    if (d < bestD) { bestD = d; best = obj; }
  };
  if (prefs.planets) for (const b of solar) consider({ kind: "solar", b }, b.vec, 6);
  if (prefs.deepSky) cat.deep.forEach((o, i) => consider({ kind: "deep", i }, raDecToVector(o.ra, o.dec), 2));
  const S = cat.stars;
  for (let i = 0; i < S.v.length && S.v[i] <= prefs.magLimit; i++) consider({ kind: "star", i }, raDecToVector(S.ra[i], S.dec[i]), Math.max(0, 4 - S.v[i]));
  if (best) openCard(best); else closeCard();
}

// ======================================================================================================== the card
function openCard(o) {
  selected = o;
  const S = cat.stars;
  let title, sub, facts = [], colour, vec, warn = "";
  const seen = m => m == null ? "" : m < 3 ? " (easy to see, even in a city)" : m < 6 ? " (visible to the eye in a dark sky)" : m < 9.5 ? " (binoculars needed)" : " (telescope needed)";
  if (o.kind === "star") {
    const i = o.i, ly = distanceLy(S.plx[i]);
    title = starName(S, i); sub = S.name[i] ? `Star · ${prettyId(S.id[i])}` : "Star";
    colour = `rgb(${tintRGB(S.bv[i]).join(",")})`; vec = raDecToVector(S.ra[i], S.dec[i]);
    facts.push(["Brightness", `magnitude ${fmt(S.v[i], 1)}${seen(S.v[i])}`], ["Distance", fmtLy(ly)]);
  } else if (o.kind === "deep") {
    const d = cat.deep[o.i];
    title = d.name ? `${d.name} (M ${d.m})` : `M ${d.m}`; sub = d.kind; colour = "#d0a6ff"; vec = raDecToVector(d.ra, d.dec);
    if (d.mag != null) facts.push(["Brightness", `magnitude ${fmt(d.mag, 1)}${seen(d.mag)}`]);
    facts.push(["Distance", fmtLy(d.dist_ly)]);
    if (d.size_arcmin) facts.push(["Size on the sky", `${fmt(d.size_arcmin)}′ (the full Moon is about 30′)`]);
  } else {
    const b = o.b;
    title = b.name; sub = b.name === "Sun" ? "Our star" : b.name === "Moon" ? "Earth's moon" : "Planet";
    colour = b.name === "Sun" ? "#ffd35a" : "#f2f2e8"; vec = b.vec;
    facts.push(["Brightness", `magnitude ${fmt(b.mag, 1)}${b.name === "Sun" ? "" : seen(b.mag)}`]);
    const km = b.distAU * 149597870.7;
    facts.push(["Distance", b.name === "Moon" ? `${fmt(km)} km` : `${fmt(b.distAU, 2)} AU (${fmt(km / 1e6)} million km)`]);
    if (b.name === "Sun") warn = "Never look at the Sun directly or through binoculars: it can blind you.";
  }
  // Where it is right now
  tmp.set(vec[0], vec[1], vec[2]).applyMatrix4(new THREE.Matrix4().extractRotation(skyGroup.matrix));
  const { alt, az } = altAz(tmp);
  let where = alt >= 0 ? `${fmt(alt)}° above the horizon, towards the ${compassWord(az)}` : `Below the horizon (${fmt(-alt)}° down, towards the ${compassWord(az)})`;
  if (alt < 0 && o.kind === "solar") {
    const r = nextRise(o.b.name, new Date(), place.lat, place.lon);
    if (r) where += `. Rises ${r.toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}`;
  }
  facts.push(["Right now", where]);

  el("card-dot").style.background = el("card-dot").style.color = colour;
  el("card-title").textContent = title; el("card-sub").textContent = sub;
  const dl = el("card-facts"); dl.replaceChildren();
  for (const [k, v] of facts) { const dt = document.createElement("dt"), dd = document.createElement("dd"); dt.textContent = k; dd.textContent = v; dl.append(dt, dd); }
  el("card-warn").hidden = !warn; el("card-warn").textContent = warn;
  el("sky-card").hidden = false;
}
function closeCard() { selected = null; el("sky-card").hidden = true; }

// ======================================================================================================== messages
let statusTimer = null;
function status(text, kind = "ok", ms = 0) {
  const s = el("sky-status");
  s.textContent = text; s.className = `sky-status ${kind}`; s.hidden = false;
  clearTimeout(statusTimer); if (ms) statusTimer = setTimeout(() => { s.hidden = true; }, ms);
}

// For automated testing on a computer (no sensors): look in a given direction, or read where an object is.
window.skyDebug = {
  look(az, alt) { mode = "drag"; el("sky-start").hidden = true; drag.az = az; drag.alt = alt; },
  where(name) { const b = solar.find(s => s.name === name); if (!b) return null; tmp.set(...b.vec).applyMatrix4(new THREE.Matrix4().extractRotation(skyGroup.matrix)); return altAz(tmp); },
  whereStar(name) { const i = cat.stars.name.indexOf(name); if (i < 0) return null; tmp.set(...raDecToVector(cat.stars.ra[i], cat.stars.dec[i])).applyMatrix4(new THREE.Matrix4().extractRotation(skyGroup.matrix)); return altAz(tmp); },
  place, get declination() { return declination; }, get mode() { return mode; }, get sensorReadings() { return lastSensorTime; },
};
