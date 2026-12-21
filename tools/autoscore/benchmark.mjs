// OKKIE. AutoScore — meetopstelling met SYNTHETISCHE beelden (tests/autoscore/synth.js).
// Meet per scenario: nauwkeurigheid per pijl en per beurt, doubles/triples, bull/25, missers, dubbele registraties,
// herkenning van het uittrekken, hoe vaak de motor om bevestiging vraagt en hoe vaak hij fout zit zónder te vragen.
// De kalibratie komt uit de automatische kalibratie op het lege bord (dus inclusief kalibratiefout).
//
//   node tools/autoscore/benchmark.mjs                 # alle scenario's, 8 beurten per scenario
//   node tools/autoscore/benchmark.mjs --turns 20 --only boven-45 --json uit.json
//
// Uitkomsten zijn simulaties: geschikt om de motor te vergelijken en te verbeteren, geen bewijs voor echte beelden.
import { makeCamera, renderBoard, renderFrame, makeDart, rng, randomTarget } from '../../tests/autoscore/synth.js';
import { autoCalibrate, assess, makeModel } from '../../js/autoscore/calibration.js';
import { createDetector } from '../../js/autoscore/detector.js';
import { scoreAt, RINGS } from '../../js/autoscore/geometry.js';
import { writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const TURNS = Number(arg('turns', 8));
const ONLY = arg('only', '');
const JSON_OUT = arg('json', '');
const ASK_BELOW = Number(arg('ask', 0.8));
const TRUTH = args.includes('--truth');   // grondwaarheid-kalibratie: scheidt kalibratiefout van herkenningsfout   // onder deze betrouwbaarheid vraagt de app om bevestiging

const W = 1280, H = 720;
const deg = a => (a * Math.PI) / 180;
// Camera op afstand d (mm) van het midden, onder elevatiehoek e t.o.v. de loodlijn op het bord, in richting az
// (0 = boven het bord, 90 = rechts, 180 = onder).
function camAt(d, e, az = 0, extra = {}) {
  const s = Math.sin(deg(e)) * d;
  return { pos: [s * Math.sin(deg(az)), -s * Math.cos(deg(az)), -Math.cos(deg(e)) * d], ...extra };
}

const LIGHT_TOP = [0, -700, -600];
export const SCENARIOS = [
  { id: 'boven-45', label: 'Boven het bord, 45°, 47 cm, licht boven', cam: camAt(470, 45, 0, { fovH: 80 }), light: LIGHT_TOP },
  { id: 'boven-35', label: 'Boven, 35°, 55 cm', cam: camAt(550, 35, 0, { fovH: 70 }), light: LIGHT_TOP },
  { id: 'boven-55', label: 'Boven, 55°, 42 cm', cam: camAt(420, 55, 0, { fovH: 90 }), light: LIGHT_TOP },
  { id: 'zij-45', label: 'Rechts naast het bord, 45°', cam: camAt(470, 45, 90, { fovH: 80 }), light: LIGHT_TOP },
  { id: 'onder-45', label: 'Onder het bord, 45° (licht boven)', cam: camAt(470, 45, 180, { fovH: 80 }), light: LIGHT_TOP },
  { id: 'frontaal', label: 'Recht voor het bord (10°)', cam: camAt(600, 10, 0, { fovH: 65 }), light: LIGHT_TOP },
  { id: 'groothoek', label: 'Boven 45°, groothoeklens (k1 −0,12)', cam: camAt(380, 45, 0, { fovH: 100, k1: -0.12 }), light: LIGHT_TOP },
  { id: 'laag-licht', label: 'Boven 45°, weinig licht en veel ruis', cam: camAt(470, 45, 0, { fovH: 80 }), light: LIGHT_TOP, gain: 0.45, noise: 6 },
  { id: 'wisselend-licht', label: 'Boven 45°, licht wisselt ±12% per beeld', cam: camAt(470, 45, 0, { fovH: 80 }), light: LIGHT_TOP, flicker: 0.12 },
  { id: 'zijlicht', label: 'Boven 45°, lamp links (lange schaduwen)', cam: camAt(470, 45, 0, { fovH: 80 }), light: [-900, -100, -500] },
  { id: 'groepje-t20', label: 'Boven 45°, alle pijlen in en rond T20 (afdekking)', cam: camAt(470, 45, 0, { fovH: 80 }), light: LIGHT_TOP, cluster: true },
  { id: 'verstopt', label: 'Boven 45°, pijlen landen achter een eerdere pijl (punt deels verborgen)', cam: camAt(470, 45, 0, { fovH: 80 }), light: LIGHT_TOP, hide: true },
  { id: 'tegelijk', label: 'Boven 45°, twee pijlen tussen twee stille momenten (snel gegooid)', cam: camAt(470, 45, 0, { fovH: 80 }), light: LIGHT_TOP, together: true },
  { id: 'plafond-2k', label: 'Plafond, 40°, 90 cm, 2304×1296 (verwachte LSC-opstelling)', cam: camAt(900, 40, 0, { fovH: 90 }), light: LIGHT_TOP, size: [2304, 1296] },
  { id: 'substroom', label: 'Boven 45°, 640×360 (substroom)', cam: camAt(470, 45, 0, { fovH: 80 }), light: LIGHT_TOP, size: [640, 360] },
];

function clusterTarget(r) {
  const a = deg((r() - 0.5) * 22), rad = RINGS.tIn - 8 + r() * 24;
  return { x: rad * Math.sin(a), y: -rad * Math.cos(a) };
}

function category(code) {
  if (code === 'DB') return 'bull';
  if (code === 'SB') return '25';
  if (code === 'M') return 'mis';
  return { S: 'enkel', D: 'double', T: 'triple' }[code[0]];
}

export function runScenario(sc, turns = TURNS, seed = 1) {
  const [w, h] = sc.size || [W, H];
  const cam = makeCamera({ width: w, height: h, ...sc.cam });
  const base = renderBoard(cam, { light: sc.light });
  const r = rng(seed * 7919 + sc.id.length);
  let fseed = seed * 100000;
  const frame = (darts, extra = {}) => renderFrame(base, darts, { seed: fseed++, noise: sc.noise ?? 2.5, gain: (sc.gain ?? 1) * (1 + (sc.flicker ? (r() - 0.5) * 2 * sc.flicker : 0)), ...extra });
  const empty = frame([]);
  const cal = autoCalibrate(empty);
  const res = { id: sc.id, label: sc.label, calibration: { ok: cal.ok, error: cal.error, points: cal.inliers }, darts: 0, correct: 0, missing: 0, extra: 0, asked: 0, silentWrong: 0, wrongAsked: 0, turns: 0, turnsCorrect: 0, removals: 0, removalsSeen: 0, ms: [], cats: {}, tipErr: [], confusion: [], samples: [] };
  if (!cal.ok && !cal.model) { res.error = cal.reason; return res; }
  const model = cal.ok && !TRUTH ? cal.model : makeModel({ width: w, height: h, H: cam.H, k1: sc.cam.k1 || 0 });
  if (!cal.ok) res.calibration.fallback = 'grondwaarheid';
  res.assess = assess(model);
  const det = createDetector(model);
  for (let i = 0; i < 3; i++) det.process(frame([]));
  for (let t = 0; t < turns; t++) {
    const darts = [];
    let turnOk = true;
    const pending = [];
    let prevTg = null;
    for (let k = 0; k < 3; k++) {
      let tg = sc.cluster ? clusterTarget(r) : randomTarget(r);
      if (sc.hide && prevTg && r() < 0.75) {
        // Achter de vorige pijl: verder van het voetpunt van de camera af, vlak achter de punt.
        const f = det.pose.foot, dx = prevTg.x - f.x, dy = prevTg.y - f.y, n = Math.hypot(dx, dy) || 1, off = 8 + r() * 27, lat = (r() - 0.5) * 8;
        const h2 = { x: prevTg.x + (dx / n) * off - (dy / n) * lat, y: prevTg.y + (dy / n) * off + (dx / n) * lat };
        if (Math.hypot(h2.x, h2.y) < RINGS.dOut - 2) tg = h2;
      }
      prevTg = tg;
      const d = makeDart(tg.x, tg.y, r, { colorIndex: k });
      // Vliegende pijl / hand in beeld = beweging.
      det.process(frame(darts, { hand: { x: w * (0.3 + r() * 0.4), y: h * (0.3 + r() * 0.4), dx: 60, dy: 20, r: w * 0.03 } }));
      darts.push(d);
      pending.push(tg);
      if (sc.together && k === 0 && t % 2 === 0) { det.process(frame(darts)); continue; }   // te kort stil voor een analyse
      let evs = [];
      for (let f = 0; f < 3; f++) evs = evs.concat(det.process(frame(darts)));
      const dd = evs.filter(e => e.type === 'dart');
      // Meldingen koppelen aan de werkelijke pijlen (dichtstbijzijnde punt).
      const used = new Set();
      for (const p of pending) {
        const truth = scoreAt(p.x, p.y);
        const cat = category(truth);
        res.cats[cat] ??= { n: 0, ok: 0 };
        res.cats[cat].n++; res.darts++;
        let bi = -1, bd = Infinity;
        dd.forEach((e, i) => { if (used.has(i)) return; const q = Math.hypot(e.tip.x - p.x, e.tip.y - p.y); if (q < bd) { bd = q; bi = i; } });
        if (bi < 0) { res.missing++; turnOk = false; res.confusion.push([truth, '-']); continue; }
        used.add(bi);
        const got = dd[bi];
        res.ms.push(got.ms);
        res.tipErr.push(bd);
        res.samples.push({ err: bd, sigma: got.sigma, wire: got.wire, conf: got.confidence, ok: got.code === truth, notes: got.notes });
        const ok = got.code === truth;
        const asked = got.confidence < ASK_BELOW;
        if (asked) res.asked++;
        if (ok) { res.correct++; res.cats[cat].ok++; } else { turnOk = false; res.confusion.push([truth, got.code, got.confidence, { truth: { x: +p.x.toFixed(1), y: +p.y.toFixed(1) }, tip: got.tip, notes: got.notes, alt: got.alternatives }]); if (asked) res.wrongAsked++; else res.silentWrong++; }
      }
      res.extra += dd.length - used.size;
      pending.length = 0;
    }
    res.turns++; if (turnOk) res.turnsCorrect++;
    // Pijlen uittrekken: hand in beeld, daarna leeg bord.
    det.process(frame(darts, { hand: { x: w * 0.5, y: h * 0.45, dx: 100, dy: 0, r: w * 0.06 } }));
    let evs = [];
    for (let f = 0; f < 3; f++) evs = evs.concat(det.process(frame([])));
    res.removals++;
    if (evs.some(e => e.type === 'removed')) res.removalsSeen++;
    else { det.resetEmpty(); }
    // Stille beelden zonder worp: elke pijlmelding hier is een dubbele registratie.
    for (let f = 0; f < 2; f++) res.extra += det.process(frame([])).filter(e => e.type === 'dart').length;
  }
  return res;
}

function pct(a, b) { return b ? ((100 * a) / b).toFixed(1) + '%' : '–'; }
function median(a) { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; }

export function summary(res) {
  const c = k => res.cats[k] ? `${res.cats[k].ok}/${res.cats[k].n}` : '–';
  return {
    scenario: res.label,
    kalibratie: res.calibration.ok ? `auto, ${res.calibration.points} ptn, ${res.calibration.error.toFixed(2)} px` : 'mislukt' + (res.calibration.fallback ? ' (grondwaarheid gebruikt)' : ''),
    positie: res.assess ? `${res.assess.level} (${res.assess.pose.angle.toFixed(0)}°, ${res.assess.pxPerMm.toFixed(2)} px/mm)` : '–',
    perPijl: pct(res.correct, res.darts),
    perBeurt: pct(res.turnsCorrect, res.turns),
    double: c('double'), triple: c('triple'), bull: c('bull'), '25': c('25'), enkel: c('enkel'), mis: c('mis'),
    gemist: res.missing, dubbel: res.extra,
    gevraagd: pct(res.asked, res.darts),
    foutZonderVraag: pct(res.silentWrong, res.darts),
    uittrekken: `${res.removalsSeen}/${res.removals}`,
    puntfoutMediaanMm: median(res.tipErr).toFixed(2),
    msMediaan: median(res.ms),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const list = SCENARIOS.filter(s => !ONLY || ONLY.split(',').includes(s.id));
  const out = [], allSamples = [];
  for (const sc of list) {
    const t = Date.now();
    const res = runScenario(sc);
    const s = summary(res);
    out.push({ ...s, raw: { ...res, ms: undefined, tipErr: undefined, samples: undefined } });
    allSamples.push(...res.samples);
    console.log(`${sc.id.padEnd(16)} pijl ${s.perPijl.padStart(6)}  beurt ${s.perBeurt.padStart(6)}  D ${s.double.padEnd(6)} T ${s.triple.padEnd(6)} B ${s.bull.padEnd(5)} 25 ${s['25'].padEnd(5)} mis ${s.mis.padEnd(5)} gemist ${s.gemist} dubbel ${s.dubbel} gevraagd ${s.gevraagd} stil-fout ${s.foutZonderVraag} uit ${s.uittrekken} fout ${s.puntfoutMediaanMm}mm ${s.msMediaan}ms [${((Date.now() - t) / 1000).toFixed(0)}s] ${s.positie}`);
    if (res.confusion.length) console.log('   fout:', res.confusion.map(c => c.slice(0, 2).join('→') + (c[2] !== undefined ? `(${c[2]})` : '')).join(' '));
    if (args.includes('--verbose')) for (const c of res.confusion) if (c[3]) console.log('     ', JSON.stringify(c[3]));
  }
  if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify({ datum: new Date().toISOString(), beurten: TURNS, vraagDrempel: ASK_BELOW, resultaten: out, samples: allSamples }, null, 2));
}
