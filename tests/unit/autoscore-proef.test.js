// Praktijkproef (js/autoscore/proef-data.js): uitkomsten per pijl, doelen, CSV, ZIP en export zonder adressen.
// Fictieve gegevens.
import test from 'node:test';
import assert from 'node:assert/strict';
import { nieuweProef, nieuweBeurt, herkendePijl, gemistePijl, uitkomst, inKeuzes, resultaten, naarCSV, maakZip, leesZip, crc32, exportGegevens, wilson, geworpen } from '../../js/autoscore/proef-data.js';

const ev = (code, confidence, alternatives = [], ms = 20) => ({ type: 'dart', code, confidence, alternatives, notes: [], sigma: 1, wire: 2, tip: { x: 0, y: -100 }, image: { x: 10, y: 10 }, ms });
function proefMet(beurten, askBelow = 0.8) {
  const p = nieuweProef({ doel: 100, askBelow, bron: { soort: 'brug', stroom: 'main', url: 'http://10.11.12.13:8787', token: 'xxxx-yyyy' } });
  for (const pijlen of beurten) {
    const b = nieuweBeurt(p);
    for (const x of pijlen) b.pijlen.push(x);
    b.bevestigd = true; b.verwijderd = 'auto';
  }
  return p;
}

test('uitkomst per pijl: goed, fout, spook, gemist; juiste antwoord tussen de keuzes', () => {
  const goed = herkendePijl(ev('T20', 0.95), { naBeweging: 600 });
  const fout = { ...herkendePijl(ev('S1', 0.9, ['S20'])), werkelijk: 'S20' };
  const spook = { ...herkendePijl(ev('S5', 0.85)), werkelijk: null };
  const gemist = gemistePijl('D16');
  assert.deepEqual([goed, fout, spook, gemist].map(uitkomst), ['goed', 'fout', 'spook', 'gemist']);
  assert.equal(inKeuzes(fout), true);
  assert.equal(inKeuzes({ ...fout, werkelijk: 'T5' }), false);
  assert.equal(goed.zouVragen, false);
  assert.equal(herkendePijl(ev('T20', 0.7)).zouVragen, true);
});

test('doelen: herkend, handmatig, stil fout, uittrekken en vertraging', () => {
  const ok = Array.from({ length: 30 }, (_, k) => [0, 1, 2].map(i => herkendePijl(ev('T20', 0.95, [], 15), { naBeweging: 500 + k + i })));
  let r = resultaten(proefMet(ok));
  assert.equal(r.pijlen, 90);
  assert.equal(r.herkend, 1);
  assert.equal(r.handmatigFrac, 0);
  assert.equal(r.stilFoutFrac, 0);
  assert.equal(r.verwijderen, 1);
  assert.ok(r.doelen.every(d => d.ok), JSON.stringify(r.doelen.filter(d => !d.ok)));
  // Eén stille fout, één twijfel (goed), één gemiste mis-pijl.
  const p = proefMet([...ok, [{ ...herkendePijl(ev('S1', 0.9)), werkelijk: 'S20' }, herkendePijl(ev('D3', 0.6, ['S3'])), gemistePijl('M')]]);
  r = resultaten(p);
  assert.equal(r.pijlen, 93);
  assert.equal(r.tel.stilFout, 1);
  assert.equal(r.tel.gevraagd, 1);
  assert.equal(r.tel.gemist, 1);
  assert.equal(r.tel.gemistMis, 1);
  assert.equal(r.handmatig, 2);
  assert.ok(Math.abs(r.herkend - 91 / 93) < 1e-9);
  assert.equal(r.doelen.find(d => d.id === 'stilFout').ok, false);
  // Uittrekken met de knop en vals alarm tellen niet als goed.
  p.beurten[0].verwijderd = 'gemist'; p.beurten[1].valsVerwijderd = 1;
  r = resultaten(p);
  assert.ok(r.verwijderen < 1);
  assert.equal(r.valsVerwijderd, 1);
  assert.equal(r.doelen.find(d => d.id === 'verwijderen').ok, false);
});

test('onbevestigde beurten tellen niet mee; netwerkuitval en herstel', () => {
  const p = proefMet([[herkendePijl(ev('S5', 0.9))]]);
  const open = nieuweBeurt(p); open.pijlen.push(herkendePijl(ev('S6', 0.9)));
  assert.equal(resultaten(p).pijlen, 1);
  assert.equal(geworpen(p), 2);   // voortgang telt wel alles wat gegooid is
  p.netwerk.push({ weg: '2026-12-20T10:00:00.000Z', terug: '2026-12-20T10:00:04.000Z' }, { weg: '2026-12-20T10:05:00.000Z', terug: null });
  const r = resultaten(p);
  assert.equal(r.netwerk.onderbrekingen, 2);
  assert.equal(r.netwerk.hersteld, 1);
  assert.equal(r.netwerk.langsteMs, 4000);
  assert.equal(r.doelen.find(d => d.id === 'netwerk').ok, false);
});

test('Wilson-interval: 100 van 100 goed is nog geen 100 % zekerheid', () => {
  const [lo, hi] = wilson(100, 100);
  assert.ok(lo > 0.95 && lo < 0.97 && hi > 0.9999);
  assert.deepEqual(wilson(0, 0), [0, 1]);
});

test('CSV: kop plus één regel per pijl, puntkomma en Nederlandse komma', () => {
  const p = proefMet([[herkendePijl(ev('T20', 0.912), { naBeweging: 640 }), gemistePijl('M')]]);
  const rows = naarCSV(p).trim().split('\n');
  assert.equal(rows.length, 3);
  assert.match(rows[1], /^1;1;T20;T20;goed;0,912;nee;ja;/);
  assert.match(rows[2], /^1;2;;M;gemist;/);
});

test('ZIP: wat erin gaat komt er ongewijzigd uit (CRC volgens de norm)', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  const bin = new Uint8Array(5000).map((_, i) => (i * 31) & 255);
  const zip = maakZip([{ name: 'proef.json', data: '{"a":1}' }, { name: 'beelden/b001-p1.jpg', data: bin }]);
  const files = leesZip(zip);
  assert.equal(new TextDecoder().decode(files.get('proef.json')), '{"a":1}');
  assert.deepEqual([...files.get('beelden/b001-p1.jpg')], [...bin]);
});

test('export bevat geen camera-adres of toegangscode, wel de samenvatting', () => {
  const p = proefMet([[herkendePijl(ev('T20', 0.95))]]);
  const e = exportGegevens(p);
  const s = JSON.stringify(e);
  assert.doesNotMatch(s, /10\.11\.12\.13|xxxx-yyyy|"token"|"url"/);
  assert.equal(e.bron.soort, 'brug');
  assert.equal(e.samenvatting.pijlen, 1);
  assert.ok(p.bron.url, 'het origineel op het toestel blijft ongewijzigd');
});

// Analysetool: de herkenning opnieuw draaien op bewaarde beelden (hier SYNTHETISCHE beelden, zonder JPEG/ffmpeg).
test('analysetool: opnieuw herkennen op bewaarde beelden, drempeladvies en betrouwbaarheid', async () => {
  const { opnieuw, drempels, betrouwbaarheid } = await import('../../tools/autoscore/proef-analyse.mjs');
  const { makeCamera, renderBoard, renderFrame, makeDart, rng } = await import('../autoscore/synth.js');
  const { autoCalibrate } = await import('../../js/autoscore/calibration.js');
  const { createDetector } = await import('../../js/autoscore/detector.js');
  const W = 960, H = 540, d = 470, s = Math.sin(Math.PI / 4) * d;
  const cam = makeCamera({ width: W, height: H, pos: [0, -s, -Math.cos(Math.PI / 4) * d], fovH: 80 });
  const base = renderBoard(cam, { light: [0, -700, -600] });
  const r = rng(5);
  const cal = autoCalibrate(renderFrame(base, [], { seed: 1 }));
  assert.ok(cal.ok);
  const roi = createDetector(cal.model).roi;
  const crop = f => { const out = new Uint8ClampedArray(roi.w * roi.h * 4); for (let y = 0; y < roi.h; y++) out.set(f.data.subarray(((roi.y + y) * W + roi.x) * 4, ((roi.y + y) * W + roi.x + roi.w) * 4), y * roi.w * 4); return out; };
  const files = new Map(), beeldInfo = {};
  const put = (name, frame) => { files.set(name, crop(frame)); beeldInfo[name] = { crop: { ...roi }, breed: W, hoog: H }; return name; };
  const { scoreAt } = await import('../../js/autoscore/geometry.js');
  // Midden in een vak (hoek k×18°, 0 = de 20, met de klok mee): T20, enkel 6, enkel 19.
  const at = (k, rr) => [rr * Math.sin(k * Math.PI / 10), -rr * Math.cos(k * Math.PI / 10)];
  const targets = [at(0, 103), at(5, 135), at(11, 60)].map(([x, y]) => [x, y, scoreAt(x, y)]);
  assert.deepEqual(targets.map(t => t[2]), ['T20', 'S6', 'S19']);
  const darts = [], pijlen = [];
  const leeg = put('beelden/b001-leeg.jpg', renderFrame(base, [], { seed: 2 }));
  targets.forEach(([x, y, code], k) => {
    darts.push(makeDart(x, y, r, { colorIndex: k }));
    const beeld = put(`beelden/b001-p${k + 1}.jpg`, renderFrame(base, darts, { seed: 10 + k }));
    pijlen.push({ ...herkendePijl(ev(code, 0.9)), beeld, at: `2026-12-20T10:00:0${k}.000Z` });
  });
  const proef = proefMet([pijlen]);
  proef.kalibratie = cal.model.toJSON(); proef.beeldInfo = beeldInfo; proef.beurten[0].leeg = leeg;
  const o = opnieuw(proef, files, { decode: b => b });
  assert.equal(o.pijlen, 3);
  assert.equal(o.goed, 3, JSON.stringify(o.details));
  assert.equal(o.stilFout, 0);
  // Drempeladvies en betrouwbaarheid op de live-gegevens.
  const dr = drempels(proef);
  assert.equal(dr.rows.length, 10);
  assert.equal(dr.advies.drempel, 0.5);
  assert.equal(betrouwbaarheid(proef).find(k => k.aantal).aantal, 3);
});
