// Camerabrug (tools/camerabrug): toegangscode, CORS, alleen app-bestanden, doorgeven van H.264-beelden en wegvallen
// van de camera. Met een nagebootste RTSP-camera en een klein synthetisch testbeeld (geen camerabeelden).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { maakBrug } from '../../tools/camerabrug/brug.mjs';

const require = createRequire(import.meta.url);
const { maakNepCamera, annexB } = require('../../tools/camerabrug/nepcamera.cjs');
const { privéAdres } = require('../../tools/camerabrug/rtsp.cjs');
const FIXTURE = new URL('../fixtures/autoscore/testbeeld-160x90.h264', import.meta.url).pathname;

async function opzet(t, camOpties = {}) {
  const cam = await maakNepCamera({ hoofd: FIXTURE, fps: 20, ...camOpties }).start(0);
  const brug = maakBrug({ camera: '10.11.12.13', code: 'abcd-efgh', naar: () => ({ host: '127.0.0.1', port: cam.port }) });
  const poort = await brug.listen(0, '127.0.0.1');
  t.after(async () => { await brug.stop(); await cam.stop(); });
  return { cam, brug, url: `http://127.0.0.1:${poort}` };
}

test('alleen adressen in het thuisnetwerk', () => {
  assert.equal(privéAdres('192.168.250.31'), true);
  assert.equal(privéAdres('10.0.0.2'), true);
  assert.equal(privéAdres('172.20.1.1'), true);
  assert.equal(privéAdres('8.8.8.8'), false);
  assert.equal(privéAdres('localhost'), false);
  assert.throws(() => maakBrug({ camera: '8.8.8.8', code: 'x' }));
});

test('status vraagt de toegangscode en meldt de camera', async t => {
  const { url } = await opzet(t);
  const fout = await fetch(`${url}/brug/status?code=fout`);
  assert.equal(fout.status, 401);
  const ok = await (await fetch(`${url}/brug/status?code=abcd-efgh`)).json();
  assert.equal(ok.ok, true);
  assert.equal(ok.camera.bereikbaar, true);
  const kop = await (await fetch(`${url}/brug/status`, { headers: { 'X-Okkie-Code': 'abcd-efgh' } })).json();
  assert.equal(kop.ok, true);
});

test('CORS alleen voor OKKIE-herkomsten, met toestemming voor het thuisnetwerk', async t => {
  const { url } = await opzet(t);
  const pre = await fetch(`${url}/brug/stroom`, { method: 'OPTIONS', headers: { Origin: 'https://app.okkiedarts.nl', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Private-Network': 'true' } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), 'https://app.okkiedarts.nl');
  assert.equal(pre.headers.get('access-control-allow-private-network'), 'true');
  const vreemd = await fetch(`${url}/brug/status?code=abcd-efgh`, { headers: { Origin: 'https://example.com' } });
  assert.equal(vreemd.headers.get('access-control-allow-origin'), null);
});

test('serveert alleen de app-bestanden, niet de rest van de repository', async t => {
  const { url } = await opzet(t);
  assert.equal((await fetch(`${url}/autoscore.html`)).status, 200);
  assert.equal((await fetch(`${url}/js/autoscore/detector.js`)).status, 200);
  for (const p of ['/tools/camerabrug/brug.mjs', '/package.json', '/.git/config', '/../etc/passwd', '/HANDOFF.md']) assert.equal((await fetch(url + p)).status, 404, p);
});

test('stroom: beelden ongewijzigd door, beginnend bij een sleutelbeeld', async t => {
  const { cam, url } = await opzet(t);
  const res = await fetch(`${url}/brug/stroom?s=main&code=abcd-efgh`);
  assert.equal(res.status, 200);
  const reader = res.body.getReader();
  let buf = Buffer.alloc(0);
  const units = [];
  while (units.length < 6) {
    const { value, done } = await reader.read();
    if (done) break;
    buf = Buffer.concat([buf, Buffer.from(value)]);
    while (buf.length >= 12 && buf.length >= 12 + buf.readUInt32BE(0)) {
      const len = buf.readUInt32BE(0);
      units.push({ key: buf.readUInt32BE(8) === 1, data: buf.subarray(12, 12 + len) });
      buf = buf.subarray(12 + len);
    }
  }
  await reader.cancel();
  assert.ok(units.length >= 6);
  assert.equal(units[0].key, true);
  const verwacht = cam.verwacht('hoofd', 6);
  for (let i = 0; i < 6; i++) assert.ok(units[i].data.equals(verwacht[i]), `beeld ${i}`);
  // Twee slices per beeld: samen in één eenheid.
  assert.ok(cam.bronnen.hoofd[1].nals.length >= 2);
});

test('camera valt weg: stroom stopt netjes en status meldt het', async t => {
  const { cam, url } = await opzet(t);
  const res = await fetch(`${url}/brug/stroom?code=abcd-efgh`);
  const reader = res.body.getReader();
  await reader.read();
  await cam.stop();
  let done = false;
  for (let i = 0; i < 50 && !done; i++) done = (await reader.read()).done;
  assert.equal(done, true);
  const st = await (await fetch(`${url}/brug/status?code=abcd-efgh`)).json();
  assert.equal(st.camera.bereikbaar, false);
});

test('beeldeenheden in Annex B met startcodes', () => {
  const b = annexB({ nals: [Buffer.from([0x67, 1]), Buffer.from([0x65, 2])] });
  assert.deepEqual([...b], [0, 0, 0, 1, 0x67, 1, 0, 0, 0, 1, 0x65, 2]);
});
