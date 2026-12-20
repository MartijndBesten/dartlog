// OKKIE. AutoScore — projectieve afbeelding (homografie) tussen het bordvlak (mm) en het camerabeeld (pixels), en
// de stand van de camera die daaruit volgt. Matrices als platte arrays van 9 getallen, rij voor rij.

export function apply(H, x, y) {
  const w = H[6] * x + H[7] * y + H[8];
  return { x: (H[0] * x + H[1] * y + H[2]) / w, y: (H[3] * x + H[4] * y + H[5]) / w };
}

export function invert(H) {
  const [a, b, c, d, e, f, g, h, i] = H;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!det) return null;
  const inv = [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d];
  return inv.map(v => v / det);
}

export function multiply(A, B) {
  const r = new Array(9).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i * 3 + j] += A[i * 3 + k] * B[k * 3 + j];
  return r;
}

export function scale(sx, sy) { return [sx, 0, 0, 0, sy, 0, 0, 0, 1]; }

// Gauss-eliminatie met pivotering voor een klein stelsel A·x = b.
function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

// Normalisatie (Hartley): zwaartepunt naar 0, gemiddelde afstand √2. Maakt de berekening stabiel.
function normalizer(pts) {
  const n = pts.length;
  const mx = pts.reduce((s, p) => s + p.x, 0) / n, my = pts.reduce((s, p) => s + p.y, 0) / n;
  const md = pts.reduce((s, p) => s + Math.hypot(p.x - mx, p.y - my), 0) / n || 1;
  const s = Math.SQRT2 / md;
  return [s, 0, -s * mx, 0, s, -s * my, 0, 0, 1];
}

// Homografie van src naar dst uit 4 of meer puntparen (kleinste kwadraten, h33 = 1 in genormaliseerde ruimte).
export function fromPoints(src, dst) {
  if (src.length < 4 || src.length !== dst.length) return null;
  const Ts = normalizer(src), Td = normalizer(dst);
  const s = src.map(p => apply(Ts, p.x, p.y)), d = dst.map(p => apply(Td, p.x, p.y));
  const AtA = Array.from({ length: 8 }, () => new Array(8).fill(0));
  const Atb = new Array(8).fill(0);
  const add = (row, rhs) => {
    for (let i = 0; i < 8; i++) {
      Atb[i] += row[i] * rhs;
      for (let j = 0; j < 8; j++) AtA[i][j] += row[i] * row[j];
    }
  };
  for (let i = 0; i < s.length; i++) {
    const { x, y } = s[i], { x: u, y: v } = d[i];
    add([x, y, 1, 0, 0, 0, -u * x, -u * y], u);
    add([0, 0, 0, x, y, 1, -v * x, -v * y], v);
  }
  const h = solve(AtA, Atb);
  if (!h) return null;
  const Hn = [...h, 1];
  const TdInv = invert(Td);
  if (!TdInv) return null;
  const H = multiply(TdInv, multiply(Hn, Ts));
  return H.map(v => v / H[8]);
}

export function reprojectionError(H, src, dst) {
  const errs = src.map((p, i) => { const q = apply(H, p.x, p.y); return Math.hypot(q.x - dst[i].x, q.y - dst[i].y); });
  return { mean: errs.reduce((a, b) => a + b, 0) / (errs.length || 1), max: Math.max(0, ...errs), errs };
}

// Robuust schatten als een deel van de punten fout is (RANSAC met vaste willekeur voor herhaalbaarheid).
export function fromPointsRobust(src, dst, { threshold = 3, iterations = 300, seed = 7 } = {}) {
  if (src.length < 5) return { H: fromPoints(src, dst), inliers: src.map((_, i) => i) };
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  let best = null;
  for (let it = 0; it < iterations; it++) {
    const idx = new Set();
    while (idx.size < 4) idx.add(Math.floor(rnd() * src.length));
    const ids = [...idx];
    const H = fromPoints(ids.map(i => src[i]), ids.map(i => dst[i]));
    if (!H) continue;
    const inl = [];
    src.forEach((p, i) => { const q = apply(H, p.x, p.y); if (Math.hypot(q.x - dst[i].x, q.y - dst[i].y) < threshold) inl.push(i); });
    if (!best || inl.length > best.length) best = inl;
  }
  if (!best || best.length < 4) return { H: null, inliers: [] };
  return { H: fromPoints(best.map(i => src[i]), best.map(i => dst[i])), inliers: best };
}

// Stand van de camera uit de homografie bord(mm) → beeld(px), met het hoofdpunt in het midden van het beeld en
// vierkante pixels. De brandpuntsafstand f volgt uit twee voorwaarden (assen loodrecht en even lang). Geeft de
// camerapositie in bordcoördinaten (mm; z < 0 = vóór het bord), de afstand, de kijkhoek t.o.v. de loodlijn op het
// bord en het voetpunt van de camera op het bordvlak.
export function cameraPose(H, width, height) {
  const cx = width / 2, cy = height / 2;
  const col = j => { const hz = H[6 + j]; return [H[j] - cx * hz, H[3 + j] - cy * hz, hz]; };
  const h1 = col(0), h2 = col(1), h3 = col(2);
  const est = [];
  const den1 = h1[2] * h2[2];
  if (Math.abs(den1) > 1e-18) { const f2 = -(h1[0] * h2[0] + h1[1] * h2[1]) / den1; if (f2 > 0) est.push({ f2, w: Math.abs(den1) }); }
  const den2 = h1[2] * h1[2] - h2[2] * h2[2];
  if (Math.abs(den2) > 1e-18) { const f2 = -(h1[0] ** 2 + h1[1] ** 2 - h2[0] ** 2 - h2[1] ** 2) / den2; if (f2 > 0) est.push({ f2, w: Math.abs(den2) }); }
  // Zonder bruikbare schatting (camera recht voor het bord): neem een gangbare groothoek (ca. 90° horizontaal).
  let f = width / 2;
  let fromImage = false;
  if (est.length) {
    const wsum = est.reduce((s, e) => s + e.w, 0);
    const fEst = Math.sqrt(est.reduce((s, e) => s + e.f2 * e.w, 0) / wsum);
    if (fEst > width * 0.2 && fEst < width * 5) { f = fEst; fromImage = true; }
  }
  const k = v => [v[0] / f, v[1] / f, v[2]];
  const a1 = k(h1), a2 = k(h2), a3 = k(h3);
  const n1 = Math.hypot(...a1), n2 = Math.hypot(...a2);
  const lam = 2 / (n1 + n2);
  let r1 = a1.map(v => v * lam), r2 = a2.map(v => v * lam), t = a3.map(v => v * lam);
  if (t[2] < 0) { r1 = r1.map(v => -v); r2 = r2.map(v => -v); t = t.map(v => -v); }
  const r3 = [r1[1] * r2[2] - r1[2] * r2[1], r1[2] * r2[0] - r1[0] * r2[2], r1[0] * r2[1] - r1[1] * r2[0]];
  // C = -Rᵀt, met R = [r1 r2 r3] als kolommen.
  const C = [0, 1, 2].map(i => -([r1, r2, r3][i][0] * t[0] + [r1, r2, r3][i][1] * t[1] + [r1, r2, r3][i][2] * t[2]));
  const distance = Math.hypot(...C);
  const angle = (Math.acos(Math.min(1, Math.abs(C[2]) / distance)) * 180) / Math.PI;
  return { f, fromImage, camera: { x: C[0], y: C[1], z: C[2] }, distance, angle, foot: { x: C[0], y: C[1] } };
}

// Hoeveel millimeter op het bord één beeldpixel is rond bordpunt (x, y): wortel van de lokale oppervlakteschaal.
export function mmPerPixel(Hinv, H, x, y) {
  const p = apply(H, x, y);
  const a = apply(Hinv, p.x + 1, p.y), b = apply(Hinv, p.x, p.y + 1);
  const ax = a.x - x, ay = a.y - y, bx = b.x - x, by = b.y - y;
  return { area: Math.sqrt(Math.abs(ax * by - ay * bx)), worst: Math.max(Math.hypot(ax, ay), Math.hypot(bx, by)) };
}
