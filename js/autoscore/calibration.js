// OKKIE. AutoScore — kalibratie: de verbinding tussen het camerabeeld en het bord.
// - Handmatig: vier punten op de buitenrand van de dubbelring (midden van 20, 6, 3 en 11), eventueel de bull.
// - Automatisch: de rode en groene ringen zoeken, de overgangen rood/groen (dat zijn de spaken) in de dubbel- en
//   triplering opmeten en daar 40 puntparen van maken. Daarbij ook de tonvervorming van een groothoeklens (k1).
// - Beoordeling: hangt de camera te dichtbij, te ver, te recht of te schuin?
// Werkt op ImageData-achtige objecten { data: RGBA, width, height }; geen DOM nodig.
import * as Hm from './homography.js';
import { CAL_POINTS, RINGS, boardPoint } from './geometry.js';

// ---------- Cameramodel: homografie + radiale vervorming ----------
export function makeModel({ width, height, H, k1 = 0 }) {
  const Hinv = Hm.invert(H);
  const cx = width / 2, cy = height / 2, half = Math.hypot(width, height) / 2;
  const distort = (u, v) => {
    if (!k1) return { x: u, y: v };
    const dx = (u - cx) / half, dy = (v - cy) / half, s = 1 + k1 * (dx * dx + dy * dy);
    return { x: cx + dx * s * half, y: cy + dy * s * half };
  };
  const undistort = (u, v) => {
    if (!k1) return { x: u, y: v };
    let dx = (u - cx) / half, dy = (v - cy) / half; const ox = dx, oy = dy;
    for (let i = 0; i < 8; i++) { const s = 1 + k1 * (dx * dx + dy * dy); dx = ox / s; dy = oy / s; }
    return { x: cx + dx * half, y: cy + dy * half };
  };
  return {
    width, height, H, Hinv, k1,
    toImage(x, y) { const p = Hm.apply(H, x, y); return distort(p.x, p.y); },
    toBoard(u, v) { const p = undistort(u, v); return Hm.apply(Hinv, p.x, p.y); },
    // Model voor een beeld met een andere resolutie (zelfde camera): alles schaalt mee.
    resized(w, h) {
      if (w === width && h === height) return this;
      return makeModel({ width: w, height: h, H: Hm.multiply(Hm.scale(w / width, h / height), H).map((v, _, a) => v / a[8]), k1 });
    },
    toJSON() { return { width, height, H: H.map(v => +v.toPrecision(10)), k1: +k1.toFixed(5) }; },
  };
}

export function modelFromJSON(j) {
  if (!j || !Array.isArray(j.H) || j.H.length !== 9 || !(j.width > 0) || !(j.height > 0)) return null;
  return makeModel(j);
}

// ---------- Handmatig ----------
// imagePoints: [{x, y}] in pixels, in de volgorde van CAL_POINTS (20, 6, 3, 11), optioneel als vijfde de bull.
export function fromManualPoints(imagePoints, width, height, k1 = 0) {
  const pts = imagePoints.slice(0, 5);
  if (pts.length < 4) return null;
  const board = CAL_POINTS.map(p => ({ x: p.x, y: p.y }));
  if (pts.length === 5) board.push({ x: 0, y: 0 });
  const base = makeModel({ width, height, H: [1, 0, 0, 0, 1, 0, 0, 0, 1], k1 });
  const img = pts.map(p => (k1 ? undistortWith(base, p) : p));
  const H = Hm.fromPoints(board, img);
  return H ? makeModel({ width, height, H, k1 }) : null;
}
function undistortWith(model, p) {
  // toBoard met de eenheidsmatrix geeft precies het onvervormde punt terug.
  return model.toBoard(p.x, p.y);
}

// Standaardplek van de vier punten voor een eerste voorstel (bord ongeveer in het midden van het beeld).
export function defaultPoints(width, height) {
  const r = Math.min(width, height) * 0.32, cx = width / 2, cy = height / 2;
  return [{ x: cx, y: cy - r }, { x: cx + r, y: cy }, { x: cx, y: cy + r }, { x: cx - r, y: cy }];
}

// ---------- Automatisch ----------
function colorClass(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  if (mx < 45 || mx - mn < 38) return 0;
  if (r === mx && r > g * 1.45 && r > b * 1.35) return 1;            // rood
  if (g === mx && g > r * 1.25 && g > b * 1.02) return -1;           // groen
  return 0;
}

// Lichtcorrectie vóór de kleurherkenning. Een vaste drempel werkt niet bij weinig licht, warm LED-licht, een
// lamp in beeld (tegenlicht) of licht dat van boven naar onder afneemt. Daarom: (1) witbalans uit de neutrale
// delen van het beeld (muur, zwart en crème van het bord) en (2) een plaatselijke versterking per blok, zodat het
// lichtste deel van elk blok ongeveer even licht wordt. Geeft een functie (r, g, b, x, y) → klasse.
function lightCorrection(img, { wb = true, local = true } = {}) {
  const W = img.width, H = img.height, s = Math.max(1, Math.ceil(W / 240));
  const w = Math.floor(W / s), h = Math.floor(H / s);
  const lum = new Float32Array(w * h);
  let sr = 0, sg = 0, sb = 0, n = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = ((y * s + (s >> 1)) * W + x * s + (s >> 1)) * 4;
    const r = img.data[k], g = img.data[k + 1], b = img.data[k + 2];
    lum[y * w + x] = 0.299 * r + 0.587 * g + 0.114 * b;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx > 12 && mx < 245 && mx - mn < 0.45 * mx) { sr += r; sg += g; sb += b; n++; }
  }
  let gr = 1, gg = 1, gb = 1;
  if (wb && n > 50) {
    const m = (sr + sg + sb) / 3;
    gr = Math.min(1.8, Math.max(0.55, m / Math.max(1, sr)));
    gg = Math.min(1.8, Math.max(0.55, m / Math.max(1, sg)));
    gb = Math.min(1.8, Math.max(0.55, m / Math.max(1, sb)));
  }
  // Plaatselijke versterking: blokken van ±1/8 beeldbreedte, 90e percentiel van de helderheid → doel 200.
  const B = Math.max(6, Math.round(w / 8)), bw = Math.ceil(w / B), bh = Math.ceil(h / B);
  const gain = new Float32Array(bw * bh).fill(1);
  if (local) for (let j = 0; j < bh; j++) for (let i = 0; i < bw; i++) {
    const v = [];
    for (let y = j * B; y < Math.min(h, (j + 1) * B); y++) for (let x = i * B; x < Math.min(w, (i + 1) * B); x++) v.push(lum[y * w + x]);
    v.sort((a, c) => a - c);
    const p90 = v[Math.floor(v.length * 0.9)] || 255;
    gain[j * bw + i] = Math.min(6, Math.max(1, 200 / Math.max(20, p90)));
  }
  // 3×3 minimum: een donker blok naast een licht blok niet overmatig versterken (randen van een lamp, de kast).
  const g2 = new Float32Array(gain.length);
  for (let j = 0; j < bh; j++) for (let i = 0; i < bw; i++) {
    let m = Infinity;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const a = i + di, b = j + dj; if (a >= 0 && b >= 0 && a < bw && b < bh) m = Math.min(m, gain[b * bw + a] * (di || dj ? 1.6 : 1)); }
    g2[j * bw + i] = m;
  }
  const gainAt = (x, y) => {
    const fx = Math.min(bw - 1, Math.max(0, x / s / B - 0.5)), fy = Math.min(bh - 1, Math.max(0, y / s / B - 0.5));
    const i = Math.min(bw - 2, Math.floor(fx)), j = Math.min(bh - 2, Math.floor(fy));
    if (bw < 2 || bh < 2) return g2[0];
    const ax = fx - i, ay = fy - j;
    return g2[j * bw + i] * (1 - ax) * (1 - ay) + g2[j * bw + i + 1] * ax * (1 - ay) + g2[(j + 1) * bw + i] * (1 - ax) * ay + g2[(j + 1) * bw + i + 1] * ax * ay;
  };
  const cls = (r, g, b, x, y) => { const k = local ? gainAt(x, y) : 1; return colorClass(r * gr * k, g * gg * k, b * gb * k); };
  cls.info = { wb: [gr, gg, gb].map(v => +v.toFixed(2)), gainMax: +Math.max(...g2).toFixed(2), gainMin: +Math.min(...g2).toFixed(2) };
  return cls;
}
const PLAIN = (r, g, b) => colorClass(r, g, b);
PLAIN.info = { wb: [1, 1, 1], gainMax: 1, gainMin: 1 };

// Gekleurde vlakken die geen vak van het bord kunnen zijn weghalen: alles wat de beeldrand raakt of groter is dan
// een paar procent van het beeld (rode balk, groene plant, lamp met kleurzweem). Een vak van de dubbel- of
// triplering is zelfs bij een beeldvullend bord kleiner dan 0,5% van het beeld.
function dropLargeBlobs(ds) {
  const { cls, w, h } = ds, seen = new Uint8Array(w * h), stack = [], comp = [];
  const maxArea = w * h * 0.012;
  let x0, x1, y0, y1;
  for (let i = 0; i < w * h; i++) {
    if (!cls[i] || seen[i]) continue;
    const c = cls[i]; let edge = false; x0 = w; x1 = 0; y0 = h; y1 = 0; comp.length = 0; stack.push(i); seen[i] = 1;
    while (stack.length) {
      const q = stack.pop(); comp.push(q);
      const x = q % w, y = (q - x) / w;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) edge = true;
      if (x > 0 && !seen[q - 1] && cls[q - 1] === c) { seen[q - 1] = 1; stack.push(q - 1); }
      if (x < w - 1 && !seen[q + 1] && cls[q + 1] === c) { seen[q + 1] = 1; stack.push(q + 1); }
      if (y > 0 && !seen[q - w] && cls[q - w] === c) { seen[q - w] = 1; stack.push(q - w); }
      if (y < h - 1 && !seen[q + w] && cls[q + w] === c) { seen[q + w] = 1; stack.push(q + w); }
    }
    // Een vak is hooguit ±1/3 van de bordstraal lang; een lange smalle streep (balk, kozijn, kabel) is geen vak.
    // Aan de beeldrand alleen grotere stukken weg (muur, balk): een stukje ring dat net in beeld valt blijft staan.
    if ((edge && comp.length > maxArea * 0.25) || comp.length > maxArea || Math.max(x1 - x0, y1 - y0) > 0.22 * Math.min(w, h)) for (const q of comp) cls[q] = 0;
  }
}

// Het bord is de plek waar rood en groen vlak naast elkaar liggen (spaken in dubbel- en triplering). Losse rode of
// groene dingen (balk, kabel, flight aan de kast) hebben dat niet. Midden en omvang bepalen uit die gemengde
// pixels en alles verder weg negeren.
function keepNearMixed(ds) {
  const { cls, w, h } = ds, W1 = w + 1;
  const IR = new Int32Array(W1 * (h + 1)), IG = new Int32Array(W1 * (h + 1));
  for (let y = 0; y < h; y++) {
    let r = 0, g = 0;
    for (let x = 0; x < w; x++) {
      const c = cls[y * w + x]; if (c === 1) r++; else if (c === -1) g++;
      IR[(y + 1) * W1 + x + 1] = IR[y * W1 + x + 1] + r; IG[(y + 1) * W1 + x + 1] = IG[y * W1 + x + 1] + g;
    }
  }
  const hw = Math.max(4, Math.round(Math.min(w, h) / 40));
  const box = (I, x, y) => { const a = Math.max(0, x - hw), b = Math.max(0, y - hw), c = Math.min(w, x + hw + 1), d = Math.min(h, y + hw + 1); return I[d * W1 + c] - I[b * W1 + c] - I[d * W1 + a] + I[b * W1 + a]; };
  const mx = [], my = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = cls[y * w + x]; if (!c) continue;
    if (box(c === 1 ? IG : IR, x, y) > 0) { mx.push(x); my.push(y); }
  }
  if (mx.length < 60) return;
  const med = a => a.slice().sort((p, q) => p - q)[a.length >> 1];
  let cx = med(mx), cy = med(my);
  for (let it = 0; it < 2; it++) {
    const d = mx.map((x, i) => Math.hypot(x - cx, my[i] - cy)), lim = med(d) * 2;
    const sx = [], sy = []; for (let i = 0; i < mx.length; i++) if (d[i] <= lim) { sx.push(mx[i]); sy.push(my[i]); }
    if (sx.length < 40) break; cx = med(sx); cy = med(sy);
  }
  const d = mx.map((x, i) => Math.hypot(x - cx, my[i] - cy)).sort((a, b) => a - b);
  const lim = d[Math.floor(d.length * 0.9)] * 1.6;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (cls[y * w + x] && Math.hypot(x - cx, y - cy) > lim) cls[y * w + x] = 0;
}

// Verkleinen voor de zoekstap (snel en ongevoelig voor ruis).
function downscale(img, maxW, clf = PLAIN) {
  const s = Math.max(1, Math.ceil(img.width / maxW));
  const w = Math.floor(img.width / s), h = Math.floor(img.height / s);
  const cls = new Int8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let R = 0, G = 0, B = 0;
    for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) { const k = ((y * s + j) * img.width + x * s + i) * 4; R += img.data[k]; G += img.data[k + 1]; B += img.data[k + 2]; }
    const n = s * s;
    cls[y * w + x] = clf(R / n, G / n, B / n, (x + 0.5) * s, (y + 0.5) * s);
  }
  return { cls, w, h, s };
}

function fitEllipse(pts) {
  // Algemene kegelsnede a x² + b xy + c y² + d x + e y = 1 (kleinste kwadraten), daarna midden en assen.
  const n = pts.length; if (n < 6) return null;
  const mx = pts.reduce((s, p) => s + p.x, 0) / n, my = pts.reduce((s, p) => s + p.y, 0) / n;
  const A = Array.from({ length: 5 }, () => new Array(5).fill(0)), bb = new Array(5).fill(0);
  for (const p of pts) {
    const x = p.x - mx, y = p.y - my, row = [x * x, x * y, y * y, x, y];
    for (let i = 0; i < 5; i++) { bb[i] += row[i]; for (let j = 0; j < 5; j++) A[i][j] += row[i] * row[j]; }
  }
  const sol = solveN(A, bb); if (!sol) return null;
  const [a, b, c, d, e] = sol;
  const den = 4 * a * c - b * b; if (den <= 0) return null;
  const x0 = (b * e - 2 * c * d) / den, y0 = (b * d - 2 * a * e) / den;
  return { cx: x0 + mx, cy: y0 + my, conic: [a, b, c, d, e], mx, my };
}
function solveN(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-14) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}
// Straal van de ellips vanuit het midden in richting θ.
function ellipseRadius(el, theta) {
  const [a, b, c, d, e] = el.conic, ux = Math.cos(theta), uy = Math.sin(theta);
  const x0 = el.cx - el.mx, y0 = el.cy - el.my;
  // (x0 + t ux, y0 + t uy) invullen: A t² + B t + C = 0
  const A = a * ux * ux + b * ux * uy + c * uy * uy;
  const B = 2 * a * x0 * ux + b * (x0 * uy + y0 * ux) + 2 * c * y0 * uy + d * ux + e * uy;
  const C = a * x0 * x0 + b * x0 * y0 + c * y0 * y0 + d * x0 + e * y0 - 1;
  const disc = B * B - 4 * A * C; if (disc < 0 || !A) return NaN;
  return (-B + Math.sqrt(disc)) / (2 * A);
}

// Hoek van een beeldpunt in het vlak waarin de ellips een cirkel is (rechtsom, y omlaag, zoals in het beeld).
function normalizedAngle(el) {
  const [a, b, c] = el.conic;
  // Eigenwaarden/vectoren van [[a, b/2], [b/2, c]]: schaal langs de assen zodat de ellips rond wordt.
  const t = Math.atan2(b, a - c) / 2, ct = Math.cos(t), st = Math.sin(t);
  const l1 = a * ct * ct + b * ct * st + c * st * st, l2 = a * st * st - b * ct * st + c * ct * ct;
  const s1 = Math.sqrt(Math.abs(l1)), s2 = Math.sqrt(Math.abs(l2));
  return p => {
    const x = p.x - el.cx, y = p.y - el.cy, u = (x * ct + y * st) * s1, v = (-x * st + y * ct) * s2;
    return Math.atan2(v, u) + t;
  };
}

// Kleur langs een gesloten kromme: overgangen rood ↔ groen met subpixel-positie.
function transitionsAlong(sample, n = 1440) {
  const vals = [];
  for (let i = 0; i < n; i++) vals.push(sample(i / n));
  // Opvullen van korte gaten (draad, ruis) met de laatst geziene kleur.
  const filled = vals.slice();
  let last = 0;
  for (let k = 0; k < 2 * n; k++) { const i = k % n; if (filled[i] !== 0) last = filled[i]; else if (last && k >= n) filled[i] = last; else if (last) filled[i] = last; }
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = filled[i], b = filled[(i + 1) % n];
    if (a && b && a !== b) {
      // midden van het gat tussen de laatste a en de eerste b in de ruwe waarden
      let j = i; while (vals[j % n] === 0 && j > i - 12) j--;
      let k = i + 1; while (vals[k % n] === 0 && k < i + 13) k++;
      out.push({ t: (((j + k) / 2 + 0.5) / n) % 1, from: a, to: b });
    }
  }
  return out;
}

function classAt(img, x, y, clf = img.clf || PLAIN) {
  const xi = Math.round(x), yi = Math.round(y);
  if (xi < 1 || yi < 1 || xi >= img.width - 1 || yi >= img.height - 1) return 0;
  let R = 0, G = 0, B = 0;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const k = ((yi + j) * img.width + xi + i) * 4; R += img.data[k]; G += img.data[k + 1]; B += img.data[k + 2]; }
  return clf(R / 9, G / 9, B / 9, xi, yi);
}

// Overgangen langs de geprojecteerde cirkel met straal r (mm) toewijzen aan spaken (vaste hoeken 9 + 18 i).
function spokePoints(img, model, r) {
  const tr = transitionsAlong(t => { const p = model.toImage(r * Math.sin(t * 2 * Math.PI), -r * Math.cos(t * 2 * Math.PI)); return classAt(img, p.x, p.y); });
  const pts = [];
  for (const q of tr) {
    const ang = q.t * 360;                            // bordhoek volgens het huidige model
    const i = Math.round((ang - 9) / 18);
    const spoke = ((i % 20) + 20) % 20, expect = 9 + 18 * spoke;
    let dAng = Math.abs(ang - expect); dAng = Math.min(dAng, 360 - dAng);
    // Rood → groen met de klok mee hoort bij een even vak links van de spaak.
    const okColor = (spoke % 2 === 0) === (q.from === 1);
    if (dAng > 6 || !okColor) continue;
    const p = model.toImage(r * Math.sin(q.t * 2 * Math.PI), -r * Math.cos(q.t * 2 * Math.PI));
    pts.push({ board: boardPoint(expect, r), img: p, spoke });
  }
  return pts;
}

// Randen van de dubbel- en triplering langs de straal door het midden van elk vak. De spaakpunten leggen alleen de
// hoeken vast; deze punten leggen de schaal in de straalrichting vast. Binnen- én buitenrand samen heffen een
// kleurrand die door onscherpte iets uitloopt grotendeels op.
function ringEdgePoints(img, model) {
  const pts = [], step = 0.5;
  const edges = [[RINGS.tIn, RINGS.tOut], [RINGS.dIn, RINGS.dOut]];
  for (let s = 0; s < 20; s++) {
    const a = s * 18, sa = Math.sin((a * Math.PI) / 180), ca = Math.cos((a * Math.PI) / 180);
    const cls = r => { const p = model.toImage(r * sa, -r * ca); return classAt(img, p.x, p.y) !== 0; };
    for (const [rin, rout] of edges) {
      // Binnenrand: eerste gekleurde stap van binnenuit; buitenrand: laatste gekleurde stap.
      let first = null, last = null;
      for (let r = rin - 8; r <= rout + 8; r += step) if (cls(r)) { if (first === null) first = r; last = r; }
      if (first === null || first <= rin - 8 || last >= rout + 8) continue;
      // Tussen de gevonden randen moet het grotendeels gekleurd zijn, en de breedte moet kloppen.
      const w = last - first + step, expect = rout - rin;
      if (Math.abs(w - expect) > Math.max(3, expect * 0.35)) continue;
      for (const [r, board] of [[first - step / 2, rin], [last + step / 2, rout]]) {
        pts.push({ board: { x: board * sa, y: -board * ca }, img: model.toImage(r * sa, -r * ca) });
      }
    }
  }
  return pts;
}

function solveModel(pairs, width, height, k1) {
  const base = makeModel({ width, height, H: [1, 0, 0, 0, 1, 0, 0, 0, 1], k1 });
  const und = pairs.map(p => base.toBoard(p.img.x, p.img.y));
  const res = Hm.fromPointsRobust(pairs.map(p => p.board), und, { threshold: Math.max(2, width / 300), iterations: 200 });
  if (!res.H) return null;
  const model = makeModel({ width, height, H: res.H, k1 });
  const errs = res.inliers.map(i => { const q = model.toImage(pairs[i].board.x, pairs[i].board.y); return Math.hypot(q.x - pairs[i].img.x, q.y - pairs[i].img.y); });
  return { model, inliers: res.inliers.length, error: errs.reduce((a, b) => a + b, 0) / (errs.length || 1) };
}

// Probeert eerst zonder lichtcorrectie (snelst, en bij goed licht het nauwkeurigst), daarna met witbalans en
// plaatselijke versterking. De beste uitkomst wint; info.light zegt welke correctie nodig was.
export function autoCalibrate(img, { lens = true } = {}) {
  const tries = [
    { name: 'normaal', clf: PLAIN },
    { name: 'gecorrigeerd', clf: lightCorrection(img, { wb: true, local: true }) },
    { name: 'versterkt', clf: lightCorrection(img, { wb: false, local: true }) },
    { name: 'witbalans', clf: lightCorrection(img, { wb: true, local: false }) },
  ];
  let best = null;
  for (const t of tries) {
    const r = calibrateWith({ data: img.data, width: img.width, height: img.height, clf: t.clf }, lens);
    r.light = { name: t.name, ...t.clf.info };
    const rank = x => (x.ok ? 1e6 : 0) + (x.inliers || 0) * 10 - (x.error || 0);
    if (!best || rank(r) > rank(best)) best = r;
    if (r.ok && r.inliers >= 30) break;
  }
  if (!best.ok) {
    // Duidelijkere melding als het licht de oorzaak is.
    const L = lumaStats(img);
    if (L.median < 30) best.reason = 'Te donker om het bord te herkennen. Doe meer licht aan of zet de punten zelf.';
    else if (L.clipped > 0.12) best.reason = 'Te veel fel licht in beeld (lamp of raam). Draai de camera iets weg van de lamp.';
  }
  return best;
}

export function lumaStats(img, step = 7) {
  const v = []; let clipped = 0;
  for (let i = 0; i < img.width * img.height; i += step) {
    const k = i * 4, l = 0.299 * img.data[k] + 0.587 * img.data[k + 1] + 0.114 * img.data[k + 2];
    v.push(l); if (l > 250) clipped++;
  }
  v.sort((a, b) => a - b);
  return { median: v[v.length >> 1], p5: v[Math.floor(v.length * 0.05)], p95: v[Math.floor(v.length * 0.95)], clipped: clipped / v.length };
}

function calibrateWith(img, lens) {
  const W = img.width, H = img.height;
  const ds = downscale(img, 480, img.clf);
  dropLargeBlobs(ds);
  keepNearMixed(ds);
  // 1. Gekleurde pixels → ruw midden (mediaan).
  const xs = [], ys = [];
  for (let y = 0; y < ds.h; y++) for (let x = 0; x < ds.w; x++) if (ds.cls[y * ds.w + x]) { xs.push(x); ys.push(y); }
  if (xs.length < 200) return { ok: false, reason: 'Geen dartbord gevonden: zie ik de rode en groene ringen goed?' };
  const med = a => a.slice().sort((p, q) => p - q)[a.length >> 1];
  let cx = med(xs), cy = med(ys);
  // Twee keer opnieuw rond het midden: losse gekleurde dingen verder weg tellen dan niet meer mee.
  for (let it = 0; it < 2; it++) {
    const d = xs.map((x, i) => Math.hypot(x - cx, ys[i] - cy)), lim = med(d) * 2.2;
    const sx = [], sy = [];
    for (let i = 0; i < xs.length; i++) if (d[i] <= lim) { sx.push(xs[i]); sy.push(ys[i]); }
    if (sx.length < 100) break;
    cx = med(sx); cy = med(sy);
  }
  // 2. Buitenrand van de dubbelring: per richting het verste gekleurde punt vóór een lang gat.
  const edge = [];
  for (let k = 0; k < 360; k++) {
    const th = (k * Math.PI) / 180, ux = Math.cos(th), uy = Math.sin(th);
    let lastHit = -1, gap = 0, exit = -1;
    for (let t = 1; t < Math.max(ds.w, ds.h); t++) {
      const x = Math.round(cx + ux * t), y = Math.round(cy + uy * t);
      if (x < 0 || y < 0 || x >= ds.w || y >= ds.h) { exit = t; break; }
      // Tussen triple- en dubbelring zit bij een schuine camera tot ongeveer 0,9 × de afgelegde afstand zonder kleur.
      if (ds.cls[y * ds.w + x]) { lastHit = t; gap = 0; } else if (lastHit > 0 && ++gap > Math.max(lastHit * 1.1, Math.min(ds.w, ds.h) * 0.25)) break;
    }
    // Loopt de straal de rand van het beeld uit zonder dat er na de laatste kleur een flink stuk zwart (de rand van
    // het bord) te zien was, dan valt de dubbelring hier buiten beeld en is dit geen randpunt.
    if (exit > 0 && exit - lastHit < Math.max(4, lastHit * 0.25)) continue;
    if (lastHit > 3) edge.push({ x: (cx + ux * lastHit + 0.5) * ds.s, y: (cy + uy * lastHit + 0.5) * ds.s, th });
  }
  let el = fitEllipse(edge);
  if (!el) return { ok: false, reason: 'De rand van het bord is niet goed te zien.' };
  // Uitschieters (bv. een rode muur of een pijl) eruit en opnieuw passen.
  for (let it = 0; it < 2; it++) {
    const keep = edge.filter(p => { const r = ellipseRadius(el, Math.atan2(p.y - el.cy, p.x - el.cx)); return Math.abs(Math.hypot(p.x - el.cx, p.y - el.cy) - r) < Math.max(4, r * 0.04); });
    if (keep.length < 40) break;
    const e2 = fitEllipse(keep); if (e2) el = e2;
  }
  // 3. Eerste overgangen op de middellijn van de dubbelring (schaal 166/170 vanuit het ellipsmidden).
  // Gemeten straal van de buitenrand per graad (volgt ook lensvervorming), met de ellips als aanvulling.
  const bins = Array.from({ length: 360 }, () => []);
  for (const p of edge) {
    const th = Math.atan2(p.y - el.cy, p.x - el.cx), r = Math.hypot(p.x - el.cx, p.y - el.cy), re = ellipseRadius(el, th);
    if (Math.abs(r - re) < re * 0.06) bins[((Math.round((th * 180) / Math.PI) % 360) + 360) % 360].push(r);
  }
  const raw = bins.map((b, i) => (b.length ? b.sort((a, c) => a - c)[b.length >> 1] : ellipseRadius(el, (i * Math.PI) / 180)));
  const edgeR = raw.map((_, i) => { const w = []; for (let d = -4; d <= 4; d++) w.push(raw[(i + d + 360) % 360]); return w.sort((a, c) => a - c)[4]; });
  const radiusAt = th => {
    const a = (((th * 180) / Math.PI) % 360 + 360) % 360, i = Math.floor(a), f = a - i;
    return edgeR[i] * (1 - f) + edgeR[(i + 1) % 360] * f;
  };
  // Langs een band (niet één lijn) kijken: robuust als de rand niet precies klopt.
  const sampleRing = (k0, k1) => transitionsAlong(t => {
    const th = t * 2 * Math.PI - Math.PI / 2;      // start boven, met de klok mee (y omlaag)
    const R = radiusAt(th);
    let red = 0, green = 0;
    for (let i = 0; i < 5; i++) {
      const r = R * (k0 + ((k1 - k0) * i) / 4), c = classAt(img, el.cx + Math.cos(th) * r, el.cy + Math.sin(th) * r);
      if (c === 1) red++; else if (c === -1) green++;
    }
    return red > green ? 1 : green > red ? -1 : 0;
  });
  const dbl = sampleRing(0.952, 0.992);
  if (dbl.length < 12 || !dbl.some(q => q.from === 1 && q.to === -1)) return { ok: false, reason: 'De vakken van het bord zijn niet goed te onderscheiden. Meer licht of de punten zelf zetten.' };
  // Welke overgang is spaak 20|1? Het kleurpatroon herhaalt zich elke 36°, dus 10 mogelijkheden. Voor elke
  // mogelijkheid de homografie berekenen en de stand kiezen waarbij de 20 het best boven ligt (bord rechtop).
  const ptOf = q => { const th = q.t * 2 * Math.PI - Math.PI / 2, r = radiusAt(th) * (166 / 170); return { x: el.cx + Math.cos(th) * r, y: el.cy + Math.sin(th) * r }; };
  // Hoeveel spaken liggen er tussen twee gevonden overgangen? Valt een deel van het bord buiten beeld (of achter
  // een pijl), dan ontbreken er overgangen; tellen per overgang zou dan de verkeerde spaken koppelen. De hoek in het
  // 'rondgemaakte' ellipsvlak (affiene benadering van het bord) geeft het aantal stappen van 18°, en de kleuren
  // zeggen of dat aantal even of oneven moet zijn.
  const normAng = normalizedAngle(el);
  const angs = dbl.map(q => normAng(ptOf(q)));
  const idx = [0];
  for (let i = 1; i < dbl.length; i++) {
    let d = ((angs[i] - angs[i - 1]) * 180) / Math.PI; d = ((d % 360) + 360) % 360;
    let st = Math.max(1, Math.round(d / 18));
    const odd = dbl[i].from !== dbl[i - 1].from;
    if ((st % 2 === 1) !== odd) st = d / 18 > st ? st + 1 : Math.max(odd ? 1 : 2, st - 1);
    idx.push(idx[i - 1] + st);
  }
  // Alle tien standen proberen waarbij de kleuren kloppen (even spaak = van rood naar groen). Niet alleen vanaf een
  // gevonden overgang: de spaak 20|1 kan zelf buiten beeld vallen.
  const cands = [];
  for (let o = 0; o < 20; o++) {
    if (((idx[0] + o) % 2 === 0) !== (dbl[0].from === 1)) continue;
    const pairs = [];
    for (let j = 0; j < dbl.length; j++) {
      const k = (idx[j] + o) % 20;
      pairs.push({ board: boardPoint(9 + 18 * k, 166), img: ptOf(dbl[j]) });
    }
    const s1 = solveModel(pairs, W, H, 0);
    if (!s1) continue;
    const c = s1.model.toImage(0, 0), top = s1.model.toImage(0, -150);
    s1.up = (c.y - top.y) / (Math.hypot(top.x - c.x, top.y - c.y) || 1);   // 1 = recht omhoog in beeld
    cands.push(s1);
  }
  const maxIn = Math.max(0, ...cands.map(c => c.inliers));
  const sol = cands.filter(c => c.inliers >= maxIn - 4).sort((a, b) => b.up - a.up)[0] || null;
  if (!sol) return { ok: false, reason: 'De vakken van het bord zijn niet goed te onderscheiden. Meer licht of de punten zelf zetten.' };
  // 4. Verfijnen langs de echte geprojecteerde cirkels (dubbel- en triplering), en de lens.
  const refine = (model, k1) => {
    const pts = [...spokePoints(img, model, 166), ...spokePoints(img, model, 103), ...ringEdgePoints(img, model)];
    return pts.length >= 12 ? { pts, sol: solveModel(pts, W, H, k1) } : null;
  };
  let best = { ...sol, k1: 0 };
  for (let it = 0; it < 3; it++) {
    const r = refine(best.model, best.k1);
    if (r?.sol && r.sol.inliers >= 12) best = { ...r.sol, k1: best.k1, pts: r.pts };
  }
  if (lens && best.pts) {
    // Eenvoudige zoektocht naar k1: de fout op de spaakpunten plus hoe rond de buitenrand na correctie is.
    const score = k1 => {
      const s = solveModel(best.pts, W, H, k1); if (!s) return { v: Infinity };
      const radial = edge.map(p => Math.abs(Math.hypot(...Object.values(s.model.toBoard(p.x, p.y))) - RINGS.dOut));
      radial.sort((a, b) => a - b);
      const rmed = radial.slice(0, Math.floor(radial.length * 0.8)).reduce((a, b) => a + b, 0) / Math.max(1, Math.floor(radial.length * 0.8));
      return { v: s.error + rmed, s };
    };
    let bk = 0, bv = score(0);
    for (const k of [-0.3, -0.2, -0.12, -0.06, -0.03, 0.03, 0.06, 0.12, 0.2]) { const v = score(k); if (v.v < bv.v) { bv = v; bk = k; } }
    for (const step of [0.015, 0.0075]) for (const k of [bk - step, bk + step]) { const v = score(k); if (v.v < bv.v) { bv = v; bk = k; } }
    // Alleen een lensvervorming aannemen als die de meting duidelijk beter maakt: de homografie vangt het meeste al
    // op, en een verkeerde k1 kost aan de rand meer dan hij oplevert.
    const v0 = score(0).v;
    if (bk !== 0 && bv.s && bv.v < 0.75 * v0) {
      best = { ...bv.s, k1: bk, pts: best.pts };
      const r = refine(best.model, bk); if (r?.sol) best = { ...r.sol, k1: bk, pts: r.pts };
    }
  }
  const total = best.pts ? best.pts.length : 20;
  // Een goede kalibratie vindt tot ±120 punten (spaken plus ringranden); onder de 36 is de stand waarschijnlijk fout.
  const ok = best.inliers >= 36 && best.error < Math.max(1.5, W / 500);
  return {
    ok,
    model: best.model,
    inliers: best.inliers,
    points: total,
    error: best.error,
    reason: ok ? '' : 'Automatisch opmeten is niet nauwkeurig genoeg. Controleer de punten en zet ze zo nodig zelf.',
  };
}

// ---------- Vaste kalibratie: controle bij elke start ----------
// Een vast opgehangen camera hoeft niet elke training opnieuw gekalibreerd te worden. Bij de start (en na het
// uittrekken van de pijlen) controleert de app of de opgeslagen kalibratie nog op het beeld past: langs de
// geprojecteerde dubbel- en triplering worden de rood/groen-overgangen opgezocht (dat zijn de spaken) en vergeleken
// met waar het model ze verwacht.
//   ok          → past (afwijking < ±1,5 px): niets doen (enkele milliseconden)
//   opnieuw     → wijkt af of te weinig herkenbare punten: ensureCalibration() kalibreert dan automatisch opnieuw
//                 ('bijgesteld' bij een kleine verschuiving, 'nieuw' bij een grote), en lukt dat niet: de gebruiker vragen
export function verifyCalibration(img, model) {
  const W = img.width, H = img.height;
  const m = model.width === W && model.height === H ? model : model.resized(W, H);
  const attempt = clf => {
    const im = { data: img.data, width: W, height: H, clf };
    const pts = [...spokePoints(im, m, 166), ...spokePoints(im, m, 103)];
    const resid = pts.map(p => { const q = m.toImage(p.board.x, p.board.y); return Math.hypot(q.x - p.img.x, q.y - p.img.y); }).sort((a, b) => a - b);
    return { pts, resid, im };
  };
  let a = attempt(PLAIN);
  if (a.pts.length < 24) { const b = attempt(lightCorrection(img)); if (b.pts.length > a.pts.length) a = b; }
  const { pts, resid } = a;
  const tol = Math.max(1.5, W / 800);
  const med = resid.length ? resid[resid.length >> 1] : Infinity;
  if (pts.length >= 24 && med <= tol) return { status: 'ok', model: m, points: pts.length, residual: med };
  return { status: 'opnieuw', model: null, points: pts.length, residual: med };
}

// Grootste verschil (px) tussen twee modellen over het scoregebied.
export function modelShift(a, b) {
  let shift = 0;
  for (const r of [20, 100, 170]) for (let k = 0; k < 360; k += 30) {
    const t = (k * Math.PI) / 180, x = r * Math.sin(t), y = -r * Math.cos(t);
    const p = a.toImage(x, y), q = b.toImage(x, y); shift = Math.max(shift, Math.hypot(p.x - q.x, p.y - q.y));
  }
  return shift;
}

// Herkalibratie in één stap voor de app: eerst controleren, dan zo nodig automatisch opnieuw.
export function ensureCalibration(img, saved) {
  if (saved) {
    const v = verifyCalibration(img, saved);
    if (v.status !== 'opnieuw') return { ...v, ok: true };
  }
  // Afwijking: volledig automatisch opnieuw (±0,1–0,3 s). Kleine verschuiving = 'bijgesteld' (stil doorgaan),
  // grote verandering = 'nieuw' (de app laat de gebruiker het resultaat even bevestigen).
  const r = autoCalibrate(img);
  if (!r.ok) return { status: 'mislukt', ok: false, model: null, reason: r.reason };
  if (!saved) return { status: 'eerste', ok: true, model: r.model, points: r.inliers, residual: r.error };
  const shift = modelShift(saved.width === img.width ? saved : saved.resized(img.width, img.height), r.model);
  return { status: shift < img.width * 0.03 ? 'bijgesteld' : 'nieuw', ok: true, model: r.model, points: r.inliers, residual: r.error, shift };
}

// ---------- Beoordeling van de camerapositie ----------
export function assess(model) {
  const pose = Hm.cameraPose(model.H, model.width, model.height);
  const msgs = [];
  let level = 'goed';
  // Past het hele bord (dubbelring + marge) in beeld?
  let inside = true, minPx = Infinity;
  for (let k = 0; k < 72; k++) {
    const a = (k * 5 * Math.PI) / 180;
    const p = model.toImage(185 * Math.sin(a), -185 * Math.cos(a));
    if (p.x < 0 || p.y < 0 || p.x > model.width || p.y > model.height) inside = false;
  }
  // Resolutie: hoeveel pixels heeft de triplering (8 mm) op het slechtste punt?
  for (let k = 0; k < 36; k++) {
    const a = (k * 10 * Math.PI) / 180;
    const p1 = model.toImage(RINGS.tIn * Math.sin(a), -RINGS.tIn * Math.cos(a)), p2 = model.toImage(RINGS.tOut * Math.sin(a), -RINGS.tOut * Math.cos(a));
    minPx = Math.min(minPx, Math.hypot(p1.x - p2.x, p1.y - p2.y));
  }
  const pxPerMm = minPx / (RINGS.tOut - RINGS.tIn);
  if (!inside) { msgs.push({ k: 'dichtbij', t: 'Te dichtbij of niet in het midden: niet het hele bord staat in beeld.' }); level = 'slecht'; }
  if (pxPerMm < 0.6) { msgs.push({ k: 'ver', t: 'Te ver weg of te lage resolutie: de triplering is maar ' + minPx.toFixed(1) + ' pixels breed. Hang de camera dichterbij of gebruik het scherpe beeld.' }); level = 'slecht'; }
  else if (pxPerMm < 1.1) { msgs.push({ k: 'ver', t: 'Wat ver weg: de triplering is ' + minPx.toFixed(1) + ' pixels breed. Dichterbij wordt nauwkeuriger.' }); if (level === 'goed') level = 'matig'; }
  {
    if (pose.angle < 20 || !pose.fromImage) { msgs.push({ k: 'recht', t: 'De camera hangt bijna recht voor het bord. De punt van een pijl wordt dan vaak verborgen achter de flight. Hang hem schuiner, bijvoorbeeld boven of naast het bord.' }); if (level === 'goed') level = 'matig'; }
    if (pose.fromImage && pose.angle > 68) { msgs.push({ k: 'schuin', t: 'De camera kijkt te schuin langs het bord. Hang hem iets meer naar voren.' }); level = 'slecht'; }
  }
  if (!msgs.length) msgs.push({ k: 'ok', t: 'Goede positie.' });
  return { level, msgs, pose, pxPerMm, inside };
}
export const _debug = { calibrateWith, dropLargeBlobs, lightCorrection, downscale, fitEllipse, ellipseRadius, transitionsAlong, classAt, colorClass };
