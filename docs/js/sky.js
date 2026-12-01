// The Sky tab: point your phone at the sky and see what is there.
//
// How it works, in four steps that repeat:
//   1. Your location (GPS) and the clock tell us where every star, planet and galaxy is in your sky
//      (sky-math.js does the astronomy).
//   2. The phone's compass and tilt sensors tell us which way the camera is pointing.
//   3. three.js draws everything as if the camera were looking at the real sky, on top of the camera picture.
//   4. Tap something to see what it is. If you picked a target in the Find tab, an arrow shows where to point.
// If the phone has no motion sensors (or you say no), you can drag the sky with your finger instead.
import { THREE, raDecToVector, catalogToLocal, solarSystem, nextRise, altAz, compassWord, phoneQuaternion } from "./sky-math.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { loadCatalog, distanceLy, starName, prettyId, tintRGB, fmt, fmtLy } from "./catalog.js";
import { prefs, onPrefChange } from "./prefs.js";
import { getTarget, setTarget, onTarget } from "./target.js";

const DEFAULT_PLACE = { lat: 42.3770, lon: -71.1167, label: "Cambridge, MA" };   // used if location is not shared
const R = 100;                       // everything is drawn on a big sphere of this radius around you
const DEG = Math.PI / 180;

let el;                              // finds a page element by id
let renderer, scene, camera, skyGroup, localGroup;
let stars, starMat, planetPts, planetMat, sunSprite, moonSprite, messierPts, messierMat, constLines, lineMats = [];
let cat, solar = [];
export const place = { ...DEFAULT_PLACE, source: "default" };
let declination = 0;                 // degrees: how far magnetic north is from true north here
let mode = "start";                  // "start" | "sensor" | "drag"
let lastSensorTime = 0, lastAbsoluteTime = -1e9;
let iosHeadingOffset = null;         // iPhone: turns Safari's relative alpha into a compass bearing
const targetQ = new THREE.Quaternion(), smoothQ = new THREE.Quaternion();
const drag = { az: 180, alt: 30 };   // drag mode: where you are looking (start facing south, 30° up)
let running = false;
loadCatalog().then(c => { cat = c; }).catch(() => {});   // load early, so the Find tab can use positions too

// ======================================================================================================== start
export async function showSky() {
  const tab = document.getElementById("tab-sky");
  tab.innerHTML = `
    <div class="sky">
      <video id="sky-video" playsinline muted autoplay hidden></video>
      <canvas id="sky-canvas" aria-label="The sky in the direction your phone is pointing"></canvas>
      <div id="sky-labels" class="sky-labels"></div>
      <div class="reticle" aria-hidden="true"></div>
      <div class="target-ring" id="target-ring" hidden></div>
      <div class="target-arrow" id="target-arrow" hidden aria-hidden="true"><svg viewBox="0 0 40 40"><path d="M6 20h22M20 9l12 11-12 11"/></svg></div>
      <div class="sky-status" id="sky-status" hidden></div>
      <div class="target-bar" id="target-bar" hidden>
        <div><b id="target-name"></b><span id="target-help"></span></div>
        <button id="target-clear" aria-label="Stop finding">×</button>
      </div>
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
  el("target-clear").addEventListener("click", () => setTarget(null));
  addEventListener("hashchange", () => (location.hash === "#sky" || location.hash === "" ? resume() : pause()));
  onPrefChange(applyPrefs);
  onTarget(showTargetBar);

  try { cat = await loadCatalog(); }
  catch (err) { status(`Could not load the star data (${err.message}).`, "warn"); return; }
  buildCatalogObjects();
  applyPrefs();
  updateSkyRotation();
  showTargetBar(getTarget());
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
    place.lat = pos.coords.latitude; place.lon = pos.coords.longitude; place.source = "gps"; place.label = "your location";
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
export const compassCorrection = () => declination;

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
  video.hidden = true; renderer.setClearColor(0x03050b, 1); fitFieldOfView();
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
function blendAngles(a, b, k) { const d = ((b - a + 540) % 360) - 180; return a + d * k; }

// Drag mode: move your finger to look around. In both modes a short tap identifies what is under your finger.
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
  renderer.setClearColor(0x03050b, 1);
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
  camera.up.set(0, 0, 1);                                        // "up" is straight up (z)
  skyGroup = new THREE.Group(); skyGroup.matrixAutoUpdate = false; // turned by the Earth's rotation every second
  localGroup = new THREE.Group();                                 // fixed to the ground: horizon, compass points
  scene.add(skyGroup, localGroup);

  // The ground below the horizon (darker further down) and a soft glow of "sky" just above the horizon.
  const sphere = new THREE.SphereGeometry(R * 0.98, 64, 32);
  sphere.rotateX(Math.PI / 2);                                   // the sphere's poles are on y; ours are on z
  const groundMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: false, side: THREE.BackSide,
    vertexShader: `varying float vUp; void main(){ vUp = normalize(position).z; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `varying float vUp;
      void main() {
        if (vUp < 0.0) {                                  // below the horizon: the ground
          float d = clamp(-vUp * 3.0, 0.0, 1.0);
          gl_FragColor = vec4(mix(vec3(0.16, 0.11, 0.06), vec3(0.05, 0.035, 0.02), d), 0.5 + 0.2 * d);
        } else {                                          // just above it: a faint glow of air
          float a = exp(-vUp * 14.0) * 0.22;
          gl_FragColor = vec4(0.35, 0.55, 0.75, a);
        }
      }`,
  });
  const ground = new THREE.Mesh(sphere, groundMat); ground.renderOrder = 6;
  localGroup.add(ground);

  // The horizon line itself, and faint altitude circles at 30° and 60° to help judge height.
  const ring = (alt, radius) => { const p = []; for (let a = 0; a < 360; a += 2) for (const b of [a, a + 2])
    p.push(Math.cos(alt * DEG) * Math.sin(b * DEG) * radius, Math.cos(alt * DEG) * Math.cos(b * DEG) * radius, Math.sin(alt * DEG) * radius); return p; };
  localGroup.add(fatLines(ring(0, R * 0.97), 0x7fe0b0, 2.4, 0.9, 7));
  localGroup.add(fatLines([...ring(30, R * 0.97), ...ring(60, R * 0.97)], 0x7fe0b0, 1, 0.12, 1));

  addEventListener("resize", () => { renderer.setSize(innerWidth, innerHeight, false); fitFieldOfView(); updateLineResolution(); });
  renderer.setSize(innerWidth, innerHeight, false); fitFieldOfView();
  setupDrag();
}

// Smooth, anti-aliased lines of a chosen thickness in pixels (plain WebGL lines are only 1 pixel and jagged).
function fatLines(positions, colour, widthPx, opacity, order) {
  const g = new LineSegmentsGeometry(); g.setPositions(positions);
  const m = new LineMaterial({ color: colour, linewidth: widthPx, transparent: true, opacity, depthTest: false, depthWrite: false });
  m.resolution.set(innerWidth, innerHeight); lineMats.push(m);
  const l = new LineSegments2(g, m); l.renderOrder = order; l.frustumCulled = false;
  return l;
}
function updateLineResolution() { for (const m of lineMats) m.resolution.set(innerWidth, innerHeight); }

// Stars and planets: a bright core with a soft glow around it, larger for brighter objects.
// The very brightest also get faint light spikes, like stars in photos. Fainter than the limit, or farther than
// the distance limit, is not drawn.
const GLOW_VERTEX = `
  attribute float mag; attribute vec3 tint; attribute float dist;
  uniform float uMagLimit; uniform float uMaxDist; uniform float uPx; uniform float uScale; uniform float uMinCore;
  varying vec3 vTint; varying float vCore; varying float vGlow; varying float vSpike;
  void main() {
    bool tooFar = uMaxDist > 0.0 && (dist < 0.0 || dist > uMaxDist);
    if (mag > uMagLimit || tooFar) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    float core = max(clamp(4.6 - 0.62 * mag, 1.3, 9.0) * uScale, uMinCore);   // core size in pixels
    float sprite = core * (mag < 1.0 ? 9.0 : mag < 3.0 ? 6.5 : 3.6);           // room for the glow around it
    gl_PointSize = sprite * uPx;
    vTint = tint; vCore = core / sprite;
    vGlow = clamp(1.25 - 0.14 * mag, 0.25, 1.2);
    vSpike = clamp(1.2 - 0.6 * mag, 0.0, 0.8);
  }`;
const GLOW_FRAGMENT = `
  varying vec3 vTint; varying float vCore; varying float vGlow; varying float vSpike;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float r = length(d) * 2.0;                       // 0 in the middle, 1 at the edge of the sprite
    if (r > 1.0) discard;
    float core = exp(-pow(r / vCore, 2.0) * 1.6);
    float glow = vGlow * exp(-r / (vCore * 2.4)) * (1.0 - r);
    float spike = vSpike * (exp(-abs(d.x) * 90.0) + exp(-abs(d.y) * 90.0)) * (1.0 - r) * 0.5;
    float light = core + glow + spike;
    vec3 colour = mix(vTint, vec3(1.0), core * 0.55); // cores look white-hot, glows keep the star's colour
    gl_FragColor = vec4(colour * light, min(1.0, light));
  }`;
function glowMaterial(minCore) {
  return new THREE.ShaderMaterial({
    vertexShader: GLOW_VERTEX, fragmentShader: GLOW_FRAGMENT, transparent: true, depthWrite: false, depthTest: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uMagLimit: { value: 5 }, uMaxDist: { value: 0 }, uPx: { value: renderer.getPixelRatio() }, uScale: { value: 1 }, uMinCore: { value: minCore } },
  });
}

function buildCatalogObjects() {
  const S = cat.stars, N = S.v.length;
  // Stars
  const pos = new Float32Array(N * 3), mag = new Float32Array(N), tint = new Float32Array(N * 3), dist = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const v = raDecToVector(S.ra[i], S.dec[i]);
    pos[3*i] = v[0] * R; pos[3*i+1] = v[1] * R; pos[3*i+2] = v[2] * R; mag[i] = S.v[i];
    dist[i] = distanceLy(S.plx[i]) ?? -1;
    const c = tintRGB(S.bv[i]); tint[3*i] = c[0] / 255; tint[3*i+1] = c[1] / 255; tint[3*i+2] = c[2] / 255;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("mag", new THREE.BufferAttribute(mag, 1));
  g.setAttribute("tint", new THREE.BufferAttribute(tint, 3));
  g.setAttribute("dist", new THREE.BufferAttribute(dist, 1));
  starMat = glowMaterial(0);
  stars = new THREE.Points(g, starMat); stars.frustumCulled = false; stars.renderOrder = 3;
  skyGroup.add(stars);

  // Constellation lines, stopping a little short of each star (as on printed star charts)
  const GAP = 0.9 * DEG, seg = [];
  for (const c of cat.constellations) for (const line of c.lines) for (let k = 0; k + 1 < line.length; k++) {
    const a = new THREE.Vector3(...raDecToVector(...line[k])), b = new THREE.Vector3(...raDecToVector(...line[k + 1]));
    const angle = a.angleTo(b);
    if (angle < 2.5 * GAP) continue;                               // too short to draw with gaps
    const p = a.clone().lerp(b, GAP / angle).normalize().multiplyScalar(R), q = a.clone().lerp(b, 1 - GAP / angle).normalize().multiplyScalar(R);
    seg.push(p.x, p.y, p.z, q.x, q.y, q.z);
  }
  constLines = fatLines(seg, 0x88a6e0, 1.5, 0.5, 2);
  skyGroup.add(constLines);

  // Messier objects: small soft rings
  const mp = [], md = [];
  for (const o of cat.deep) { const v = raDecToVector(o.ra, o.dec); mp.push(v[0] * R, v[1] * R, v[2] * R); md.push(o.dist_ly ?? -1); }
  const mg = new THREE.BufferGeometry();
  mg.setAttribute("position", new THREE.Float32BufferAttribute(mp, 3));
  mg.setAttribute("dist", new THREE.Float32BufferAttribute(md, 1));
  messierMat = new THREE.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false, uniforms: { uPx: { value: renderer.getPixelRatio() }, uMaxDist: { value: 0 } },
    vertexShader: `attribute float dist; uniform float uPx; uniform float uMaxDist;
      void main(){ if (uMaxDist > 0.0 && (dist < 0.0 || dist > uMaxDist)) { gl_Position = vec4(2.0); gl_PointSize = 0.0; return; }
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_PointSize = 15.0 * uPx; }`,
    fragmentShader: `void main(){ float r = length(gl_PointCoord - 0.5);
      float ring = smoothstep(0.5, 0.42, r) * smoothstep(0.28, 0.36, r); float fill = smoothstep(0.36, 0.0, r) * 0.18;
      float a = ring * 0.85 + fill; if (a < 0.02) discard; gl_FragColor = vec4(0.82, 0.66, 1.0, a); }`,
  });
  messierPts = new THREE.Points(mg, messierMat); messierPts.frustumCulled = false; messierPts.renderOrder = 4;
  skyGroup.add(messierPts);

  // Planets (positions filled in by updateSolarSystem): glowing dots in roughly their real colours
  const pg = new THREE.BufferGeometry();
  pg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(7 * 3), 3));
  pg.setAttribute("mag", new THREE.BufferAttribute(new Float32Array(7), 1));
  pg.setAttribute("dist", new THREE.BufferAttribute(new Float32Array(7), 1));
  const pt = new Float32Array(7 * 3);
  [[0.8, 0.78, 0.72], [1, 0.97, 0.86], [1, 0.62, 0.45], [1, 0.9, 0.76], [0.98, 0.88, 0.65], [0.7, 0.9, 1], [0.55, 0.7, 1]]
    .forEach((c, k) => pt.set(c, 3 * k));                       // Mercury, Venus, Mars, Jupiter, Saturn, Uranus, Neptune
  pg.setAttribute("tint", new THREE.BufferAttribute(pt, 3));
  planetMat = glowMaterial(3.2);
  planetMat.uniforms.uMagLimit.value = 99;
  planetPts = new THREE.Points(pg, planetMat); planetPts.frustumCulled = false; planetPts.renderOrder = 5;

  // The Sun: a bright disc with a wide glow. The Moon: a disc showing its real phase, lit from the Sun's side.
  const one = () => { const gg = new THREE.BufferGeometry(); gg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3), 3)); return gg; };
  sunSprite = new THREE.Points(one(), new THREE.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uPx: { value: renderer.getPixelRatio() }, uSize: { value: 30 } },
    vertexShader: `uniform float uPx; uniform float uSize; void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_PointSize = uSize * 4.0 * uPx; }`,
    fragmentShader: `void main(){ float r = length(gl_PointCoord - 0.5) * 2.0; if (r > 1.0) discard;
      float disc = smoothstep(0.27, 0.23, r); float glow = exp(-r * 6.0) * 0.9 * (1.0 - r);
      gl_FragColor = vec4(vec3(1.0, 0.86, 0.45) * (disc + glow) + vec3(disc * 0.3), min(1.0, disc + glow)); }`,
  }));
  moonSprite = new THREE.Points(one(), new THREE.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false,
    uniforms: { uPx: { value: renderer.getPixelRatio() }, uSize: { value: 30 }, uPhase: { value: 1 }, uLimb: { value: 0 } },
    vertexShader: `uniform float uPx; uniform float uSize; void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_PointSize = uSize * 2.0 * uPx; }`,
    fragmentShader: `uniform float uPhase; uniform float uLimb;
      void main(){
        vec2 p = (gl_PointCoord - 0.5) * 4.0; p.y = -p.y;           // the disc has radius 1; the rest is glow
        float r = length(p); if (r > 2.0) discard;
        float c = cos(-uLimb), s = sin(-uLimb);
        vec2 q = vec2(c * p.x - s * p.y, s * p.x + c * p.y);        // turn so the sunlit side is on the right (+x)
        float edge = (1.0 - 2.0 * uPhase) * sqrt(max(0.0, 1.0 - q.y * q.y));  // the line between day and night
        float lit = smoothstep(edge - 0.06, edge + 0.06, q.x);
        float disc = smoothstep(1.0, 0.94, r);
        vec3 colour = mix(vec3(0.10, 0.11, 0.13), vec3(0.95, 0.94, 0.88), lit);
        float glow = (1.0 - disc) * exp(-(r - 1.0) * 3.0) * 0.25 * uPhase;
        gl_FragColor = vec4(colour * disc + vec3(0.9) * glow, max(disc * (0.35 + 0.65 * lit), glow));
      }`,
  }));
  for (const s of [sunSprite, moonSprite]) { s.frustumCulled = false; s.renderOrder = 5; }
  skyGroup.add(planetPts, sunSprite, moonSprite);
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
  let k = 0;
  for (const b of solar) {
    const p = b.vec.map(x => x * R * 0.99);
    if (b.name === "Sun") sunSprite.geometry.attributes.position.array.set(p);
    else if (b.name === "Moon") { moonSprite.geometry.attributes.position.array.set(p); moonSprite.material.uniforms.uPhase.value = b.phase; }
    else { pos.set(p, 3 * k); mag[k] = Math.min(b.mag, 6); k++; }   // always show the planets, even faint Neptune
  }
  for (const s of [planetPts, sunSprite, moonSprite]) s.geometry.attributes.position.needsUpdate = true;
  planetPts.geometry.attributes.mag.needsUpdate = true;
}

function applyPrefs() {
  if (!stars) return;
  starMat.uniforms.uMagLimit.value = prefs.magLimit;
  starMat.uniforms.uMaxDist.value = prefs.maxDistLy || 0;
  messierMat.uniforms.uMaxDist.value = prefs.maxDistLy || 0;
  constLines.visible = prefs.constellations;
  messierPts.visible = prefs.deepSky;
  planetPts.visible = sunSprite.visible = moonSprite.visible = prefs.planets;
  if (prefs.camera === false && el("sky-video").srcObject) stopCamera();
  if (prefs.camera && mode !== "start" && !el("sky-video").srcObject) startCamera();
}

// ======================================================================================================== each frame
const tmp = new THREE.Vector3(), lookDir = new THREE.Vector3(), rot = new THREE.Matrix4();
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
  sizeSunAndMoon();
  renderer.render(scene, camera);
  placeLabels();
  showPointing();
  guideToTarget();
}

// The Sun and Moon are each about half a degree across; draw them at that size (but never too small to see),
// and turn the Moon's lit side towards the Sun.
function sizeSunAndMoon() {
  const px = Math.max(16, 0.53 / camera.fov * innerHeight);
  sunSprite.material.uniforms.uSize.value = px; moonSprite.material.uniforms.uSize.value = px;
  const sun = solar.find(b => b.name === "Sun"), moon = solar.find(b => b.name === "Moon");
  if (!sun || !moon) return;
  const s = toCamera(sun.vec, new THREE.Vector3()), m = toCamera(moon.vec, new THREE.Vector3());
  moonSprite.material.uniforms.uLimb.value = Math.atan2(s.y - m.y, s.x - m.x);
}
function toCamera(vec, out) {     // a catalogue-coordinate arrow, as seen from the camera (x right, y up, -z ahead)
  rot.extractRotation(skyGroup.matrix);
  return out.set(vec[0], vec[1], vec[2]).applyMatrix4(rot).applyMatrix4(camera.matrixWorldInverse);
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
  const S = cat.stars, maxD = prefs.maxDistLy || 0;
  const close = ly => !maxD || (ly != null && ly <= maxD);
  for (const name of ["N", "NE", "E", "SE", "S", "SW", "W", "NW"]) {
    const az = { N: 0, NE: 45, E: 90, SE: 135, S: 180, SW: 225, W: 270, NW: 315 }[name] * DEG;
    out.push({ text: name, cls: "cardinal", local: new THREE.Vector3(Math.sin(az) * R, Math.cos(az) * R, 0) });
  }
  if (prefs.planets) for (const b of solar) out.push({ text: b.name, cls: b.name === "Sun" ? "sun" : "planet", sky: b.vec });
  // Names of bright stars (brightest first, as the data is sorted by brightness)
  for (let i = 0; i < S.v.length && S.v[i] < Math.min(2.6, prefs.magLimit); i++)
    if (S.name[i] && close(distanceLy(S.plx[i]))) out.push({ text: S.name[i], cls: "star", sky: raDecToVector(S.ra[i], S.dec[i]) });
  if (prefs.deepSky) for (const o of cat.deep) if (o.name && close(o.dist_ly)) out.push({ text: o.name, cls: "deep", sky: raDecToVector(o.ra, o.dec) });
  if (prefs.constellations) for (const c of cat.constellations) out.push({ text: c.name.toUpperCase(), cls: "const", sky: raDecToVector(...c.label) });
  return out;
}
let candidates = null, candidateKey = "";
function placeLabels() {
  const key = [prefs.magLimit, prefs.maxDistLy, prefs.planets, prefs.deepSky, prefs.constellations, solar.length && solar[0].vec[0]].join();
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
    const centred = c.cls === "const" || c.cls === "cardinal";
    const flip = !centred && x + 9 + w > W;                          // too close to the right edge: put it on the left
    const bx = centred ? x - w / 2 : flip ? x - 9 - w : x + 9, by = centred ? y - h : y;
    if (taken.some(t => bx < t[2] && bx + w > t[0] && by < t[3] && by + h > t[1])) continue;   // would overlap: skip it
    taken.push([bx, by, bx + w, by + h]);
    let lab = labelPool[used];
    if (!lab) { lab = document.createElement("div"); box.appendChild(lab); labelPool.push(lab); }
    lab.hidden = false;
    lab.className = `sky-label ${c.cls}${below ? " below" : ""}${flip ? " flip" : ""}`;
    if (lab.textContent !== c.text) lab.textContent = c.text;
    lab.style.transform = `translate(${x}px, ${y}px)`;
    used++;
  }
  for (let k = used; k < labelPool.length; k++) labelPool[k].hidden = true;
}

// ======================================================================================================== finding a target
// Where an object is, as a catalogue-coordinate arrow. Used by the arrow, the card and the Find tab.
export function objectVector(o) {
  if (o.kind === "star") return raDecToVector(cat.stars.ra[o.i], cat.stars.dec[o.i]);
  if (o.kind === "deep") return raDecToVector(cat.deep[o.i].ra, cat.deep[o.i].dec);
  if (o.kind === "constellation") return raDecToVector(...cat.constellations[o.i].label);
  const b = (solar.length ? solar : solarSystem(new Date(), place.lat, place.lon)).find(s => s.name === o.name);
  return b.vec;
}
// Altitude and compass direction of an object for the viewer right now.
export function objectAltAz(o) {
  const m = catalogToLocal(new Date(), place.lat, place.lon);
  return altAz(tmp.set(...objectVector(o)).applyMatrix4(m));
}

function showTargetBar(t) {
  if (!el) return;
  el("target-bar").hidden = !t;
  el("target-ring").hidden = el("target-arrow").hidden = true;
  if (t) { el("target-name").textContent = `Finding ${t.label}`; closeCard(); }
}
const tv = new THREE.Vector3();
function guideToTarget() {
  const t = getTarget();
  if (!t || mode === "start") { el("target-ring").hidden = el("target-arrow").hidden = true; return; }
  const W = innerWidth, H = innerHeight;
  toCamera(objectVector(t), tv);                                  // x right, y up, -z straight ahead
  const ahead = tv.z < 0;
  const sx = ahead ? (tv.x / -tv.z) / Math.tan(camera.fov / 2 * DEG) / camera.aspect : 0;
  const sy = ahead ? (tv.y / -tv.z) / Math.tan(camera.fov / 2 * DEG) : 0;
  const onScreen = ahead && Math.abs(sx) < 0.9 && Math.abs(sy) < 0.85;
  const ring = el("target-ring"), arrow = el("target-arrow");
  if (onScreen) {
    ring.hidden = false; arrow.hidden = true;
    ring.style.transform = `translate(${(sx * 0.5 + 0.5) * W}px, ${(-sy * 0.5 + 0.5) * H}px)`;
  } else {
    ring.hidden = true; arrow.hidden = false;
    const angle = Math.atan2(tv.y, tv.x || 1e-6);                   // which way to turn, on the screen
    const rx = W / 2 - 46, ry = H / 2 - 120;
    const k = Math.min(rx / Math.abs(Math.cos(angle) || 1e-6), ry / Math.abs(Math.sin(angle) || 1e-6));
    arrow.style.transform = `translate(${W / 2 + Math.cos(angle) * k}px, ${H / 2 - Math.sin(angle) * k}px) rotate(${-angle}rad)`;
  }
  // Plain-words directions: how far to turn and tilt.
  camera.getWorldDirection(tmp);
  const here = altAz(tmp), there = altAz(tv.set(...objectVector(t)).applyMatrix4(rot.extractRotation(skyGroup.matrix)));
  const turn = ((there.az - here.az + 540) % 360) - 180, tilt = there.alt - here.alt;
  const parts = [];
  if (Math.abs(turn) >= 3 && Math.abs(there.alt) < 85) parts.push(`turn ${turn > 0 ? "right" : "left"} ${fmt(Math.abs(turn))}°`);
  if (Math.abs(tilt) >= 3) parts.push(`tilt ${tilt > 0 ? "up" : "down"} ${fmt(Math.abs(tilt))}°`);
  let help = parts.length ? parts.join(", ") : "it's in the circle!";
  if (there.alt < 0) help = `below the horizon (${fmt(-there.alt)}° down): ` + help;
  el("target-help").textContent = help.charAt(0).toUpperCase() + help.slice(1);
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
  const maxD = prefs.maxDistLy || 0, close = ly => !maxD || (ly != null && ly <= maxD);
  if (prefs.planets) for (const b of solar) consider({ kind: "solar", name: b.name }, b.vec, 6);
  if (prefs.deepSky) cat.deep.forEach((o, i) => { if (close(o.dist_ly)) consider({ kind: "deep", i }, raDecToVector(o.ra, o.dec), 2); });
  const S = cat.stars;
  for (let i = 0; i < S.v.length && S.v[i] <= prefs.magLimit; i++)
    if (close(distanceLy(S.plx[i]))) consider({ kind: "star", i }, raDecToVector(S.ra[i], S.dec[i]), Math.max(0, 4 - S.v[i]));
  if (best) openCard(best); else closeCard();
}

// ======================================================================================================== the card
export function describe(o) {
  const S = cat.stars;
  let title, sub, facts = [], colour, warn = "";
  const seen = m => m == null ? "" : m < 3 ? " (easy to see, even in a city)" : m < 6 ? " (visible to the eye in a dark sky)" : m < 9.5 ? " (binoculars needed)" : " (telescope needed)";
  if (o.kind === "star") {
    const i = o.i;
    title = starName(S, i); sub = S.name[i] ? `Star · ${prettyId(S.id[i])}` : "Star";
    colour = `rgb(${tintRGB(S.bv[i]).join(",")})`;
    facts.push(["Brightness", `magnitude ${fmt(S.v[i], 1)}${seen(S.v[i])}`], ["Distance", fmtLy(distanceLy(S.plx[i]))]);
  } else if (o.kind === "deep") {
    const d = cat.deep[o.i];
    title = d.name ? `${d.name} (M ${d.m})` : `M ${d.m}`; sub = d.kind; colour = "#d0a6ff";
    if (d.mag != null) facts.push(["Brightness", `magnitude ${fmt(d.mag, 1)}${seen(d.mag)}`]);
    facts.push(["Distance", fmtLy(d.dist_ly)]);
    if (d.size_arcmin) facts.push(["Size on the sky", `${fmt(d.size_arcmin)}′ (the full Moon is about 30′)`]);
  } else if (o.kind === "constellation") {
    const c = cat.constellations[o.i];
    title = c.name; sub = "Constellation"; colour = "#88a6e0";
  } else {
    const b = (solar.length ? solar : solarSystem(new Date(), place.lat, place.lon)).find(s => s.name === o.name);
    title = b.name; sub = b.name === "Sun" ? "Our star" : b.name === "Moon" ? "Earth's moon" : "Planet";
    colour = b.name === "Sun" ? "#ffd35a" : "#f2f2e8";
    facts.push(["Brightness", `magnitude ${fmt(b.mag, 1)}${b.name === "Sun" ? "" : seen(b.mag)}`]);
    if (b.name === "Moon") facts.push(["Phase", `${fmt(b.phase * 100)}% lit`]);
    const km = b.distAU * 149597870.7;
    facts.push(["Distance", b.name === "Moon" ? `${fmt(km)} km` : `${fmt(b.distAU, 2)} AU (${fmt(km / 1e6)} million km)`]);
    if (b.name === "Sun") warn = "Never look at the Sun directly or through binoculars: it can blind you.";
  }
  // Where it is right now
  const { alt, az } = objectAltAz(o);
  let where = alt >= 0 ? `${fmt(alt)}° above the horizon, towards the ${compassWord(az)}` : `Below the horizon (${fmt(-alt)}° down, towards the ${compassWord(az)})`;
  if (alt < 0 && o.kind === "solar") {
    const r = nextRise(o.name, new Date(), place.lat, place.lon);
    if (r) where += `. Rises ${r.toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}`;
  }
  facts.push(["Right now", where]);
  return { title, sub, facts, colour, warn, alt, az };
}
function openCard(o) {
  const info = describe(o);
  el("card-dot").style.background = el("card-dot").style.color = info.colour;
  el("card-title").textContent = info.title; el("card-sub").textContent = info.sub;
  const dl = el("card-facts"); dl.replaceChildren();
  for (const [k, v] of info.facts) { const dt = document.createElement("dt"), dd = document.createElement("dd"); dt.textContent = k; dd.textContent = v; dl.append(dt, dd); }
  el("card-warn").hidden = !info.warn; el("card-warn").textContent = info.warn;
  el("sky-card").hidden = false;
}
function closeCard() { if (el) el("sky-card").hidden = true; }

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
  where(name) { return objectAltAz({ kind: "solar", name }); },
  whereStar(name) { const i = cat.stars.name.indexOf(name); return i < 0 ? null : objectAltAz({ kind: "star", i }); },
  place, get declination() { return declination; }, get mode() { return mode; }, get sensorReadings() { return lastSensorTime; },
};
