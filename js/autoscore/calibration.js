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

// Verkleinen voor de zoekstap (snel en ongevoelig voor ruis).
function downscale(img, maxW) {
  const s = Math.max(1, Math.ceil(img.width / maxW));
  const w = Math.floor(img.width / s), h = Math.floor(img.height / s);
  const cls = new Int8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let R = 0, G = 0, B = 0;
    for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) { const k = ((y * s + j) * img.width + x * s + i) * 4; R += img.data[k]; G += img.data[k + 1]; B += img.data[k + 2]; }
    const n = s * s;
    cls[y * w + x] = colorClass(R / n, G / n, B / n);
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

function classAt(img, x, y) {
  const xi = Math.round(x), yi = Math.round(y);
  if (xi < 1 || yi < 1 || xi >= img.width - 1 || yi >= img.height - 1) return 0;
  let R = 0, G = 0, B = 0;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const k = ((yi + j) * img.width + xi + i) * 4; R += img.data[k]; G += img.data[k + 1]; B += img.data[k + 2]; }
  return colorClass(R / 9, G / 9, B / 9);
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

function solveModel(pairs, width, height, k1) {
  const base = makeModel({ width, height, H: [1, 0, 0, 0, 1, 0, 0, 0, 1], k1 });
  const und = pairs.map(p => base.toBoard(p.img.x, p.img.y));
  const res = Hm.fromPointsRobust(pairs.map(p => p.board), und, { threshold: Math.max(2, width / 300), iterations: 200 });
  if (!res.H) return null;
  const model = makeModel({ width, height, H: res.H, k1 });
  const errs = res.inliers.map(i => { const q = model.toImage(pairs[i].board.x, pairs[i].board.y); return Math.hypot(q.x - pairs[i].img.x, q.y - pairs[i].img.y); });
  return { model, inliers: res.inliers.length, error: errs.reduce((a, b) => a + b, 0) / (errs.length || 1) };
}

export function autoCalibrate(img, { lens = true } = {}) {
  const W = img.width, H = img.height;
  const ds = downscale(img, 480);
  // 1. Gekleurde pixels → ruw midden (mediaan).
  const xs = [], ys = [];
  for (let y = 0; y < ds.h; y++) for (let x = 0; x < ds.w; x++) if (ds.cls[y * ds.w + x]) { xs.push(x); ys.push(y); }
  if (xs.length < 200) return { ok: false, reason: 'Geen dartbord gevonden: zie ik de rode en groene ringen goed?' };
  const med = a => a.slice().sort((p, q) => p - q)[a.length >> 1];
  let cx = med(xs), cy = med(ys);
  // 2. Buitenrand van de dubbelring: per richting het verste gekleurde punt vóór een lang gat.
  const edge = [];
  for (let k = 0; k < 360; k++) {
    const th = (k * Math.PI) / 180, ux = Math.cos(th), uy = Math.sin(th);
    let lastHit = -1, gap = 0;
    for (let t = 1; t < Math.max(ds.w, ds.h); t++) {
      const x = Math.round(cx + ux * t), y = Math.round(cy + uy * t);
      if (x < 0 || y < 0 || x >= ds.w || y >= ds.h) break;
      if (ds.cls[y * ds.w + x]) { lastHit = t; gap = 0; } else if (lastHit > 0 && ++gap > Math.max(lastHit * 0.6, Math.min(ds.w, ds.h) * 0.25)) break;
    }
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
  const r2g = dbl.map((q, i) => (q.from === 1 && q.to === -1 ? i : -1)).filter(i => i >= 0);
  const cands = [];
  for (const start of r2g) {
    const pairs = [];
    for (let k = 0; k < Math.min(20, dbl.length); k++) pairs.push({ board: boardPoint(9 + 18 * k, 166), img: ptOf(dbl[(start + k) % dbl.length]) });
    const s1 = solveModel(pairs, W, H, 0);
    if (!s1) continue;
    const c = s1.model.toImage(0, 0), top = s1.model.toImage(0, -150);
    s1.up = (c.y - top.y) / (Math.hypot(top.x - c.x, top.y - c.y) || 1);   // 1 = recht omhoog in beeld
    cands.push(s1);
  }
  const maxIn = Math.max(0, ...cands.map(c => c.inliers));
  const sol = cands.filter(c => c.inliers >= maxIn - 4).sort((a, b) => b.up - a.up)[0] || null;
  // 4. Verfijnen langs de echte geprojecteerde cirkels (dubbel- en triplering), en de lens.
  const refine = (model, k1) => {
    const pts = [...spokePoints(img, model, 166), ...spokePoints(img, model, 103)];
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
    if (bk !== 0 && bv.s) {
      best = { ...bv.s, k1: bk, pts: best.pts };
      const r = refine(best.model, bk); if (r?.sol) best = { ...r.sol, k1: bk, pts: r.pts };
    }
  }
  const total = best.pts ? best.pts.length : 20;
  const ok = best.inliers >= 24 && best.error < Math.max(1.5, W / 500);
  return {
    ok,
    model: best.model,
    inliers: best.inliers,
    points: total,
    error: best.error,
    reason: ok ? '' : 'Automatisch opmeten is niet nauwkeurig genoeg. Controleer de punten en zet ze zo nodig zelf.',
  };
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
export const _debug = { downscale, fitEllipse, ellipseRadius, transitionsAlong, classAt, colorClass };
