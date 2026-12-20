// OKKIE. AutoScore — herkenning van nieuwe pijlen in opeenvolgende camerabeelden.
//
// Werkwijze (klassieke beeldverwerking, geen AI-model):
// 1. Alleen het gebied rond het bord wordt bekeken (ROI). Per beeld wordt de helderheid vergeleken met het vorige
//    beeld: zolang er beweging is (hand, vliegende pijl) gebeurt er niets.
// 2. Is het beeld een paar beelden stil, dan wordt het vergeleken met het referentiebeeld (het bord zoals het was na
//    de vorige pijl). Verschillen in helderheid en kleur zijn kandidaat-pijl; schaduwen (zelfde kleur, alleen
//    donkerder) worden eruit gefilterd en lichtsterkte wordt gecompenseerd.
// 3. Samenhangende vlekken worden samengevoegd tot pijlen. Elke pixel wordt via de kalibratie naar het bordvlak
//    omgerekend. Een pijl die uit het bord steekt valt in het bordvlak als een streep die bij de punt begint en van de
//    camera af loopt. De punt is dus het uiteinde van de streep aan de kant van het voetpunt van de camera.
// 4. Score uit de bordgeometrie, met een betrouwbaarheid uit de afstand tot de dichtstbijzijnde draad, de
//    beeldresolutie op die plek en de vorm van de vlek. Bij twijfel geeft de motor alternatieven.
// 5. Wordt het bord weer (bijna) gelijk aan het lege bord, dan zijn de pijlen verwijderd.
// Geen DOM: werkt op { data: RGBA, width, height } en is in Node te testen.
import { cameraPose, mmPerPixel } from './homography.js';
import { scoreWithAlternatives, scoreAt, BOARD_RADIUS, RINGS } from './geometry.js';

const DEFAULTS = {
  stableFrames: 2,        // zoveel stille beelden voor een analyse
  motionThreshold: 22,    // helderheidsverschil per pixel dat als beweging telt
  motionFraction: 0.0015, // deel van het bordgebied dat mag bewegen voordat het 'beweging' is
  diffThreshold: 20,      // helderheidsverschil t.o.v. de referentie
  chromaThreshold: 0.07,  // verschil in kleurverhouding t.o.v. de referentie
  minDartArea: 70,        // mm² op het bordvlak: kleiner is ruis
  maxDartArea: 14000,     // mm²: groter is geen losse pijl (hand, arm)
  removedArea: 900,       // mm²: zo weinig verschil met het lege bord = pijlen verwijderd
  mergeGap: 22,           // mm: vlekken dichter bij elkaar horen bij dezelfde pijl (camera recht voor het bord)
  touchGap: 5,            // mm: bij een schuine camera alleen bijna rakende vlekken direct samenvoegen
  roiRadius: 255,         // mm rond het midden (ook pijlen net naast het bord: mis)
  maxPerAnalysis: 3,      // meer nieuwe pijlen in één stil moment (snel achter elkaar gegooid)
  sigmaPx: 1.0,           // onzekerheid van de punt: sigmaPx × (mm per pixel) + sigmaMm
  sigmaMm: 0.9,
};

export function createDetector(model, options = {}) {
  const o = { ...DEFAULTS, ...options };
  const W = model.width, H = model.height;
  const pose = cameraPose(model.H, W, H);
  // Voetpunt van de camera op het bordvlak. Recht voor het bord: geen bruikbare richting (zie assess()).
  const foot = pose.foot;

  // ROI: begrenzing van de cirkel met roiRadius in beeld.
  let x0 = W, y0 = H, x1 = 0, y1 = 0;
  for (let k = 0; k < 120; k++) {
    const a = (k * 3 * Math.PI) / 180;
    const p = model.toImage(o.roiRadius * Math.sin(a), -o.roiRadius * Math.cos(a));
    x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
  }
  x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0)); x1 = Math.min(W - 1, Math.ceil(x1)); y1 = Math.min(H - 1, Math.ceil(y1));
  const rw = x1 - x0 + 1, rh = y1 - y0 + 1, N = rw * rh;
  // Bordcoördinaten per pixel en masker (binnen roiRadius).
  const bx = new Float32Array(N), by = new Float32Array(N), inMask = new Uint8Array(N);
  let maskCount = 0;
  for (let j = 0; j < rh; j++) for (let i = 0; i < rw; i++) {
    const b = model.toBoard(x0 + i + 0.5, y0 + j + 0.5), k = j * rw + i;
    bx[k] = b.x; by[k] = b.y;
    if (Math.hypot(b.x, b.y) <= o.roiRadius) { inMask[k] = 1; maskCount++; }
  }
  const mid = mmPerPixel(model.Hinv, model.H, 0, 0);
  const pxArea = mid.area * mid.area;           // mm² per pixel rond het midden (voor drempels)

  const L = new Float32Array(N), prevL = new Float32Array(N), refL = new Float32Array(N), emptyL = new Float32Array(N);
  // Kleur na een 3×3-gemiddelde (ruis /3): minder valse verschillen, vooral in donkere delen en bij weinig licht.
  const raw = new Float32Array(N * 3), tmp = new Float32Array(N * 3);
  const rgb = new Float32Array(N * 3), refRgb = new Float32Array(N * 3), emptyRgb = new Float32Array(N * 3);
  const refRaw = new Float32Array(N * 3);         // ongefilterde referentie voor de verfijning van de punt
  const darts = new Uint8Array(N);                // pixels van pijlen die er al zitten (voor afdekking)
  const changed = new Uint8Array(N), clean = new Uint8Array(N), labels = new Int32Array(N);
  const state = { hasPrev: false, hasRef: false, stable: 0, dirty: false, onBoard: 0, frames: 0, motion: 0, noise: 1.5 };

  // frame: het hele camerabeeld, of alleen de ROI (frame.crop = { x, y } met x0/y0 van detector.roi): dat scheelt
  // bij 2K-beelden veel kopiëren tussen camera, canvas en worker.
  function load(frame) {
    const d = frame.data, fw = frame.width, ox = frame.crop ? frame.crop.x : 0, oy = frame.crop ? frame.crop.y : 0;
    for (let j = 0; j < rh; j++) {
      let s = ((y0 + j - oy) * fw + x0 - ox) * 4, k = j * rw * 3;
      for (let i = 0; i < rw; i++, s += 4, k += 3) { raw[k] = d[s]; raw[k + 1] = d[s + 1]; raw[k + 2] = d[s + 2]; }
    }
    // Horizontaal en verticaal 3-tap gemiddelde (randen: zelf meetellen).
    for (let j = 0; j < rh; j++) for (let i = 0; i < rw; i++) {
      const k = (j * rw + i) * 3, a = i > 0 ? k - 3 : k, b = i < rw - 1 ? k + 3 : k;
      tmp[k] = (raw[a] + raw[k] + raw[b]) / 3; tmp[k + 1] = (raw[a + 1] + raw[k + 1] + raw[b + 1]) / 3; tmp[k + 2] = (raw[a + 2] + raw[k + 2] + raw[b + 2]) / 3;
    }
    const st = rw * 3;
    for (let j = 0; j < rh; j++) for (let i = 0; i < rw; i++) {
      const k = (j * rw + i) * 3, a = j > 0 ? k - st : k, b = j < rh - 1 ? k + st : k;
      const r = (tmp[a] + tmp[k] + tmp[b]) / 3, g = (tmp[a + 1] + tmp[k + 1] + tmp[b + 1]) / 3, bl = (tmp[a + 2] + tmp[k + 2] + tmp[b + 2]) / 3;
      rgb[k] = r; rgb[k + 1] = g; rgb[k + 2] = bl;
      L[k / 3] = 0.299 * r + 0.587 * g + 0.114 * bl;
    }
  }

  function gainBetween(A, B, step = 7) {
    const ratios = [];
    for (let k = 0; k < N; k += step) if (inMask[k] && B[k] > 25) ratios.push((A[k] + 1) / (B[k] + 1));
    ratios.sort((a, b) => a - b);
    return ratios.length ? ratios[ratios.length >> 1] : 1;
  }

  // Beweging t.o.v. het vorige beeld, met compensatie voor wisselend licht. Schat intussen de ruis (σ na filter).
  function motionLevel() {
    const g = gainBetween(L, prevL, 11);
    const thr = Math.max(o.motionThreshold * 0.6, 6 * state.noise);
    let n = 0, m = 0;
    const absd = [];
    for (let k = 0; k < N; k += 2) {
      if (!inMask[k]) continue;
      m++;
      const d = Math.abs(L[k] - g * prevL[k]);
      if (d > thr) n++;
      if ((k & 63) === 0) absd.push(d);
    }
    const frac = n / Math.max(1, m);
    if (frac < o.motionFraction && absd.length > 50) {
      absd.sort((a, b) => a - b);
      const sigma = absd[absd.length >> 1] / 0.954;
      state.noise = state.noise * 0.7 + Math.max(0.5, sigma) * 0.3;
    }
    return frac;
  }

  // Verschilmasker t.o.v. een referentie, met lichtcompensatie en schaduwfilter. Geeft oppervlakte in mm².
  function diffMask(rL, rRgb, out) {
    const gain = gainBetween(L, rL);
    const nz = state.noise;
    const thr = Math.max(o.diffThreshold * 0.75, 6 * nz);
    let area = 0;
    for (let k = 0; k < N; k++) {
      out[k] = 0;
      if (!inMask[k]) continue;
      const ref = rL[k] * gain, dl = L[k] - ref;
      const r = rgb[k * 3], g = rgb[k * 3 + 1], b = rgb[k * 3 + 2], s = r + g + b + 1;
      const R = rRgb[k * 3], G = rRgb[k * 3 + 1], B = rRgb[k * 3 + 2], S = R + G + B + 1;
      const chroma = Math.abs(r / s - R / S) + Math.abs(g / s - G / S) + Math.abs(b / s - B / S);
      // Kleurruis neemt toe naarmate de pixel donkerder is.
      const cNoise = (4 * nz) / Math.max(20, Math.min(s, S * gain));
      const bright = Math.max(L[k], ref) > 35;
      let hit = Math.abs(dl) > thr || (bright && chroma > o.chromaThreshold + 3 * cNoise);
      // Schaduw: donkerder, zelfde kleurverhouding.
      if (hit && dl < 0) {
        const ratio = (L[k] + 1) / (ref + 1);
        if (ratio > 0.2 && ratio < 0.92 && chroma < 0.035 + 3 * cNoise) hit = false;
      }
      if (hit) { out[k] = 1; area++; }
    }
    return { gain, areaMm: area * pxArea };
  }

  // Ruis weg: een pixel telt alleen met minstens 3 buren in het 3×3-blok.
  function cleanMask(src, dst) {
    dst.fill(0);
    for (let j = 1; j < rh - 1; j++) for (let i = 1; i < rw - 1; i++) {
      const k = j * rw + i;
      if (!src[k]) continue;
      const n = src[k - 1] + src[k + 1] + src[k - rw] + src[k + rw] + src[k - rw - 1] + src[k - rw + 1] + src[k + rw - 1] + src[k + rw + 1];
      if (n >= 3) dst[k] = 1;
    }
  }

  function components(mask) {
    labels.fill(0);
    const comps = [];
    const stack = new Int32Array(N);
    let next = 1;
    for (let k = 0; k < N; k++) {
      if (!mask[k] || labels[k]) continue;
      let sp = 0; stack[sp++] = k; labels[k] = next;
      const pix = [];
      let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
      while (sp) {
        const p = stack[--sp]; pix.push(p);
        const bxp = bx[p], byp = by[p];
        if (bxp < minx) minx = bxp; if (bxp > maxx) maxx = bxp; if (byp < miny) miny = byp; if (byp > maxy) maxy = byp;
        const i = p % rw, j = (p / rw) | 0;
        if (i > 0 && mask[p - 1] && !labels[p - 1]) { labels[p - 1] = next; stack[sp++] = p - 1; }
        if (i < rw - 1 && mask[p + 1] && !labels[p + 1]) { labels[p + 1] = next; stack[sp++] = p + 1; }
        if (j > 0 && mask[p - rw] && !labels[p - rw]) { labels[p - rw] = next; stack[sp++] = p - rw; }
        if (j < rh - 1 && mask[p + rw] && !labels[p + rw]) { labels[p + rw] = next; stack[sp++] = p + rw; }
      }
      comps.push({ pix, box: [minx, miny, maxx, maxy] });
      next++;
    }
    return comps;
  }

  const oblique = pose.fromImage && pose.angle >= 20;
  function groupComponents(comps) {
    const minPx = o.minDartArea / pxArea;
    const big = comps.filter(c => c.pix.length >= Math.max(4, minPx * 0.25));
    const groups = big.map(c => ({ pix: c.pix.slice(), box: c.box.slice() }));
    let merged = true;
    while (merged) {
      merged = false;
      for (let a = 0; a < groups.length && !merged; a++) for (let b = a + 1; b < groups.length && !merged; b++) {
        // Bij een schuine camera alleen vlekken die bijna raken direct samenvoegen; de rest gaat via de lijn vanaf het
        // voetpunt hieronder, zodat twee pijlen naast elkaar niet één pijl worden.
        const A = groups[a].box, B = groups[b].box, g = oblique ? o.touchGap : o.mergeGap;
        if (A[0] - g <= B[2] && B[0] - g <= A[2] && A[1] - g <= B[3] && B[1] - g <= A[3]) {
          for (const p of groups[b].pix) groups[a].pix.push(p);
          groups[a].box = [Math.min(A[0], B[0]), Math.min(A[1], B[1]), Math.max(A[2], B[2]), Math.max(A[3], B[3])];
          groups.splice(b, 1); merged = true;
        }
      }
    }
    // Vlekken op dezelfde lijn vanaf het voetpunt van de camera horen bij één pijl (punt en flight zijn bij een
    // schuine camera ver uit elkaar geprojecteerd; de dunne schacht valt soms weg).
    if (groups.length > 1) {
      const span = g => {
        let sx = 0, sy = 0; for (const p of g.pix) { sx += bx[p]; sy += by[p]; }
        const cx = sx / g.pix.length, cy = sy / g.pix.length;
        const a0 = Math.atan2(cy - foot.y, cx - foot.x);
        let amin = Infinity, amax = -Infinity, rmin = Infinity, rmax = -Infinity;
        for (let i = 0; i < g.pix.length; i += 3) {
          const p = g.pix[i], dx = bx[p] - foot.x, dy = by[p] - foot.y;
          let a = Math.atan2(dy, dx) - a0; a = Math.atan2(Math.sin(a), Math.cos(a));
          const r = Math.hypot(dx, dy);
          if (a < amin) amin = a; if (a > amax) amax = a; if (r < rmin) rmin = r; if (r > rmax) rmax = r;
        }
        return { a0, amin: a0 + amin, amax: a0 + amax, rmin, rmax };
      };
      const tol = ((oblique ? 5 : 10) * Math.PI) / 180;
      merged = true;
      while (merged && groups.length > 1) {
        merged = false;
        const S = groups.map(span);
        for (let a = 0; a < groups.length && !merged; a++) for (let b = a + 1; b < groups.length && !merged; b++) {
          if (S[a].rmin < 40 || S[b].rmin < 40) continue;
          const d = Math.atan2(Math.sin(S[b].a0 - S[a].a0), Math.cos(S[b].a0 - S[a].a0));
          const wa = (S[a].amax - S[a].amin) / 2, wb = (S[b].amax - S[b].amin) / 2;
          const gap = Math.max(S[a].rmin, S[b].rmin) - Math.min(S[a].rmax, S[b].rmax);
          if (Math.abs(d) <= wa + wb + tol && gap < 200) {
            for (const p of groups[b].pix) groups[a].pix.push(p);
            const A = groups[a].box, B = groups[b].box;
            groups[a].box = [Math.min(A[0], B[0]), Math.min(A[1], B[1]), Math.max(A[2], B[2]), Math.max(A[3], B[3])];
            groups.splice(b, 1); merged = true;
          }
        }
      }
    }
    return groups.filter(g => g.pix.length * pxArea >= o.minDartArea);
  }

  // Helderheidsverschil (ongefilterd) tussen huidig beeld en referentie op een beeldpunt (bilineair).
  function rawDiffAt(u, v) {
    const x = u - x0 - 0.5, y = v - y0 - 0.5;
    const i = Math.floor(x), j = Math.floor(y);
    if (i < 0 || j < 0 || i >= rw - 1 || j >= rh - 1) return 0;
    const fx = x - i, fy = y - j, g = state.gain || 1;
    let cr = 0, cg = 0, cb = 0, rr = 0, rg = 0, rb = 0;
    for (const [di, dj, w] of [[0, 0, (1 - fx) * (1 - fy)], [1, 0, fx * (1 - fy)], [0, 1, (1 - fx) * fy], [1, 1, fx * fy]]) {
      const k = ((j + dj) * rw + i + di) * 3;
      cr += w * raw[k]; cg += w * raw[k + 1]; cb += w * raw[k + 2];
      rr += w * g * refRaw[k]; rg += w * g * refRaw[k + 1]; rb += w * g * refRaw[k + 2];
    }
    const d = Math.sqrt((cr - rr) ** 2 + (cg - rg) ** 2 + (cb - rb) ** 2);
    // Schaduw (donkerder, zelfde kleurverhouding) telt nauwelijks mee.
    const Lc = 0.299 * cr + 0.587 * cg + 0.114 * cb, Lr = 0.299 * rr + 0.587 * rg + 0.114 * rb;
    if (Lc < Lr) {
      const sc = cr + cg + cb + 1, sr = rr + rg + rb + 1;
      const chroma = Math.abs(cr / sc - rr / sr) + Math.abs(cg / sc - rg / sr) + Math.abs(cb / sc - rb / sr);
      const ratio = (Lc + 1) / (Lr + 1);
      const tol = 0.03 + (6 * 3 * state.noise) / Math.max(30, sc);
      if (ratio > 0.2 && ratio < 0.93 && chroma < tol) return 0;
    }
    return d;
  }

  // Verfijning van de punt: vanaf de eerste schatting langs de as van de pijl (in het bordvlak) het ongefilterde
  // verschilprofiel volgen, ook voorbij de schatting (de dunne punt valt in het gefilterde masker vaak weg). De punt is
  // de laatste plek waar het verschil duidelijk boven de ruis ligt, met een korte onderbreking toegestaan (draad,
  // andere achtergrond). ux, uy: eenheidsvector richting punt.
  const dbg = {};
  function refineTip(tx, ty, ux, uy) {
    if (options.debug) dbg.refine = null;
    const nx = -uy, ny = ux;
    const step = 0.25;                       // mm
    const sigmaRaw = Math.max(1, 3 * state.noise);
    const sample = (s, nc) => {
      let best = 0, bestN = nc;
      for (let n = nc - 2; n <= nc + 2.001; n += 0.5) {
        const p = model.toImage(tx + ux * s + nx * n, ty + uy * s + ny * n);
        const d = rawDiffAt(p.x, p.y);
        if (d > best) { best = d; bestN = n; }
      }
      return { d: best, n: bestN };
    };
    const back = [];
    for (let s = -8; s <= -1.5; s += 0.5) back.push(sample(s, 0).d);
    back.sort((a, b) => a - b);
    const c0 = back[Math.floor(back.length * 0.6)];
    const floor = 7 * sigmaRaw;
    if (options.debug) dbg.refine = { c0: +c0.toFixed(1), floor: +floor.toFixed(1) };
    if (c0 < floor * 1.3) return null;
    const thr = Math.max(floor, Math.min(0.3 * c0, 1.6 * floor));
    let nc = 0, last = null, lastN = 0, gap = 0, prev = null;
    for (let s = -3; s <= 45; s += step) {
      const q = sample(s, nc);
      if (q.d >= thr) {
        // subpixel: overgang tussen vorige (onder) en deze (boven) niet nodig; bewaar positie en dwarsligging
        last = { s, d: q.d }; lastN = q.n; gap = 0;
        nc = 0.7 * nc + 0.3 * q.n;
      } else if (last) {
        gap += step;
        if (gap > 2.5) break;
        if (!prev || prev.d >= thr) last.next = { s, d: q.d };
      }
      prev = q;
    }
    if (options.debug) dbg.refine.last = last && last.s;
    if (!last) return null;
    let end = last.s;
    if (last.next && last.next.s === last.s + step) end = last.s + ((last.d - thr) / Math.max(1e-6, last.d - last.next.d)) * step;
    return { x: tx + ux * end + nx * lastN, y: ty + uy * end + ny * lastN, shift: end };
  }

  // Punt van de pijl in bordcoördinaten.
  function locateTip(group) {
    const P = group.pix;
    let mx = 0, my = 0;
    for (const p of P) { mx += bx[p]; my += by[p]; }
    mx /= P.length; my /= P.length;
    let sxx = 0, syy = 0, sxy = 0;
    for (const p of P) { const dx = bx[p] - mx, dy = by[p] - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
    const tr = sxx + syy, det = sxx * syy - sxy * sxy, disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
    const l1 = tr / 2 + disc, l2 = Math.max(1e-9, tr / 2 - disc);
    let ax = sxy, ay = l1 - sxx;
    if (Math.abs(ax) + Math.abs(ay) < 1e-9) { ax = 1; ay = 0; }
    const an = Math.hypot(ax, ay); ax /= an; ay /= an;
    // Richting naar het voetpunt van de camera: de punt ligt aan die kant.
    let fx = foot.x - mx, fy = foot.y - my;
    if (Math.hypot(fx, fy) < 1) { fx = -mx; fy = -my; }
    if (ax * fx + ay * fy < 0) { ax = -ax; ay = -ay; }
    // Projecties op de as; robuust uiteinde: pixels binnen een smalle strook rond de as, 1e percentiel vanaf de punt.
    const proj = [];
    for (const p of P) {
      const dx = bx[p] - mx, dy = by[p] - my, t = dx * ax + dy * ay, n = -dx * ay + dy * ax;
      proj.push({ t, n, p });
    }
    const width = Math.sqrt(l2 / P.length) * 2.5 + 2;
    const core = proj.filter(q => Math.abs(q.n) <= width);
    const use = core.length > 10 ? core : proj;
    use.sort((a, b) => b.t - a.t);
    const k = Math.max(1, Math.round(use.length * 0.01));
    const end = use.slice(0, k);
    const tEnd = end.reduce((s, q) => s + q.t, 0) / k;
    // Dwarsrichting: mediaan van de pixels in de laatste 4 mm bij de punt (de dunne punt zelf).
    const nearTip = use.filter(q => q.t > tEnd - 4).map(q => q.n).sort((a, b) => a - b);
    const nMed = nearTip.length ? nearTip[nearTip.length >> 1] : 0;
    const tipX = mx + ax * tEnd - ay * nMed, tipY = my + ay * tEnd + ax * nMed;
    const length = (use[0].t - use[use.length - 1].t);
    const tipPix = end[0].p;
    const refined = refineTip(tipX, tipY, ax, ay);
    return { x: refined ? refined.x : tipX, y: refined ? refined.y : tipY, refined: !!refined, elong: Math.sqrt(l1 / l2), length, tipPix, axis: { x: -ax, y: -ay } };
  }

  function touchesDarts(p, radius = 3) {
    const i = p % rw, j = (p / rw) | 0;
    for (let dj = -radius; dj <= radius; dj++) for (let di = -radius; di <= radius; di++) {
      const ii = i + di, jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= rw || jj >= rh) continue;
      if (darts[jj * rw + ii]) return true;
    }
    return false;
  }

  // Bordpunt → index in de ROI (of -1 buiten beeld).
  function roiIndex(x, y) {
    const p = model.toImage(x, y), i = Math.floor(p.x) - x0, j = Math.floor(p.y) - y0;
    return i < 0 || j < 0 || i >= rw || j >= rh ? -1 : j * rw + i;
  }
  // Afdekking: eindigt de zichtbare streep tegen een eerdere pijl aan, dan kan de echte punt erachter liggen. Hoe ver?
  // Langs de as van de nieuwe pijl doorlopen zolang de eerdere pijl de lijn bedekt. Het stuk daartussen is het
  // onzekere interval: de punt ligt ergens tussen de zichtbare punt en het einde van de afdekking.
  function hiddenInterval(tip) {
    const ux = -tip.axis.x, uy = -tip.axis.y;          // richting punt (naar het voetpunt)
    let covered = 0, last = 0;
    for (let s = 0.5; s <= 70; s += 0.5) {
      const k = roiIndex(tip.x + ux * s, tip.y + uy * s);
      if (k < 0) break;
      let hit = false;
      const i = k % rw, j = (k / rw) | 0;
      for (let dj = -2; dj <= 2 && !hit; dj++) for (let di = -2; di <= 2; di++) { const ii = i + di, jj = j + dj; if (ii >= 0 && jj >= 0 && ii < rw && jj < rh && darts[jj * rw + ii]) { hit = true; break; } }
      // Korte onderbrekingen mogen (dunne schacht, rand van het masker); aan het begin iets meer ruimte.
      if (hit) { covered = s; last = s; } else if (s - last > (covered ? 4 : 5)) break;
    }
    return covered;
  }

  function judge(group, tip) {
    const mm = mmPerPixel(model.Hinv, model.H, tip.x, tip.y);
    const sigma = o.sigmaPx * mm.worst + o.sigmaMm;
    let s = scoreWithAlternatives(tip.x, tip.y, sigma);
    let quality = 1;
    const notes = [];
    if (tip.elong < 2.2) { quality *= 0.75; notes.push('vorm'); }
    if (tip.length < 10) { quality *= 0.7; notes.push('kort'); }
    if (touchesDarts(tip.tipPix)) {
      notes.push('afgedekt');
      const hid = hiddenInterval(tip);
      if (hid > 1) {
        // Alle mogelijke posities in het afgedekte stuk scoren; de betrouwbaarheid is het deel dat dezelfde score geeft.
        const ux = -tip.axis.x, uy = -tip.axis.y, votes = new Map(), extra = new Map();
        let n = 0, confSum = 0;
        for (let t = 0; t <= hid + 1e-9; t += 0.5) {
          const q = scoreWithAlternatives(tip.x + ux * t, tip.y + uy * t, sigma);
          votes.set(q.code, (votes.get(q.code) || 0) + 1);
          q.alternatives.forEach((a, i) => extra.set(a, (extra.get(a) || 0) + 1 / (i + 2)));
          confSum += q.confidence; n++;
        }
        const ranked = [...votes.entries()].sort((a, b) => b[1] - a[1]);
        const top = ranked[0][0];
        const alts = ranked.slice(1).map(e => e[0]);
        for (const [a] of [...extra.entries()].sort((a, b) => b[1] - a[1])) if (a !== top && !alts.includes(a)) alts.push(a);
        s = { ...s, code: top, confidence: (ranked[0][1] / n) * (confSum / n), alternatives: alts };
        notes.push('verborgen ' + hid.toFixed(0) + ' mm');
        quality *= 0.9;
      } else quality *= 0.8;
    }
    if (Math.hypot(tip.x, tip.y) > BOARD_RADIUS - 5) { quality *= 0.6; notes.push('rand'); }
    // 'Mis' vlak naast de dubbelring, of van een pijl waarvan maar een kort stuk te zien is: de punt kan net in het
    // bord zitten (verborgen achter een andere pijl of de schacht valt weg). Niet stil 'mis' invullen maar vragen, met
    // de vakken langs de pijl richting de punt als keuzes.
    if (s.code === 'M' && (Math.hypot(tip.x, tip.y) < RINGS.dOut + 25 || tip.length < 30)) {
      const ux = -tip.axis.x, uy = -tip.axis.y, alts = [...s.alternatives];
      for (let t = 2; t <= 30; t += 2) { const c = scoreAt(tip.x + ux * t, tip.y + uy * t); if (c !== 'M' && !alts.includes(c)) alts.push(c); }
      s = { ...s, alternatives: alts };
      quality *= 0.5; notes.push('net naast');
    }
    return { ...s, confidence: +(s.confidence * quality).toFixed(3), sigma, notes };
  }

  function copyRef(dstL, dstRgb) { dstL.set(L); dstRgb.set(rgb); if (dstL === refL) refRaw.set(raw); }

  // Hoofdingang: verwerk één beeld (hele cameraframe op de resolutie van het model). Geeft gebeurtenissen.
  function process(frame, now = Date.now()) {
    if (frame.crop ? frame.crop.x > x0 || frame.crop.y > y0 || frame.crop.x + frame.width < x0 + rw || frame.crop.y + frame.height < y0 + rh : frame.width !== W || frame.height !== H) throw new Error('Beeldgrootte past niet bij de kalibratie');
    const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    load(frame);
    const events = [];
    // Precies hetzelfde beeld als het vorige (de bron leverde geen nieuw beeld): niets doen. Echte camerabeelden
    // verschillen altijd een beetje door ruis.
    if (state.hasPrev) {
      let same = true;
      for (let k = 0; k < N; k += 97) if (L[k] !== prevL[k]) { same = false; break; }
      if (same) return events;
    }
    state.frames++;
    if (state.hasPrev) {
      state.motion = motionLevel();
      if (state.motion > o.motionFraction) { if (state.stable >= o.stableFrames || !state.dirty) events.push({ type: 'motion' }); state.stable = 0; state.dirty = true; }
      else state.stable++;
    }
    prevL.set(L); state.hasPrev = true;
    if (!state.hasRef) {
      if (state.stable >= o.stableFrames) {
        copyRef(refL, refRgb); copyRef(emptyL, emptyRgb); state.hasRef = true; state.dirty = false;
        events.push({ type: 'ready' });
      }
      return events;
    }
    if (state.stable < o.stableFrames || !state.dirty) return events;
    state.dirty = false;

    // Zijn de pijlen eruit? Vergelijk met het lege bord.
    if (state.onBoard > 0) {
      const e = diffMask(emptyL, emptyRgb, changed);
      cleanMask(changed, clean);
      let a = 0; for (let k = 0; k < N; k++) a += clean[k];
      if (a * pxArea < o.removedArea) {
        state.onBoard = 0; darts.fill(0); copyRef(refL, refRgb);
        events.push({ type: 'removed', gain: e.gain });
        return events;
      }
    }
    const d = diffMask(refL, refRgb, changed);
    state.gain = d.gain;
    if (Math.abs(d.gain - 1) > 0.3) {
      // Groot lichtverschil (lamp aan/uit): opnieuw beginnen vanaf dit beeld, niets als pijl tellen.
      copyRef(refL, refRgb); if (!state.onBoard) copyRef(emptyL, emptyRgb);
      events.push({ type: 'light', gain: d.gain });
      return events;
    }
    cleanMask(changed, clean);
    const comps = components(clean);
    const groups = groupComponents(comps);
    const total = groups.reduce((s, g) => s + g.pix.length, 0) * pxArea;
    const ms = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
    if (!groups.length) { copyRef(refL, refRgb); events.push({ type: 'nochange' }); return events; }
    if (total > o.maxDartArea * 1.5 || groups.length > 3) {
      copyRef(refL, refRgb);
      events.push({ type: 'changed', area: Math.round(total) });
      return events;
    }
    const found = [];
    // Eén pijl per stil moment: tussen twee worpen ligt altijd beweging. Kleinere losse vlekken (restschaduw,
    // trillende flight) worden niet als extra pijl geteld; dubbel tellen is erger dan één keer vragen.
    // Meer dan één nieuwe vlek: de grootste is de pijl. Een volgende vlek telt alleen als tweede pijl als hij er zelf
    // duidelijk uitziet als een pijl (lang, smal, niet veel kleiner); anders is het restschaduw of een trillende flight.
    const sorted = groups.sort((a, b) => b.pix.length - a.pix.length);
    let firstArea = 0;
    for (const g of sorted.slice(0, o.maxPerAnalysis || 1)) {
      if (g.pix.length * pxArea > o.maxDartArea) continue;
      const tip = locateTip(g);
      // Grote, gedrongen vlek: een hand of arm die even stil bij het bord is (pijlen uittrekken), geen pijl.
      if (g.pix.length * pxArea > 6000 && tip.elong < 2.5) continue;
      if (found.length) {
        // Kleiner dan de eerste mag (een pijl die deels buiten het bord of achter de eerste valt), maar dan moet hij
        // langer zijn: restschaduw en een trillende flight zijn kort.
        const ratio = g.pix.length / firstArea;
        if (ratio < 0.12 || tip.elong < 3 || tip.length < (ratio < 0.45 ? 40 : 25)) continue;
      } else firstArea = g.pix.length;
      const j = judge(g, tip);
      if (found.length) { j.notes.push('tegelijk'); j.confidence = +(j.confidence * 0.85).toFixed(3); }
      const img = model.toImage(tip.x, tip.y);
      found.push({ debug: options.debug ? { refine: dbg.refine, tip0: tip.refined, pix: g.pix.length, box: g.box.map(v => Math.round(v)), groups: groups.map(x => [x.pix.length, x.box.map(v => Math.round(v))]) } : undefined, type: 'dart', code: j.code, confidence: j.confidence, alternatives: j.alternatives.slice(0, 4), wire: +j.wire.toFixed(2), sigma: +j.sigma.toFixed(2), notes: j.notes, tip: { x: +tip.x.toFixed(2), y: +tip.y.toFixed(2) }, image: { x: img.x, y: img.y }, ms: Math.round(ms), at: now });
      for (const p of g.pix) darts[p] = 1;
    }
    state.onBoard += found.length;
    copyRef(refL, refRgb);
    if (!found.length) events.push({ type: 'changed', area: Math.round(total) });
    return events.concat(found);
  }

  return {
    process,
    pose,
    roi: { x: x0, y: y0, w: rw, h: rh },
    get state() { return { ...state }; },
    // De speler heeft de pijlen weggehaald zonder dat de camera het zag, of de beurt is handmatig afgerond.
    resetEmpty() { if (state.hasRef) { copyRef(emptyL, emptyRgb); copyRef(refL, refRgb); } state.onBoard = 0; darts.fill(0); },
    // Volgende analyse vergelijkt met het huidige beeld (na een handmatige correctie bijvoorbeeld).
    acceptCurrent() { copyRef(refL, refRgb); },
    maskCount,
  };
}
