// TestFlight-ondertekening (tools/ios/asc-signing.mjs) zonder Apple: nep-API. Vooral: nooit andermans certificaat
// intrekken, secrets nooit tonen, en bij een fout halverwege het eigen certificaat toch opruimen.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../tools/ios/asc-signing.mjs', import.meta.url));
const scriptUrl = new URL('../../tools/ios/asc-signing.mjs', import.meta.url).href; // import() op Windows vereist een file://-URL
const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const P8 = privateKey.export({ type: 'pkcs8', format: 'pem' });
const ENV = { ASC_KEY_ID: 'ABCDE12345', ASC_ISSUER_ID: '12345678-90ab-cdef-1234-567890abcdef', ASC_KEY_P8: P8, RUN_ID: '42' };
let mod, calls, api;
const realFetch = globalThis.fetch;
before(async () => {
  Object.assign(process.env, ENV);
  mod = await import(scriptUrl);
  globalThis.fetch = async (url, opt = {}) => {
    const path = url.replace('https://api.appstoreconnect.apple.com/v1', ''), method = opt.method || 'GET';
    calls.push(method + ' ' + path);
    assert.match(opt.headers.Authorization, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    const r = api(method, path, opt.body ? JSON.parse(opt.body) : null);
    return new Response(r.body == null ? null : JSON.stringify(r.body), { status: r.status || 200 });
  };
});
after(() => { globalThis.fetch = realFetch; });

test('secrets: ontbrekend of verkeerd wordt bij naam genoemd, de waarde nooit', () => {
  assert.deepEqual(mod.checkSecrets(ENV), []);
  assert.deepEqual(mod.checkSecrets({ ...ENV, ASC_KEY_P8: P8.replace(/\n/g, '\\n') }), [], 'ook als de sleutel met \\n-tekens is geplakt');
  const bad = mod.checkSecrets({ ASC_KEY_ID: 'geheim-waarde', ASC_ISSUER_ID: '', ASC_KEY_P8: 'ook-geheim' }).join(' ');
  assert.match(bad, /ASC_KEY_ID heeft niet de vorm/);
  assert.match(bad, /ASC_ISSUER_ID ontbreekt/);
  assert.match(bad, /ASC_KEY_P8 is geen geldige/);
  assert.doesNotMatch(bad, /geheim-waarde|ook-geheim/);
  const rsa = generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  assert.match(mod.checkSecrets({ ...ENV, ASC_KEY_P8: rsa }).join(), /geen App Store Connect-sleutel/);
});

test('check-opdracht faalt zonder secrets en toont geen waarden', () => {
  let out = '';
  try { execFileSync(process.execPath, [script, 'check'], { env: { PATH: process.env.PATH, ASC_KEY_ID: 'xx-geheim' }, stdio: 'pipe' }); assert.fail('had moeten falen'); }
  catch (e) { out = String(e.stderr); }
  assert.match(out, /ASC_ISSUER_ID ontbreekt/);
  assert.doesNotMatch(out, /xx-geheim/);
});

test('na de upload wordt niets ingetrokken of verwijderd (anders ITMS-90035 bij het indienen, zoals build 33)', async () => {
  calls = [];
  const dir = mkdtempSync(join(tmpdir(), 'asc-'));
  writeFileSync(join(dir, 'ids.json'), JSON.stringify({ certificate: 'CERT-X', serial: 'S-X', profile: 'PROF-X', profileName: 'OKKIE App Store CI 1' }));
  api = () => { throw new Error('geen API-aanroep verwacht'); };
  await importRun('cleanup', dir);
  assert.deepEqual(calls, [], 'cleanup roept de API niet aan');
});

const ciProfiles = { data: [
  { id: 'P-OUD', attributes: { name: 'OKKIE App Store CI 100', createdDate: '2026-11-01T10:00:00Z' } },
  { id: 'P-NIEUW', attributes: { name: 'OKKIE App Store CI 200', createdDate: '2026-11-07T10:00:00Z' } },
  { id: 'P-EIGEN', attributes: { name: 'Mijn eigen profiel', createdDate: '2026-11-07T11:00:00Z' } }] };
const retireApi = (versions, build = null) => (m, p) => {
  if (p.startsWith('/apps?')) return { body: { data: [{ id: 'APP1' }] } };
  if (p.startsWith('/apps/APP1/appStoreVersions')) return { body: { data: versions } };
  if (p.endsWith('/build')) return { body: { data: build } };
  if (p.startsWith('/profiles?')) return { body: ciProfiles };
  if (p === '/profiles/P-OUD/certificates') return { body: { data: [{ id: 'C-OUD' }] } };
  if (p === '/profiles/P-NIEUW/certificates') return { body: { data: [{ id: 'C-NIEUW' }] } };
  if (m === 'DELETE') return { status: 204 };
  throw new Error('onverwacht ' + m + ' ' + p);
};
const V = (state, n = '1.10.0') => ({ id: 'V-' + n, attributes: { versionString: n, appStoreState: state } });

test('retire weigert zolang een versie bij Apple ligt of klaarstaat met een build', async () => {
  for (const [versions, build, re] of [[[V('WAITING_FOR_REVIEW')], null, /WAITING_FOR_REVIEW/], [[V('INVALID_BINARY')], null, /INVALID_BINARY/],
    [[V('PREPARE_FOR_SUBMISSION')], { attributes: { version: '52' } }, /build 52 gekoppeld/]]) {
    calls = []; api = retireApi(versions, build);
    await assert.rejects(() => importRun('retire'), re);
    assert.ok(!calls.some(c => c.startsWith('DELETE')), 'niets ingetrokken');
  }
});

test('retire trekt alleen oudere CI-certificaten in, nooit het nieuwste en nooit eigen profielen', async () => {
  calls = []; api = retireApi([V('READY_FOR_SALE'), V('READY_FOR_SALE', '1.8.0')]);
  await importRun('retire');
  assert.deepEqual(calls.filter(c => c.startsWith('DELETE')), ['DELETE /certificates/C-OUD', 'DELETE /profiles/P-OUD']);
});

// De opdrachten draaien in hetzelfde proces (zelfde nep-fetch) via de geëxporteerde CLI-logica.
async function importRun(cmd, ...args) {
  return mod.cli([cmd, ...args]);
}

test('importeren voert niets uit (ook niet met "prepare" op de opdrachtregel van een ander script)', async () => {
  calls = [];
  const saved = process.argv;
  process.argv = [process.execPath, '/elders/asc-release.mjs', 'prepare', '1.10.0', '33'];
  try { await import(scriptUrl + '?import=' + Math.random()); } finally { process.argv = saved; }
  await new Promise(r => setTimeout(r, 50));
  assert.deepEqual(calls, [], 'geen enkele API-aanroep bij importeren');
});

test('prepare: bij de limiet van distributiecertificaten één keer oude CI-certificaten opruimen en opnieuw proberen', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'asc-'));
  writeFileSync(join(dir, 'csr.pem'), '-----BEGIN CERTIFICATE REQUEST-----\nQUJD\n-----END CERTIFICATE REQUEST-----\n');
  const base = retireApi([V('READY_FOR_SALE', '1.12.0')]);
  let posts = 0;
  const flow = limitTwice => (m, p, body) => {
    if (p.startsWith('/bundleIds?')) return { body: { data: [{ id: 'B1', attributes: { identifier: 'nl.denckh.okkie' } }] } };
    if (m === 'POST' && p === '/certificates') {
      posts++;
      if (posts === 1 || limitTwice) return { status: 409, body: { errors: [{ status: '409', code: 'ENTITY_ERROR', detail: 'You already have a current Distribution certificate or a pending certificate request.' }] } };
      return { body: { data: { id: 'C-NU', attributes: { serialNumber: 'S1', certificateContent: Buffer.from('cer').toString('base64') } } } };
    }
    if (p.startsWith('/certificates?')) return { body: { data: [{ id: 'C-OUD', attributes: { expirationDate: '2027-11-01T00:00:00Z' } }, { id: 'C-NIEUW', attributes: { expirationDate: '2027-11-07T00:00:00Z' } }] } };
    if (m === 'POST' && p === '/profiles') return { body: { data: { id: 'P-NU', attributes: { profileContent: Buffer.from('prof').toString('base64') } } } };
    return base(m, p, body);
  };
  calls = []; posts = 0; api = flow(false);
  await importRun('prepare', join(dir, 'csr.pem'), dir);
  assert.deepEqual(calls.filter(c => c.startsWith('DELETE')), ['DELETE /certificates/C-OUD', 'DELETE /profiles/P-OUD']);
  assert.equal(calls.filter(c => c === 'POST /certificates').length, 2);
  assert.equal(JSON.parse(readFileSync(join(dir, 'ids.json'), 'utf8')).certificate, 'C-NU');
  // Blijft de limiet staan, dan geen eindeloze lus: één herhaling, daarna de fout.
  calls = []; posts = 0; api = flow(true);
  await assert.rejects(() => importRun('prepare', join(dir, 'csr.pem'), dir), /409/);
  assert.equal(calls.filter(c => c === 'POST /certificates').length, 2);
});
