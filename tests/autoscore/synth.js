// OKKIE. AutoScore — synthetische camerabeelden van een dartbord met pijlen, alleen voor tests en metingen.
// Pure JavaScript (Node en browser). Een pinhole-camera met optionele tonvervorming (k1), een puntlicht voor
// schaduwen, ruis en lichtsterkte per beeld. De uitkomsten zijn SIMULATIES: ze zeggen iets over de rekenkunde en
// de robuustheid van de motor, niet over echte camerabeelden.
import { RINGS } from '../../js/autoscore/geometry.js';
import { SECTORS } from '../../js/logic.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => mul(a, 1 / Math.hypot(...a));

export function rng(seed = 1) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
export function gauss(r) { return (r() + r() + r() + r() - 2) * 1.732; }

// Camera: positie in bordcoördinaten (mm; bord in z = 0, x rechts, y omlaag, z < 0 vóór het bord), kijkpunt,
// horizontale beeldhoek. Geeft projectie, homografie bord → beeld (zonder vervorming) en vervorming.
export function makeCamera({ width = 960, height = 540, pos = [0, -350, -450], target = [0, 0, 0], fovH = 90, k1 = 0, roll = 0 } = {}) {
  const f = (width / 2) / Math.tan((fovH * Math.PI) / 360);
  const zc = norm(sub(target, pos));
  let xc = norm(cross(zc, [0, -1, 0]));
  let yc = cross(zc, xc);
  if (roll) { const c = Math.cos(roll), s = Math.sin(roll); [xc, yc] = [add(mul(xc, c), mul(yc, s)), add(mul(yc, c), mul(xc, -s))]; }
  const cx = width / 2, cy = height / 2, half = Math.hypot(width, height) / 2;
  const distort = (u, v) => {
    if (!k1) return [u, v];
    const dx = (u - cx) / half, dy = (v - cy) / half, r2 = dx * dx + dy * dy, s = 1 + k1 * r2;
    return [cx + dx * s * half, cy + dy * s * half];
  };
  const toCam = P => { const d = sub(P, pos); return [dot(d, xc), dot(d, yc), dot(d, zc)]; };
  const project = P => { const c = toCam(P); return { ...xy(distort(cx + f * c[0] / c[2], cy + f * c[1] / c[2])), depth: c[2] }; };
  const t = mul([dot(pos, xc), dot(pos, yc), dot(pos, zc)], -1);
  // H = K [r1 r2 t]
  const K = [f, 0, cx, 0, f, cy, 0, 0, 1];
  // [r1 r2 t]: rij i = camera-as i, kolommen = bord-x, bord-y, verschuiving.
  const R = [xc[0], xc[1], t[0], yc[0], yc[1], t[1], zc[0], zc[1], t[2]];
  const H = [];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { let s = 0; for (let k = 0; k < 3; k++) s += K[i * 3 + k] * R[k * 3 + j]; H.push(s); }
  return { width, height, f, pos, project, distort, H: H.map(v => v / H[8]), k1, toCam };
}
const xy = ([x, y]) => ({ x, y });

function boardColor(x, y, palette) {
  const r = Math.hypot(x, y);
  if (r > 232) return palette.wall;
  if (r > RINGS.dOut + 0.6) return palette.surround;
  const a = ((Math.atan2(x, -y) * 180) / Math.PI + 360) % 360;
  const k = Math.floor(((a + 9) % 360) / 18);
  const wireR = [RINGS.db, RINGS.sb, RINGS.tIn, RINGS.tOut, RINGS.dIn, RINGS.dOut];
  for (const R of wireR) if (Math.abs(r - R) < 0.6) return palette.wire;
  if (r <= RINGS.db) return palette.red;
  if (r <= RINGS.sb) return palette.green;
  const off = ((a + 9) % 18 + 18) % 18, toSpoke = Math.min(off, 18 - off);
  if (r * Math.sin((toSpoke * Math.PI) / 180) < 0.5) return palette.wire;
  const even = k % 2 === 0;
  if ((r >= RINGS.tIn && r <= RINGS.tOut) || r >= RINGS.dIn) return even ? palette.red : palette.green;
  return even ? palette.black : palette.cream;
}

export const PALETTE = {
  wall: [118, 108, 96], surround: [22, 22, 24], wire: [175, 175, 170],
  red: [196, 36, 42], green: [24, 132, 72], black: [28, 28, 30], cream: [226, 214, 182],
};

// Achtergrond (bord en muur) één keer renderen per camera en licht, met 2×2 supersampling.
export function renderBoard(cam, { light = [150, -600, -700], palette = PALETTE, ambient = 0.55, rotation = 0 } = {}) {
  const { width: W, height: Hh } = cam;
  const out = new Float32Array(W * Hh * 3);
  const Hi = invert3(cam.H);
  const half = Math.hypot(W, Hh) / 2, cx = W / 2, cy = Hh / 2;
  const undist = (u, v) => {
    if (!cam.k1) return [u, v];
    let dx = (u - cx) / half, dy = (v - cy) / half; const ox = dx, oy = dy;
    for (let i = 0; i < 6; i++) { const s = 1 + cam.k1 * (dx * dx + dy * dy); dx = ox / s; dy = oy / s; }
    return [cx + dx * half, cy + dy * half];
  };
  const cr = Math.cos(rotation), sr = Math.sin(rotation);
  for (let v = 0; v < Hh; v++) for (let u = 0; u < W; u++) {
    let R = 0, G = 0, B = 0;
    for (const [ou, ov] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
      const [uu, vv] = undist(u + ou, v + ov);
      const w = Hi[6] * uu + Hi[7] * vv + Hi[8];
      let x = (Hi[0] * uu + Hi[1] * vv + Hi[2]) / w, y = (Hi[3] * uu + Hi[4] * vv + Hi[5]) / w;
      [x, y] = [x * cr + y * sr, -x * sr + y * cr];
      const c = boardColor(x, y, palette);
      // Belichting: lambert van een puntlicht plus omgevingslicht.
      const L = norm(sub(light, [x, y, 0]));
      const shade = ambient + (1 - ambient) * Math.max(0, -L[2]);
      R += c[0] * shade; G += c[1] * shade; B += c[2] * shade;
    }
    const i = (v * W + u) * 3;
    out[i] = R / 4; out[i + 1] = G / 4; out[i + 2] = B / 4;
  }
  return { cam, light, rgb: out };
}

function invert3(H) {
  const [a, b, c, d, e, f, g, h, i] = H;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C;
  return [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d].map(v => v / det);
}

const FLIGHT_COLORS = [[230, 200, 30], [40, 90, 210], [220, 60, 160], [30, 200, 200], [240, 120, 20]];

// Een pijl: punt (x, y) op het bord, richting naar achteren (z < 0), rol van de flight.
export function makeDart(x, y, r = Math.random, { tilt = 0.18, colorIndex = 0, upward = 0.12 } = {}) {
  const dir = norm([gauss(r) * tilt * 0.6, -upward + gauss(r) * tilt * 0.6, -1]);
  return { x, y, dir, roll: r() * Math.PI, color: FLIGHT_COLORS[colorIndex % FLIGHT_COLORS.length] };
}

// Onderdelen van een pijl in 3D: lijnstukken met dikte (mm) en vlakken (flights).
function dartParts(d) {
  const T = [d.x, d.y, 0], at = s => add(T, mul(d.dir, s));
  const caps = [
    // Stalen punt, de laatste millimeters taps toelopend (zoals een geslepen punt).
    { a: at(0.3), b: at(2), w: 0.7, c: [185, 185, 190] },
    { a: at(2), b: at(5), w: 1.5, c: [185, 185, 190] },
    { a: at(5), b: at(26), w: 2.3, c: [185, 185, 190] },
    { a: at(26), b: at(76), w: 7, c: [92, 92, 98] },
    { a: at(76), b: at(110), w: 4.6, c: [40, 40, 46] },
  ];
  const ref = Math.abs(d.dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let w1 = norm(cross(d.dir, ref)), w2 = norm(cross(d.dir, w1));
  const c = Math.cos(d.roll), s = Math.sin(d.roll);
  [w1, w2] = [add(mul(w1, c), mul(w2, s)), add(mul(w2, c), mul(w1, -s))];
  const polys = [];
  for (const w of [w1, w2, mul(w1, -1), mul(w2, -1)]) {
    polys.push({ pts: [add(at(104), mul(w, 2)), add(at(150), mul(w, 3)), add(at(146), mul(w, 17)), add(at(120), mul(w, 15))], c: d.color });
  }
  return { caps, polys };
}

function fillPoly(img, W, Hh, pts, color, alpha = 1, mode = 'paint', factor = 1) {
  const minX = Math.max(0, Math.floor(Math.min(...pts.map(p => p.x)))), maxX = Math.min(W - 1, Math.ceil(Math.max(...pts.map(p => p.x))));
  const minY = Math.max(0, Math.floor(Math.min(...pts.map(p => p.y)))), maxY = Math.min(Hh - 1, Math.ceil(Math.max(...pts.map(p => p.y))));
  for (let v = minY; v <= maxY; v++) for (let u = minX; u <= maxX; u++) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i], b = pts[j];
      if ((a.y > v + 0.5) !== (b.y > v + 0.5) && u + 0.5 < ((b.x - a.x) * (v + 0.5 - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    if (inside) put(img, W, u, v, color, alpha, mode, factor);
  }
}

function fillCapsule(img, W, Hh, a, b, rad, color, mode = 'paint', factor = 1) {
  const minX = Math.max(0, Math.floor(Math.min(a.x, b.x) - rad - 1)), maxX = Math.min(W - 1, Math.ceil(Math.max(a.x, b.x) + rad + 1));
  const minY = Math.max(0, Math.floor(Math.min(a.y, b.y) - rad - 1)), maxY = Math.min(Hh - 1, Math.ceil(Math.max(a.y, b.y) + rad + 1));
  const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy || 1e-9;
  for (let v = minY; v <= maxY; v++) for (let u = minX; u <= maxX; u++) {
    const px = u + 0.5, py = v + 0.5;
    const t = Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / L2));
    const d = Math.hypot(px - a.x - t * dx, py - a.y - t * dy);
    const cov = Math.max(0, Math.min(1, rad + 0.5 - d));
    if (cov > 0) put(img, W, u, v, color, cov, mode, factor);
  }
}

function put(img, W, u, v, color, alpha, mode, factor) {
  const i = (v * W + u) * 3;
  if (mode === 'shade') { const k = 1 - (1 - factor) * alpha; img[i] *= k; img[i + 1] *= k; img[i + 2] *= k; return; }
  img[i] += (color[0] - img[i]) * alpha; img[i + 1] += (color[1] - img[i + 1]) * alpha; img[i + 2] += (color[2] - img[i + 2]) * alpha;
}

// Eén beeld: achtergrond + schaduwen + pijlen (+ optioneel een hand) + ruis en lichtsterkte. Geeft RGBA zoals ImageData.
// Licht: gain (helderheid), tint [r,g,b] (kleurzweem, bv. warm LED-licht), gamma, gradient (lichtval van boven naar
// onder: 0 = gelijkmatig, 0.5 = onderkant half zo licht), glare { x, y, r, k } (fel licht in beeld, overstraling).
export function renderFrame(base, darts, { seed = 1, noise = 2.5, gain = 1, hand = null, shadow = 0.6, tint = null, gamma = 1, gradient = 0, glare = null } = {}) {
  const { cam, light } = base;
  const W = cam.width, Hh = cam.height;
  const img = new Float32Array(base.rgb);
  const prims = [];
  for (const d of darts) {
    const { caps, polys } = dartParts(d);
    // Schaduw: punten vanuit het licht op het bordvlak projecteren.
    const sh = P => { const s = light[2] / (light[2] - P[2]); return cam.project(add(light, mul(sub(P, light), s))); };
    if (shadow < 1) {
      for (const c of caps) { const a = sh(c.a), b = sh(c.b); fillCapsule(img, W, Hh, a, b, Math.max(0.6, (c.w * cam.f) / a.depth / 2 * 1.3), null, 'shade', shadow); }
      for (const p of polys) fillPoly(img, W, Hh, p.pts.map(sh), null, 0.8, 'shade', shadow + (1 - shadow) * 0.3);
    }
    for (const c of caps) { const a = cam.project(c.a), b = cam.project(c.b); prims.push({ depth: (a.depth + b.depth) / 2, draw: () => fillCapsule(img, W, Hh, a, b, Math.max(0.5, (c.w * cam.f) / ((a.depth + b.depth) / 2) / 2), c.c) }); }
    for (const p of polys) { const q = p.pts.map(cam.project); prims.push({ depth: q.reduce((s, x) => s + x.depth, 0) / q.length, draw: () => fillPoly(img, W, Hh, q, p.c, 0.95) }); }
  }
  prims.sort((a, b) => b.depth - a.depth).forEach(p => p.draw());
  if (hand) fillCapsule(img, W, Hh, { x: hand.x, y: hand.y }, { x: hand.x + hand.dx, y: hand.y + hand.dy }, hand.r, [205, 160, 130]);
  const out = new Uint8ClampedArray(W * Hh * 4);
  const r = rng(seed);
  const tr = tint ? tint[0] : 1, tg = tint ? tint[1] : 1, tb = tint ? tint[2] : 1;
  const tone = gamma === 1 ? v => v : v => 255 * Math.pow(Math.max(0, v) / 255, 1 / gamma);
  for (let i = 0, j = 0; i < img.length; i += 3, j += 4) {
    const p = i / 3, y = Math.floor(p / W), x = p - y * W;
    let g = gain * (1 - gradient * (y / Hh));
    let add = 0;
    if (glare) { const d = Math.hypot(x - glare.x, y - glare.y); add = 255 * glare.k * Math.exp(-((d / glare.r) ** 2)); }
    out[j] = tone(img[i] * g * tr + add) + gauss(r) * noise;
    out[j + 1] = tone(img[i + 1] * g * tg + add) + gauss(r) * noise;
    out[j + 2] = tone(img[i + 2] * g * tb + add) + gauss(r) * noise;
    out[j + 3] = 255;
  }
  return { data: out, width: W, height: Hh };
}

// Willekeurige pijlpositie: verdeeld over het hele bord, met extra kans op doubles, triples en de bull.
export function randomTarget(r) {
  const k = r();
  const sector = Math.floor(r() * 20), aJ = (r() - 0.5) * 16;
  const ang = sector * 18 + aJ;
  let rad;
  if (k < 0.22) rad = RINGS.tIn + 0.6 + r() * (RINGS.tOut - RINGS.tIn - 1.2);
  else if (k < 0.42) rad = RINGS.dIn + 0.6 + r() * (RINGS.dOut - RINGS.dIn - 1.2);
  else if (k < 0.5) rad = r() * (RINGS.db - 0.6);
  else if (k < 0.58) rad = RINGS.db + 0.6 + r() * (RINGS.sb - RINGS.db - 1.2);
  else if (k < 0.62) rad = RINGS.dOut + 4 + r() * 40;              // mis, naast de dubbel
  else rad = RINGS.sb + 1 + r() * (RINGS.dIn - RINGS.sb - 2);
  const a = (ang * Math.PI) / 180;
  return { x: rad * Math.sin(a), y: -rad * Math.cos(a) };
}

export { SECTORS };
