// The maths behind the Sky tab.
//
// Directions are unit-length arrows (x, y, z). The app uses the "local" frame of the person holding the phone:
//   x = east, y = north, z = straight up.
// Star catalogues give positions as right ascension and declination, which are fixed on the sky. As the Earth
// turns, those positions move across *your* sky, so every second we work out the rotation from catalogue
// coordinates to your local east/north/up, using Astronomy Engine (MIT licence, by Don Cross).
import * as THREE from "three";
import * as Astronomy from "https://cdn.jsdelivr.net/npm/astronomy-engine@2.1.19/esm/astronomy.js";

const DEG = Math.PI / 180;

// A catalogue position (right ascension and declination in degrees) as an arrow in catalogue coordinates.
export function raDecToVector(raDeg, decDeg) {
  const ra = raDeg * DEG, dec = decDeg * DEG;
  return [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)];
}

// The rotation from catalogue coordinates (J2000) to the viewer's east/north/up, at a moment in time.
// Astronomy Engine's "horizon" frame points x north, y west, z up; we reorder that to east, north, up.
export function catalogToLocal(date, lat, lon) {
  const observer = new Astronomy.Observer(lat, lon, 0);
  const r = Astronomy.Rotation_EQJ_HOR(Astronomy.MakeTime(date), observer).rot;
  // RotateVector(r, v).x = r[0][0]*v.x + r[1][0]*v.y + r[2][0]*v.z, and so on.
  const north = [r[0][0], r[1][0], r[2][0]], west = [r[0][1], r[1][1], r[2][1]], up = [r[0][2], r[1][2], r[2][2]];
  const m = new THREE.Matrix4();
  m.set(-west[0], -west[1], -west[2], 0,      // east = minus west
         north[0], north[1], north[2], 0,
         up[0], up[1], up[2], 0,
         0, 0, 0, 1);
  return m;
}

// Where the planets, the Moon and the Sun are right now, as catalogue-coordinate arrows, plus how bright they look.
export const SOLAR_SYSTEM = ["Sun", "Moon", "Mercury", "Venus", "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"];
export function solarSystem(date, lat, lon) {
  const observer = new Astronomy.Observer(lat, lon, 0);
  const time = Astronomy.MakeTime(date);
  return SOLAR_SYSTEM.map(name => {
    const eq = Astronomy.Equator(name, time, observer, false, true);       // J2000 coordinates, seen from your spot
    const ill = Astronomy.Illumination(name, time);
    // phase: how much of the disc is lit (1 = full), used to draw the Moon's shape
    return { name, vec: raDecToVector(eq.ra * 15, eq.dec), mag: ill.mag, phase: ill.phase_fraction, distAU: eq.dist };
  });
}

// When will an object next rise above the horizon? (Used for "below the horizon" messages.)
export function nextRise(name, date, lat, lon) {
  try {
    const r = Astronomy.SearchRiseSet(name, new Astronomy.Observer(lat, lon, 0), +1, Astronomy.MakeTime(date), 2);
    return r ? r.date : null;
  } catch { return null; }
}

// Altitude (degrees above the horizon) and azimuth (compass direction, 0 = north, 90 = east) of a local arrow.
export function altAz(v) {
  const alt = Math.asin(Math.max(-1, Math.min(1, v.z))) / DEG;
  const az = (Math.atan2(v.x, v.y) / DEG + 360) % 360;
  return { alt, az };
}
export function compassWord(az) {
  return ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"][Math.round(az / 45) % 8];
}

// Which way the phone is pointing, from the browser's orientation reading.
// alpha, beta, gamma (degrees) follow the W3C "device orientation" rules: the phone's frame (x right, y up the screen,
// z out of the screen) is turned by Rz(alpha) * Rx(beta) * Ry(gamma) into east/north/up.
// The back camera looks along the phone's -z, which is also where a three.js camera looks, so the camera simply
// takes the phone's rotation. screenAngle accounts for the screen being turned sideways.
const zee = new THREE.Vector3(0, 0, 1);
export function phoneQuaternion(alpha, beta, gamma, screenAngle, out) {
  const euler = new THREE.Euler(beta * DEG, gamma * DEG, alpha * DEG, "ZXY");
  out.setFromEuler(euler);
  out.multiply(new THREE.Quaternion().setFromAxisAngle(zee, -screenAngle * DEG));
  return out;
}

export { THREE, Astronomy };
