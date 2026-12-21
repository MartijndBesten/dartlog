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

// Netwerkuitval van begin tot eind: nep-camera → brug → browserclient (WebCodecs nagebootst). De camera valt weg en
// komt terug op hetzelfde adres; de client meldt 'weg', verbindt zelf opnieuw en levert weer beelden.
test('netwerkuitval: client verbindt vanzelf opnieuw en gaat verder met beelden', async t => {
  const { openBridgeCamera } = await import('../../js/autoscore/bridge-client.js');
  const cam = maakNepCamera({ hoofd: FIXTURE, fps: 20 });
  await cam.start(0);
  const camPort = cam.port;
  const brug = maakBrug({ camera: '10.11.12.13', code: 'abcd-efgh', naar: () => ({ host: '127.0.0.1', port: camPort }), web: false });
  const poort = await brug.listen(0, '127.0.0.1');
  // Nagebootste decoder: elk aangeboden beeld levert een 'VideoFrame' op.
  const saved = { VideoDecoder: globalThis.VideoDecoder, EncodedVideoChunk: globalThis.EncodedVideoChunk, isSecureContext: globalThis.isSecureContext };
  globalThis.isSecureContext = true;
  globalThis.EncodedVideoChunk = class { constructor(o) { Object.assign(this, o); } };
  globalThis.VideoDecoder = class {
    static async isConfigSupported() { return { supported: true }; }
    constructor({ output }) { this.output = output; this.state = 'unconfigured'; this.decodeQueueSize = 0; }
    configure() { this.state = 'configured'; }
    decode(chunk) { this.output({ displayWidth: 160, displayHeight: 90, close() {}, chunk }); }
    close() { this.state = 'closed'; }
  };
  const links = [];
  let src;
  t.after(async () => { src?.stop(); await brug.stop(); await cam.stop().catch(() => {}); Object.assign(globalThis, saved); });
  src = await openBridgeCamera({ url: `http://127.0.0.1:${poort}`, token: 'abcd-efgh' }, { onStatus: s => s.link && links.push(s.link), retryMs: 100, stallMs: 1500, firstFrameMs: 5000 });
  const wait = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await new Promise(r => setTimeout(r, 50)); } return false; };
  assert.ok(await wait(() => src.frameId() > 5), 'eerste beelden');
  assert.equal(src.width, 160);
  await cam.stop();
  assert.ok(await wait(() => links.includes('weg')), 'client merkt dat de camera weg is');
  const before = src.frameId();
  await new Promise(r => setTimeout(r, 600));
  await cam.start(camPort);
  assert.ok(await wait(() => src.frameId() > before + 5, 15000), 'beelden komen vanzelf terug');
  assert.equal(links.at(-1), 'ok');
});

test('wifi hapert zonder dat de verbinding sluit: client breekt zelf af en verbindt opnieuw', async t => {
  const { openBridgeCamera } = await import('../../js/autoscore/bridge-client.js');
  const saved = { VideoDecoder: globalThis.VideoDecoder, EncodedVideoChunk: globalThis.EncodedVideoChunk, isSecureContext: globalThis.isSecureContext };
  globalThis.isSecureContext = true;
  globalThis.EncodedVideoChunk = class { constructor(o) { Object.assign(this, o); } };
  globalThis.VideoDecoder = class { static async isConfigSupported() { return { supported: true }; } constructor({ output }) { this.output = output; this.state = 'unconfigured'; this.decodeQueueSize = 0; } configure() { this.state = 'configured'; } decode() { this.output({ displayWidth: 64, displayHeight: 36, close() {} }); } close() {} };
  t.after(() => Object.assign(globalThis, saved));
  // Eén sleutelbeeld met SPS (type 7) + IDR (type 5), daarna niets meer (stroom blijft open).
  const unit = new Uint8Array([0, 0, 0, 1, 0x67, 0x4d, 0x40, 0x1e, 0, 0, 0, 1, 0x65, 0x88]);
  const kop = new Uint8Array(12); new DataView(kop.buffer).setUint32(0, unit.length); new DataView(kop.buffer).setUint32(8, 1);
  let streams = 0;
  const fetchImpl = async (url, { signal } = {}) => {
    if (url.includes('/brug/status')) return { json: async () => ({ ok: true, camera: { bereikbaar: true } }) };
    streams++;
    const body = new ReadableStream({ start(c) { c.enqueue(kop); c.enqueue(unit); signal?.addEventListener('abort', () => c.error(new Error('afgebroken'))); } });
    return { ok: true, body };
  };
  const links = [];
  const src = await openBridgeCamera({ url: 'http://127.0.0.1:1', token: 'x' }, { onStatus: s => s.link && links.push(s.link), fetchImpl, stallMs: 1200, retryMs: 50, firstFrameMs: 3000 });
  t.after(() => src.stop());
  await new Promise(r => setTimeout(r, 3500));
  assert.ok(streams >= 2, `opnieuw verbonden (${streams} stromen)`);
  assert.ok(links.includes('weg') && links.at(-1) === 'ok');
});

test('geen eerste beeld: client stopt helemaal (geen verbindingslus op de achtergrond)', async t => {
  const { openBridgeCamera } = await import('../../js/autoscore/bridge-client.js');
  const saved = { VideoDecoder: globalThis.VideoDecoder, isSecureContext: globalThis.isSecureContext };
  globalThis.isSecureContext = true;
  globalThis.VideoDecoder = class { static async isConfigSupported() { return { supported: true }; } constructor() { this.state = 'unconfigured'; } configure() {} decode() {} close() {} };
  t.after(() => Object.assign(globalThis, saved));
  let streams = 0;
  const fetchImpl = async url => url.includes('/brug/status') ? { json: async () => ({ ok: true, camera: { bereikbaar: false, reden: 'slaapt' } }) } : (streams++, { ok: false, status: 502 });
  await assert.rejects(openBridgeCamera({ url: 'http://127.0.0.1:1', token: 'x' }, { fetchImpl, firstFrameMs: 400, retryMs: 50 }), /Geen beeld/);
  const n = streams;
  await new Promise(r => setTimeout(r, 600));
  assert.equal(streams, n, 'na het opgeven geen nieuwe pogingen meer');
});

test('iPhone-app: na de achtergrond een nieuw adres (refresh) en de client gaat daar verder', async t => {
  const { openBridgeCamera } = await import('../../js/autoscore/bridge-client.js');
  const saved = { VideoDecoder: globalThis.VideoDecoder, EncodedVideoChunk: globalThis.EncodedVideoChunk, isSecureContext: globalThis.isSecureContext };
  globalThis.isSecureContext = true;
  globalThis.EncodedVideoChunk = class { constructor(o) { Object.assign(this, o); } };
  globalThis.VideoDecoder = class { static async isConfigSupported() { return { supported: true }; } constructor({ output }) { this.output = output; this.state = 'unconfigured'; this.decodeQueueSize = 0; } configure() { this.state = 'configured'; } decode() { this.output({ displayWidth: 64, displayHeight: 36, close() {} }); } close() {} };
  t.after(() => Object.assign(globalThis, saved));
  const unit = new Uint8Array([0, 0, 0, 1, 0x67, 0x4d, 0x40, 0x1e, 0, 0, 0, 1, 0x65, 0x88]);
  const kop = new Uint8Array(12); new DataView(kop.buffer).setUint32(0, unit.length); new DataView(kop.buffer).setUint32(8, 1);
  const asked = [];
  // Oud adres (poort 1) geeft één beeld en sluit dan; daarna alleen nog het nieuwe adres (poort 2) met nieuwe code.
  const fetchImpl = async (url, { signal } = {}) => {
    asked.push(url);
    if (url.includes('/brug/status')) return { json: async () => ({ ok: true, camera: { bereikbaar: true } }) };
    if (url.startsWith('http://127.0.0.1:1/')) {
      if (asked.filter(u => u.startsWith('http://127.0.0.1:1/brug/stroom')).length > 1) throw new TypeError('Load failed');
      return { ok: true, body: new ReadableStream({ start(c) { c.enqueue(kop); c.enqueue(unit); c.close(); } }) };
    }
    return { ok: true, body: new ReadableStream({ start(c) { const iv = setInterval(() => { try { c.enqueue(kop); c.enqueue(unit); } catch { clearInterval(iv); } }, 30); signal?.addEventListener('abort', () => { clearInterval(iv); c.error(new Error('afgebroken')); }); } }) };
  };
  let refreshes = 0;
  const src = await openBridgeCamera({ url: 'http://127.0.0.1:1', token: 'oud' }, { fetchImpl, retryMs: 50, firstFrameMs: 3000, refresh: async () => { refreshes++; return { url: 'http://127.0.0.1:2/', token: 'nieuw' }; } });
  t.after(() => src.stop());
  await new Promise(r => setTimeout(r, 800));
  assert.ok(refreshes >= 1, 'refresh gevraagd');
  assert.ok(asked.some(u => u === 'http://127.0.0.1:2/brug/stroom?s=main&code=nieuw'), 'nieuw adres en nieuwe code gebruikt');
  assert.ok(src.frameId() > 3, 'beelden via het nieuwe adres');
});

test('camera met SPS/PPS alleen in de SDP: brug zet ze vóór elk sleutelbeeld (zelfde regel als de iPhone-app)', async t => {
  const { spropSets } = require('../../tools/camerabrug/rtsp.cjs');
  assert.deepEqual(spropSets('a=fmtp:96 packetization-mode=1;sprop-parameter-sets=Z00AHg==,aO48gA==\r\n').map(b => [...b]), [[0x67, 0x4d, 0x00, 0x1e], [0x68, 0xee, 0x3c, 0x80]]);
  assert.deepEqual(spropSets('a=fmtp:96 packetization-mode=1'), []);
  const { url, cam } = await opzet(t, { sdpParameters: true });
  assert.ok(cam.sprop.length > 8, 'nep-camera stuurt sprop-parameter-sets');
  assert.ok(!cam.bronnen.hoofd.some(b => b.nals.some(n => (n[0] & 0x1f) === 7)), 'geen SPS meer in de stroom');
  const res = await fetch(`${url}/brug/stroom?s=main&code=abcd-efgh`);
  const reader = res.body.getReader();
  let buf = Buffer.alloc(0);
  const units = [];
  while (units.length < 3) {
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
  assert.equal(units[0].key, true);
  const { splitNals } = await import('../../js/autoscore/bridge-client.js');
  const types = splitNals(new Uint8Array(units[0].data)).map(n => n[0] & 0x1f);
  assert.deepEqual(types.slice(0, 2), [7, 8], 'SPS en PPS vooraan in het sleutelbeeld');
  assert.ok(types.includes(5));
});
