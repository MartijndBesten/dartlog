// OKKIE. AutoScore — meetlat voor de camerapositie. Geeft per camerabeeld:
//   scherpte, borddekking, perspectief (hoek, richting, afstand), belichting, kleurcontrast en de resolutie van de
//   triplering, elk met een oordeel (goed / matig / slecht) en één concreet advies voor de belangrijkste verbetering.
// Werkt ook zonder kalibratie (dan alleen scherpte en belichting op het midden van het beeld).
// Geen DOM: { data: RGBA, width, height } in, gewone objecten uit.
import { assess } from './calibration.js';
import { RINGS } from './geometry.js';

const LEVEL = { goed: 0, matig: 1, slecht: 2 };
const worst = (...l) => l.reduce((a, b) => (LEVEL[b] > LEVEL[a] ? b : a), 'goed');

// Helderheid op een rooster binnen het bord (of het midden van het beeld zonder kalibratie).
function sampleRegion(frame, model, step) {
  const { width: W, height: H, data } = frame;
  const pts = [];
  if (model) {
    // Bordvlak tot de buitenrand van de dubbelring, gelijkmatig in mm.
    for (let y = -RINGS.dOut; y <= RINGS.dOut; y += step) for (let x = -RINGS.dOut; x <= RINGS.dOut; x += step) {
      if (x * x + y * y > RINGS.dOut * RINGS.dOut) continue;
      const p = model.toImage(x, y);
      const u = Math.round(p.x), v = Math.round(p.y);
      if (u >= 1 && v >= 1 && u < W - 1 && v < H - 1) pts.push(v * W + u);
    }
  } else {
    const s = Math.max(1, Math.round(Math.min(W, H) / 120));
    for (let v = Math.round(H * 0.25); v < H * 0.75; v += s) for (let u = Math.round(W * 0.25); u < W * 0.75; u += s) pts.push(v * W + u);
  }
  const lum = new Float32Array(pts.length);
  for (let i = 0; i < pts.length; i++) { const k = pts[i] * 4; lum[i] = 0.299 * data[k] + 0.587 * data[k + 1] + 0.114 * data[k + 2]; }
  return { pts, lum };
}

// Scherpte volgens de 'opnieuw vervagen'-methode (Crété-Roffet e.a., 2007): een scherp beeld verliest veel detail
// als je het vervaagt, een wazig beeld bijna niets. 1 = scherp, 0 = volledig wazig. Grotendeels onafhankelijk van
// contrast en belichting. Gemeten in een rechthoek rond het bord.
export function sharpness(frame, box) {
  const { width: W, data } = frame;
  const [bx0, by0, bx1, by1] = box;
  const w = bx1 - bx0, h = by1 - by0;
  if (w < 20 || h < 20) return 0;
  // Maximaal ±400×400 punten: grotere beelden met stapgrootte (dan meten we in feite op lagere resolutie; daarom
  // een kleine correctie hieronder niet nodig: de stap is ook in de vervaging verwerkt).
  const s = Math.max(1, Math.ceil(Math.max(w, h) / 400));
  const nw = Math.floor(w / s), nh = Math.floor(h / s);
  const L = new Float32Array(nw * nh);
  for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
    const k = ((by0 + y * s) * W + bx0 + x * s) * 4;
    L[y * nw + x] = 0.299 * data[k] + 0.587 * data[k + 1] + 0.114 * data[k + 2];
  }
  const R = 4;   // 9-tap gemiddelde
  const measure = (horizontal) => {
    let sumD = 0, sumV = 0;
    const n1 = horizontal ? nh : nw, n2 = horizontal ? nw : nh;
    const at = horizontal ? (a, b) => L[a * nw + b] : (a, b) => L[b * nw + a];
    const blur = new Float32Array(n2);
    for (let a = 0; a < n1; a++) {
      let acc = 0;
      for (let b = -R; b <= R; b++) acc += at(a, Math.min(n2 - 1, Math.max(0, b)));
      for (let b = 0; b < n2; b++) {
        blur[b] = acc / (2 * R + 1);
        acc += at(a, Math.min(n2 - 1, b + R + 1)) - at(a, Math.max(0, b - R));
      }
      for (let b = 1; b < n2; b++) {
        const dO = Math.abs(at(a, b) - at(a, b - 1)), dB = Math.abs(blur[b] - blur[b - 1]);
        sumD += dO; sumV += Math.max(0, dO - dB);
      }
    }
    return sumD > 0 ? sumV / sumD : 0;
  };
  return Math.min(measure(true), measure(false));
}

// Kleurcontrast: welk deel van de dubbel- en triplering is herkenbaar rood of groen? Bepaalt hoe betrouwbaar de
// automatische kalibratie en de controle bij elke start zijn.
function colorContrast(frame, model) {
  const { width: W, height: H, data } = frame;
  let n = 0, hit = 0;
  for (const r of [(RINGS.dIn + RINGS.dOut) / 2, (RINGS.tIn + RINGS.tOut) / 2]) {
    for (let a = 0; a < 360; a += 1) {
      const t = ((a + 4.5) * Math.PI) / 180;   // niet op een spaak
      const p = model.toImage(r * Math.sin(t), -r * Math.cos(t));
      const u = Math.round(p.x), v = Math.round(p.y);
      if (u < 0 || v < 0 || u >= W || v >= H) continue;
      if (Math.abs(((a + 9) % 18) - 9) < 2.5) continue;           // dicht bij een draad overslaan
      const k = (v * W + u) * 4, R = data[k], G = data[k + 1], B = data[k + 2];
      const mx = Math.max(R, G, B), mn = Math.min(R, G, B);
      n++;
      if (mx > 25 && (mx - mn) / mx > 0.35 && (R === mx || G === mx)) hit++;
    }
  }
  return n ? hit / n : 0;
}

// Eén meting. model: kalibratie (of null). prev: vorige meting (voor ruis en beweging van de camera), optioneel.
export function measurePosition(frame, model = null, prevLum = null) {
  const out = { items: [], level: 'goed', advice: '', calibrated: !!model };
  const { width: W, height: H } = frame;
  // --- Gebied ---
  let box = [Math.round(W * 0.25), Math.round(H * 0.25), Math.round(W * 0.75), Math.round(H * 0.75)];
  let a = null;
  if (model) {
    a = assess(model);
    let x0 = W, y0 = H, x1 = 0, y1 = 0, inside = 0, total = 0, inside170 = 0;
    for (let k = 0; k < 72; k++) {
      const t = (k * 5 * Math.PI) / 180;
      const p = model.toImage(RINGS.dOut * Math.sin(t), -RINGS.dOut * Math.cos(t));
      const q = model.toImage(225 * Math.sin(t), -225 * Math.cos(t));
      x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
      total++;
      if (q.x >= 0 && q.y >= 0 && q.x < W && q.y < H) inside++;
      if (p.x >= 0 && p.y >= 0 && p.x < W && p.y < H) inside170++;
    }
    box = [Math.max(0, Math.floor(x0)), Math.max(0, Math.floor(y0)), Math.min(W, Math.ceil(x1)), Math.min(H, Math.ceil(y1))];
    const fill = Math.max((x1 - x0) / W, (y1 - y0) / H);
    // --- Borddekking ---
    const cov = inside170 / total, covAll = inside / total;
    let lvl = 'goed', tip = '';
    if (cov < 1) { lvl = 'slecht'; tip = 'Niet het hele scoregebied staat in beeld. Richt de camera meer op het midden van het bord.'; }
    else if (covAll < 1) { lvl = 'matig'; tip = 'De rand met cijfers valt deels buiten beeld. Pijlen net naast het bord worden dan gemist.'; }
    else if (fill > 0.92) { lvl = 'matig'; tip = 'Het bord vult bijna het hele beeld. Iets verder weg geeft ruimte voor missers.'; }
    else if (fill < 0.35) { lvl = 'matig'; tip = 'Het bord is klein in beeld. Dichterbij of inzoomen geeft meer detail.'; }
    out.items.push({ id: 'dekking', label: 'Borddekking', value: `${Math.round(fill * 100)}% van het beeld`, level: lvl, tip, raw: { fill, cov, covAll } });
    // --- Perspectief ---
    const p = a.pose, dir = Math.atan2(p.foot.y, p.foot.x) * 180 / Math.PI;   // waar staat de camera t.o.v. het bord
    const side = !p.fromImage || p.angle < 8 ? 'recht voor' : dir < -135 || dir > 135 ? 'links' : dir < -45 ? 'boven' : dir < 45 ? 'rechts' : 'onder';
    lvl = 'goed'; tip = '';
    if (!p.fromImage || p.angle < 20) { lvl = 'matig'; tip = 'De camera hangt bijna recht voor het bord: de punt verdwijnt dan achter de pijl. Kies 35 tot 45 graden schuin.'; }
    else if (p.angle > 62) { lvl = 'slecht'; tip = 'De camera kijkt erg schuin langs het bord. Hang hem verder naar voren (35 tot 45 graden).'; }
    else if (p.angle > 52) { lvl = 'matig'; tip = 'Vrij schuin. 35 tot 45 graden geeft de beste verhouding tussen punt en vervorming.'; }
    else if (side === 'onder') { lvl = 'matig'; tip = 'De camera hangt onder het bord. Met de lamp boven vallen schaduwen naar de camera toe; boven het bord is beter.'; }
    out.items.push({ id: 'perspectief', label: 'Perspectief', value: p.fromImage ? `${Math.round(p.angle)}° ${side === 'recht voor' ? 'recht voor' : side + ' het bord'}, ±${Math.round(p.distance / 10)} cm` : 'recht voor het bord', level: lvl, tip, raw: { angle: p.angle, side, distance: p.distance } });
    // --- Triplering ---
    const px = a.pxPerMm * (RINGS.tOut - RINGS.tIn);
    lvl = a.pxPerMm >= 1.1 ? 'goed' : a.pxPerMm >= 0.6 ? 'matig' : 'slecht';
    tip = lvl === 'goed' ? '' : 'De triplering is maar ' + px.toFixed(1) + ' pixels breed. Hang de camera dichterbij of gebruik het scherpe (hoofd)beeld.';
    out.items.push({ id: 'resolutie', label: 'Resolutie triplering', value: `${px.toFixed(1)} px (${a.pxPerMm.toFixed(2)} px/mm)`, level: lvl, tip, raw: { px, pxPerMm: a.pxPerMm } });
  }
  // --- Scherpte ---
  const sh = sharpness(frame, box);
  {
    const lvl = sh >= 0.45 ? 'goed' : sh >= 0.28 ? 'matig' : 'slecht';
    out.items.push({ id: 'scherpte', label: 'Scherpte', value: `${Math.round(sh * 100)}%`, level: lvl, tip: lvl === 'goed' ? '' : 'Het beeld is wazig. Maak de lens schoon, controleer de scherpstelling of hang de camera stiller.', raw: { sharpness: sh } });
  }
  // --- Belichting ---
  const { lum } = sampleRegion(frame, model, 3);
  const sorted = Float32Array.from(lum).sort();
  const q = f => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * f))] || 0;
  let clipped = 0, dark = 0;
  for (const v of lum) { if (v > 250) clipped++; if (v < 12) dark++; }
  clipped /= lum.length || 1; dark /= lum.length || 1;
  const p98 = q(0.98), med = q(0.5);
  {
    let lvl = 'goed', tip = '';
    if (clipped > 0.05) { lvl = 'slecht'; tip = 'Delen van het bord zijn overbelicht (wit). Draai de lamp weg of zorg dat er geen lamp of raam in beeld is.'; }
    else if (p98 < 70) { lvl = 'slecht'; tip = 'Het bord is te donker. Meer licht op het bord, liefst van boven of van voren.'; }
    else if (p98 < 120 || clipped > 0.01) { lvl = 'matig'; tip = p98 < 120 ? 'Vrij donker. Meer licht maakt de herkenning betrouwbaarder.' : 'Een klein deel is overbelicht.'; }
    out.items.push({ id: 'belichting', label: 'Belichting', value: `helderheid ${Math.round(med)} · licht ${Math.round(p98)}${clipped > 0.002 ? ` · ${(clipped * 100).toFixed(1)}% wit` : ''}`, level: lvl, tip, raw: { median: med, p98, clipped, dark } });
  }
  // --- Kleurcontrast (alleen met kalibratie) ---
  if (model) {
    const cc = colorContrast(frame, model);
    const lvl = cc >= 0.75 ? 'goed' : cc >= 0.5 ? 'matig' : 'slecht';
    out.items.push({ id: 'kleur', label: 'Kleurcontrast ringen', value: `${Math.round(cc * 100)}% herkenbaar`, level: lvl, tip: lvl === 'goed' ? '' : 'Rood en groen zijn slecht te onderscheiden (te donker, tegenlicht of kleurzweem). Meer wit licht op het bord helpt.', raw: { contrast: cc } });
  }
  // --- Ruis en stilstand (alleen bij opeenvolgende beelden) ---
  if (prevLum && prevLum.length === lum.length) {
    const d = new Float32Array(lum.length);
    for (let i = 0; i < lum.length; i++) d[i] = Math.abs(lum[i] - prevLum[i]);
    d.sort();
    const noise = d[d.length >> 1] / 0.674 / Math.SQRT2, moving = d[Math.floor(d.length * 0.95)];
    const lvl = moving > 40 ? 'slecht' : noise > 6 ? 'matig' : 'goed';
    out.items.push({ id: 'ruis', label: 'Beeldruis en stilstand', value: `ruis ${noise.toFixed(1)}${moving > 40 ? ' · beweging' : ''}`, level: lvl, tip: moving > 40 ? 'Het beeld beweegt. Zet de camera stevig vast.' : lvl === 'matig' ? 'Veel beeldruis, meestal door weinig licht.' : '', raw: { noise, moving } });
  }
  out.lum = lum;
  out.level = worst(...out.items.map(i => i.level));
  // Eén advies: het zwaarste probleem in een vaste volgorde van belang.
  const order = ['dekking', 'perspectief', 'belichting', 'scherpte', 'resolutie', 'kleur', 'ruis'];
  const first = out.items.filter(i => i.level !== 'goed').sort((x, y) => LEVEL[y.level] - LEVEL[x.level] || order.indexOf(x.id) - order.indexOf(y.id))[0];
  out.advice = first ? first.tip : (model ? 'Goede positie. Zet de camera zo vast.' : 'Beeld is bruikbaar. Kalibreer het bord voor de volledige meting.');
  return out;
}
