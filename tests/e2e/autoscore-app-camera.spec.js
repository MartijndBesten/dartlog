import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { maakBrug } from '../../tools/camerabrug/brug.mjs';

// AutoScore met de IP-camera RECHTSTREEKS in de iPhone-app, gesimuleerd in Chromium:
//   nep-camera (RTSP, GERENDERDE testvideo met bekende worpen) → camerabrug (zelfde protocol als de server in
//   ios/App/App/OkkieCamera.swift) → app-camera.js → bridge-client.js (WebCodecs) → session.js → herkenning.
// De native plugin wordt nagebootst (window.Capacitor.Plugins.OkkieCamera); de echte plugin draait in de
// iOS-simulator met tools/ios/camera-selftest.sh. Zegt niets over echte camerabeelden.
const require = createRequire(import.meta.url);
const { maakNepCamera } = require('../../tools/camerabrug/nepcamera.cjs');
const VIDEO = new URL('../fixtures/autoscore/zelftest.h264', import.meta.url).pathname;
const TRUTH = JSON.parse(readFileSync(new URL('../fixtures/autoscore/zelftest.json', import.meta.url), 'utf8')).beurten.flat().map(d => d.code);
const CODE = 'test-code-1234';

test.describe.configure({ mode: 'serial' });
let cam, brug, brugUrl;

test.beforeAll(async () => {
  cam = await maakNepCamera({ hoofd: VIDEO, fps: 10 }).start(0);
  brug = maakBrug({ camera: '10.11.12.13', code: CODE, web: false, naar: () => ({ host: '127.0.0.1', port: cam.port }) });
  brugUrl = `http://127.0.0.1:${await brug.listen(0, '127.0.0.1')}`;
});
test.afterAll(async () => { await brug?.stop(); await cam?.stop(); });

// Nagebootste plugin: dezelfde methoden en adresregels als OkkieCamera.swift.
async function fakeApp(page) {
  await page.addInitScript(({ url, code }) => {
    const priv = h => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)\d+\.\d+$/.test(h) || /^10\.\d+\.\d+\.\d+$/.test(h);
    window.__plugin = { starts: 0, stops: 0 };
    window.Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'ios',
      Plugins: {
        OkkieCamera: {
          async info() { return { available: true }; },
          async start({ host }) {
            if (!priv(host)) throw new Error('Vul het adres van de camera in je thuisnetwerk in (bijvoorbeeld 192.168.1.40).');
            window.__plugin.starts++;
            return { url, code };
          },
          async stop() { window.__plugin.stops++; },
          async probe({ host }) { return priv(host) ? { ok: true, ms: 3 } : Promise.reject(new Error('Geen adres in het thuisnetwerk.')); },
          async scan() { return { subnet: '192.168.1.0/24', cameras: [{ host: '192.168.1.40', ms: 4 }] }; },
        },
        // Bewaren via het deelmenu (js/native.js saveFile): het bestand komt in __files, het delen in __shared.
        Filesystem: {
          async writeFile({ path, data }) { (window.__files ||= {})[path] = data; return { uri: 'file:///CACHE/' + path }; },
          async getUri({ path }) { return { uri: 'file:///CACHE/' + path }; },
        },
        Share: { async share(o) { (window.__shared ||= []).push(o); } },
      },
    };
  }, { url: brugUrl, code: CODE });
}

test('instelpagina: IP-camera rechtstreeks kiezen, zoeken, starten', async ({ page }, info) => {
  test.skip(info.project.name === 'android', 'alleen de iPhone-app (en desktop als controle)');
  page.on('pageerror', e => { throw e; });
  await fakeApp(page);
  await page.goto('/autoscore.html');
  const sel = page.locator('#as-source');
  await expect(sel.locator('option[value=app]')).toHaveText('IP-camera (rechtstreeks)');
  await sel.selectOption('app');
  await expect(page.getByTestId('autoscore-ipcam-host')).toBeVisible();
  await expect(page.locator('#as-bridge')).toBeHidden();
  // Ongeldig adres: duidelijke melding, geen verbinding.
  await page.getByTestId('autoscore-ipcam-host').fill('8.8.8.8');
  await page.click('#as-start');
  await expect(page.locator('#as-src-msg')).toContainText('thuisnetwerk');
  expect(await page.evaluate(() => window.__plugin.starts)).toBe(0);
  // Zoeken vult het adres in.
  await page.getByTestId('autoscore-ipcam-scan').click();
  await expect(page.locator('#as-src-msg')).toContainText('Camera gevonden op 192.168.1.40');
  await expect(page.getByTestId('autoscore-ipcam-host')).toHaveValue('192.168.1.40');
  await page.click('#as-start');
  await expect(page.locator('#as-src-msg')).toContainText('IP-camera 192.168.1.40 (hoofdbeeld): 640×360', { timeout: 20_000 });
  const s = await page.evaluate(() => JSON.parse(localStorage.getItem('okkie.autoscore')));
  expect(s.source).toBe('app');
  expect(s.camera).toMatchObject({ host: '192.168.1.40', stream: 'main' });
  if (info.project.name === 'iphone') {
    // Logboek bewaren: in de app via het deelmenu (een downloadlink werkt daar niet), zonder camera-adres of code.
    await page.click('#as-export');
    await expect.poll(() => page.evaluate(() => (window.__shared || []).length)).toBe(1);
    const log = await page.evaluate(() => { const [k] = Object.keys(window.__files); return { k, t: decodeURIComponent(escape(atob(window.__files[k]))) }; });
    expect(log.k).toMatch(/^delen\/autoscore-logboek-\d+\.json$/);
    expect(log.t).toContain('IP-camera x.x.x.x');
    expect(log.t).not.toContain('192.168.1.40');
    expect(log.t).not.toContain(CODE);
  }
  await page.click('#as-stop');
  await expect.poll(() => page.evaluate(() => window.__plugin.stops)).toBeGreaterThan(0);
  await page.screenshot({ path: info.outputPath('instellen.png') });
});

test('zelftest: kalibratie, herkenning, camera valt weg en komt terug', async ({ page }, info) => {
  test.skip(info.project.name !== 'iphone', 'één keer, in telefoonformaat');
  test.setTimeout(120_000);
  page.on('pageerror', e => { throw e; });
  const lines = [];
  page.on('console', m => { const t = m.text(); if (t.startsWith('OKKIE-CAMERA-SELFTEST')) lines.push(t); });
  await fakeApp(page);
  await page.goto('/autoscore.html');
  const before = await page.evaluate(() => localStorage.getItem('okkie.autoscore'));
  const run = page.evaluate(() => import('./js/autoscore/selftest.js').then(m => m.run({ host: '192.168.1.40', port: 8554, seconds: 55 })));
  // Na het eerste rondje van de video de camera 6 s weghalen (stroomstoring, wifi weg) en weer aanzetten.
  await expect.poll(() => lines.filter(l => /"soort":"dart"/.test(l)).length, { timeout: 40_000 }).toBeGreaterThanOrEqual(3);
  const port = cam.port;
  await cam.stop();
  await page.waitForTimeout(6000);
  await cam.start(port);
  const out = await run;
  console.log(JSON.stringify({ ...out, statussen: out.statussen.slice(-8), ua: undefined }));
  expect(out.fouten).toEqual([]);
  expect(out.ok).toBe(true);
  expect(out.weigertOpenbaar).toBe(true);
  expect(out.kalibratie).toBe('automatisch');
  expect(out.fps).toBeGreaterThan(5);
  // Herstel: eerst weg, daarna weer verbonden, en daarna nog beelden.
  const weg = out.links.findIndex(l => l.link === 'weg');
  expect(weg).toBeGreaterThanOrEqual(0);
  expect(out.links.slice(weg).some(l => l.link === 'ok')).toBe(true);
  // Keten: herkende pijlen komen uit de grondwaarheid van de video (gesimuleerd; geen maat voor de echte camera).
  const first = out.darts.slice(0, 6).map(d => d.code);
  const hits = first.filter(c => TRUTH.includes(c)).length;
  expect(first.length).toBeGreaterThanOrEqual(3);
  expect(hits / first.length).toBeGreaterThanOrEqual(0.8);
  // Instellingen en kalibratie van de gebruiker zijn na de zelftest ongewijzigd.
  expect(await page.evaluate(() => localStorage.getItem('okkie.autoscore'))).toBe(before);
});
