// AutoScore-herkenningsmotor met SYNTHETISCHE beelden (tests/autoscore/synth.js): bordgeometrie, homografie,
// kalibratie (ook bij slecht licht), controle van een vaste kalibratie, meetlat camerapositie, herkenning van pijlen,
// uittrekken en geen dubbele registraties. Zegt niets over echte camerabeelden; dat staat in docs/autoscore.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreAt, wireDistance, scoreWithAlternatives, RINGS, boardPoint } from '../../js/autoscore/geometry.js';
import * as Hm from '../../js/autoscore/homography.js';
import { autoCalibrate, fromManualPoints, verifyCalibration, ensureCalibration, makeModel, modelFromJSON } from '../../js/autoscore/calibration.js';
import { createDetector } from '../../js/autoscore/detector.js';
import { measurePosition } from '../../js/autoscore/positioning.js';
import { codecFromSps, splitNals, createUnitParser } from '../../js/autoscore/bridge-client.js';
import { loadSettings, saveSettings, storeCalibration, calibrationFor } from '../../js/autoscore/settings.js';
import { makeCamera, renderBoard, renderFrame, makeDart, rng } from '../autoscore/synth.js';
import { CAL_POINTS } from '../../js/autoscore/geometry.js';

const W = 640, H = 360;
const cam = makeCamera({ width: W, height: H, pos: [0, -260, -300], fovH: 70 });
const base = renderBoard(cam, { light: [0, -700, -600] });
const maxError = (m, c = cam) => {
  let e = 0;
  for (const r of [20, 100, 166]) for (let a = 0; a < 360; a += 30) {
    const p = boardPoint(a, r), t = c.project([p.x, p.y, 0]), q = m.toImage(p.x, p.y);
    // Alleen zichtbare punten: buiten beeld is de kalibratie een extrapolatie en niet te controleren.
    if (t.x < 0 || t.y < 0 || t.x >= W || t.y >= H) continue;
    e = Math.max(e, Math.hypot(t.x - q.x, t.y - q.y));
  }
  return e;
};

test('bordgeometrie: vakken, ringen en draadafstand', () => {
  assert.equal(scoreAt(0, 0), 'DB');
  assert.equal(scoreAt(0, -10), 'SB');
  assert.equal(scoreAt(0, -103), 'T20');
  assert.equal(scoreAt(103, 0), 'T6');
  assert.equal(scoreAt(0, 166), 'D3');
  assert.equal(scoreAt(-166, 0), 'D11');
  assert.equal(scoreAt(0, -180), 'M');
  assert.equal(scoreAt(...Object.values(boardPoint(18 * 5, 60))), 'S6');
  assert.ok(Math.abs(wireDistance(0, -103) - 4) < 0.01);
  const s = scoreWithAlternatives(0, -99.5, 1.5);
  assert.equal(s.code, 'T20');
  assert.ok(s.confidence < 0.5 && s.alternatives.includes('S20'));
});

test('homografie: punten heen en terug, en de camerastand', () => {
  const pts = CAL_POINTS.map(p => ({ x: p.x, y: p.y }));
  const img = pts.map(p => cam.project([p.x, p.y, 0]));
  const Hh = Hm.fromPoints(pts, img);
  const q = Hm.apply(Hh, 50, -20), t = cam.project([50, -20, 0]);
  assert.ok(Math.hypot(q.x - t.x, q.y - t.y) < 0.01);
  const pose = Hm.cameraPose(cam.H, W, H);
  assert.ok(Math.abs(pose.angle - 40.9) < 1.5, 'hoek ' + pose.angle);
  assert.ok(pose.foot.y < -200, 'camera boven het bord');
});

test('automatische kalibratie, ook bij weinig licht, warm licht en tegenlicht', () => {
  for (const light of [{}, { gain: 0.35, noise: 4 }, { gain: 0.08, noise: 3 }, { tint: [1.1, 0.85, 0.55] }, { gain: 0.45, glare: { x: 320, y: 0, r: 140, k: 1.4 } }]) {
    const r = autoCalibrate(renderFrame(base, [], { seed: 3, ...light }));
    assert.equal(r.ok, true, JSON.stringify(light) + ' ' + r.reason);
    assert.ok(maxError(r.model) < 2.5, 'fout ' + maxError(r.model));
  }
  const donker = autoCalibrate(renderFrame(base, [], { seed: 3, gain: 0.04, noise: 3 }));
  assert.equal(donker.ok, false);
  assert.match(donker.reason, /donker/);
});

test('handmatige kalibratie met vier punten', () => {
  const m = fromManualPoints(CAL_POINTS.map(p => cam.project([p.x, p.y, 0])), W, H);
  assert.ok(maxError(m) < 0.5);
  const j = modelFromJSON(JSON.parse(JSON.stringify(m.toJSON())));
  assert.ok(maxError(j) < 0.5);
});

test('vaste kalibratie: past → ok; camera verschoven → automatisch opnieuw', () => {
  const r = autoCalibrate(renderFrame(base, [], { seed: 5 }));
  assert.equal(verifyCalibration(renderFrame(base, [], { seed: 6 }), r.model).status, 'ok');
  const cam2 = makeCamera({ width: W, height: H, pos: [12, -250, -305], fovH: 70, target: [4, 3, 0] });
  const f2 = renderFrame(renderBoard(cam2), [], { seed: 7 });
  assert.equal(verifyCalibration(f2, r.model).status, 'opnieuw');
  const e = ensureCalibration(f2, r.model);
  assert.equal(e.ok, true);
  assert.ok(['bijgesteld', 'nieuw'].includes(e.status));
  assert.ok(maxError(e.model, cam2) < 2.5, 'bord deels buiten beeld: ' + maxError(e.model, cam2));
});

test('meetlat camerapositie geeft alle onderdelen en één advies', () => {
  const r = autoCalibrate(renderFrame(base, [], { seed: 5 }));
  const m = measurePosition(renderFrame(base, [], { seed: 8 }), r.model);
  const ids = m.items.map(i => i.id);
  for (const id of ['dekking', 'perspectief', 'resolutie', 'scherpte', 'belichting', 'kleur']) assert.ok(ids.includes(id), id);
  assert.ok(m.advice.length > 5);
  const pers = m.items.find(i => i.id === 'perspectief');
  assert.equal(pers.raw.side, 'boven');
  const zonder = measurePosition(renderFrame(base, [], { seed: 8 }), null);
  assert.deepEqual(zonder.items.map(i => i.id), ['scherpte', 'belichting']);
});

test('herkenning: pijlen, uittrekken, geen dubbele meldingen', () => {
  const model = makeModel({ width: W, height: H, H: cam.H });
  const det = createDetector(model);
  let seed = 1;
  const f = (darts, extra = {}) => renderFrame(base, darts, { seed: seed++, ...extra });
  for (let i = 0; i < 3; i++) det.process(f([]));
  const r = rng(4), darts = [], targets = [[0, -103], [-60, 20], [0, 166]];
  const got = [];
  for (const [x, y] of targets) {
    det.process(f(darts, { hand: { x: 300, y: 150, dx: 40, dy: 0, r: 25 } }));
    darts.push(makeDart(x, y, r));
    for (let k = 0; k < 3; k++) got.push(...det.process(f(darts)).filter(e => e.type === 'dart'));
    // Stil blijven: geen nieuwe meldingen.
    for (let k = 0; k < 2; k++) assert.equal(det.process(f(darts)).filter(e => e.type === 'dart').length, 0);
  }
  assert.deepEqual(got.map(e => e.code), ['T20', 'S8', 'D3']);
  for (const e of got) { assert.ok(e.confidence >= 0 && e.confidence <= 1); assert.ok(Array.isArray(e.alternatives)); }
  det.process(f(darts, { hand: { x: 320, y: 160, dx: 80, dy: 0, r: 40 } }));
  let ev = [];
  for (let k = 0; k < 3; k++) ev = ev.concat(det.process(f([])));
  assert.ok(ev.some(e => e.type === 'removed'));
});

test('herkenning: hetzelfde beeld twee keer telt niet als stil beeld', () => {
  const model = makeModel({ width: W, height: H, H: cam.H });
  const det = createDetector(model);
  const leeg = renderFrame(base, [], { seed: 1 });
  det.process(leeg); det.process(leeg); det.process(leeg);
  assert.equal(det.state.hasRef, false);
});

test('herkenning: een stilstaande hand is geen pijl', () => {
  const model = makeModel({ width: W, height: H, H: cam.H });
  const det = createDetector(model);
  let seed = 1;
  for (let i = 0; i < 3; i++) det.process(renderFrame(base, [], { seed: seed++ }));
  const ev = [];
  for (let i = 0; i < 4; i++) ev.push(...det.process(renderFrame(base, [], { seed: seed++, hand: { x: 320, y: 170, dx: 60, dy: 10, r: 45 } })));
  assert.equal(ev.filter(e => e.type === 'dart').length, 0);
});

test('camerabrug-client: codec uit SPS, NAL-splitsing en stroomopbouw', () => {
  assert.equal(codecFromSps(new Uint8Array([0x67, 0x4d, 0x40, 0x1f])), 'avc1.4d401f');
  const au = new Uint8Array([0, 0, 0, 1, 0x67, 1, 2, 0, 0, 1, 0x68, 3, 0, 0, 0, 1, 0x65, 4, 5]);
  assert.deepEqual(splitNals(au).map(n => n[0]), [0x67, 0x68, 0x65]);
  const units = [];
  const parse = createUnitParser(u => units.push(u));
  const kop = (len, key) => { const b = new Uint8Array(12); const dv = new DataView(b.buffer); dv.setUint32(0, len); dv.setUint32(4, 66); dv.setUint32(8, key ? 1 : 0); return b; };
  const all = new Uint8Array([...kop(3, true), 1, 2, 3, ...kop(2, false), 9, 9]);
  parse(all.subarray(0, 7)); parse(all.subarray(7, 20)); parse(all.subarray(20));
  assert.equal(units.length, 2);
  assert.deepEqual([...units[0].data], [1, 2, 3]);
  assert.equal(units[0].key, true);
  assert.equal(units[1].key, false);
});

test('instellingen: eigen sleutel, kalibratie per camera en bord', () => {
  const mem = new Map(), storage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  const s = loadSettings(storage);
  assert.equal(s.enabled, false);
  s.source = 'brug'; s.bridge.stream = 'main';
  storeCalibration(s, { width: 1, height: 1, H: [1, 0, 0, 0, 1, 0, 0, 0, 1], k1: 0 }, 'automatisch');
  saveSettings(s, storage);
  assert.ok(mem.has('okkie.autoscore'));
  assert.ok(!mem.has('oche.data'));
  const t = loadSettings(storage);
  assert.equal(calibrationFor(t).method, 'automatisch');
  t.board = 'bord-2';
  assert.equal(calibrationFor(t), null);
});

test('IP-camera rechtstreeks (iPhone-app): adresregels, eigen kalibratiesleutel, alleen in de app', async () => {
  const { validCameraHost, appCameraAvailable } = await import('../../js/autoscore/app-camera.js');
  for (const ok of ['192.168.1.40', '10.0.0.2', '172.16.5.9', '172.31.255.1']) assert.equal(validCameraHost(ok), true, ok);
  for (const no of ['8.8.8.8', '172.32.0.1', '192.169.1.1', '127.0.0.1', 'localhost', 'camera.local', '192.168.1', '192.168.1.400', '']) assert.equal(validCameraHost(no), false, no);
  assert.equal(appCameraAvailable(), false, 'niet in de browser of Node');
  const { defaults, cameraKey, loadSettings } = await import('../../js/autoscore/settings.js');
  const s = { ...defaults(), source: 'app', camera: { host: '192.168.1.40', port: 8554, stream: 'sub' } };
  assert.equal(cameraKey(s), 'app:sub');
  assert.notEqual(cameraKey({ ...s, source: 'brug' }), cameraKey(s), 'kalibraties van brug en app lopen niet door elkaar');
  // Oude instellingen zonder camera-blok blijven werken.
  const mem = new Map([['okkie.autoscore', JSON.stringify({ v: 1, enabled: true, source: 'toestel' })]]);
  const l = loadSettings({ getItem: k => mem.get(k) ?? null });
  assert.deepEqual(l.camera, { host: '', port: 8554, stream: 'main' });
  assert.equal(l.enabled, true);
});

test('grabber: werkgebied geeft dezelfde pixels als het hele beeld en tekent zonder bronrechthoek (WebKit)', async () => {
  const { createGrabber } = await import('../../js/autoscore/engine.js');
  const W = 40, H = 30, src = new Uint8ClampedArray(W * H * 4).map((_, i) => (i * 37) % 251);
  const calls = [];
  // Minimaal software-canvas: alleen tekenen op gehele posities zonder schaal (zoals de grabber het doet).
  globalThis.OffscreenCanvas = class {
    constructor(w, h) { this.width = w; this.height = h; }
    getContext() {
      const cv = this;
      return {
        drawImage(s, ...a) {
          calls.push(a.length);
          assert.equal(a.length, 4, 'alleen drawImage(bron, x, y, b, h)');
          const [dx, dy, dw, dh] = a; assert.equal(dw, W); assert.equal(dh, H);
          cv.px = new Uint8ClampedArray(cv.width * cv.height * 4);
          for (let y = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++) {
            const sx = x - dx, sy = y - dy; if (sx < 0 || sy < 0 || sx >= W || sy >= H) continue;
            for (let c = 0; c < 4; c++) cv.px[(y * cv.width + x) * 4 + c] = s[(sy * W + sx) * 4 + c];
          }
        },
        getImageData(x, y, w, h) {
          const out = new Uint8ClampedArray(w * h * 4);
          for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) for (let c = 0; c < 4; c++) out[(j * w + i) * 4 + c] = cv.px[((y + j) * cv.width + x + i) * 4 + c];
          return { data: out, width: w, height: h };
        },
      };
    }
  };
  try {
    const grab = createGrabber();
    const full = grab(src, W, H);
    const part = grab(src, W, H, { x: 7.2, y: 4, w: 20, h: 50 });
    assert.deepEqual(part.crop, { x: 7, y: 4 });
    assert.equal(part.width, 20); assert.equal(part.height, 26);
    for (let j = 0; j < part.height; j++) for (let i = 0; i < part.width; i++) for (let c = 0; c < 4; c++)
      assert.equal(part.data[(j * part.width + i) * 4 + c], full.data[((j + 4) * W + i + 7) * 4 + c]);
    assert.deepEqual(calls, [4, 4]);
  } finally { delete globalThis.OffscreenCanvas; }
});
