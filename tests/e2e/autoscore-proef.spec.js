import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { leesZip } from '../../js/autoscore/proef-data.js';

// Praktijkproef van begin tot eind met een nep-webcam (SYNTHETISCHE video met bekende worpen): camera instellen →
// proef starten → per beurt bevestigen/verbeteren → uitkomst → ZIP-export. Test het meetinstrument, niet de
// herkenning op echte beelden.
const BASE = join(tmpdir(), 'okkie-autoscore-proef-e2e');
const VIDEO = BASE + '.y4m';

test.describe.configure({ mode: 'serial' });
test.use({
  permissions: ['camera'],
  acceptDownloads: true,
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${VIDEO}`] },
});

test.beforeAll(({}, info) => {
  if (info.project.name !== 'desktop') return;
  if (!existsSync(VIDEO) || !existsSync(BASE + '.json')) {
    execFileSync(process.execPath, ['tools/autoscore/maak-testvideo.mjs', '--uit', BASE, '--beurten', '2', '--breed', '640', '--hoog', '360', '--fps', '10', '--formaten', 'y4m', '--leeg', '5', '--seed', '23'], { stdio: 'inherit' });
  }
});

test('praktijkproef: registreert herkenning, werkelijke score, correcties en exporteert een ZIP', async ({ page, browserName }, info) => {
  test.skip(info.project.name !== 'desktop' || browserName !== 'chromium', 'nep-webcam alleen in Chromium op desktop');
  test.setTimeout(240_000);
  const truth = JSON.parse(readFileSync(BASE + '.json', 'utf8')).beurten.map(t => t.map(d => d.code));
  page.on('pageerror', e => { throw e; });

  // 1. Camera instellen: kalibreren en opslaan (zoals de speler dat doet).
  await page.goto('/autoscore.html');
  await page.click('#as-start');
  await expect(page.locator('#as-auto')).toBeEnabled({ timeout: 20_000 });
  await page.waitForTimeout(800);
  await page.click('#as-auto');
  await expect(page.locator('#as-cal-msg')).toContainText('Bord gevonden', { timeout: 30_000 });
  await page.click('#as-save');
  await page.click('#as-stop');

  // 2. Proef starten (kort: 30 pijlen, we spelen twee beurten en stoppen dan).
  await page.goto('/autoscore-proef.html');
  await expect(page.locator('#pf-checks')).toContainText('Kalibratie opgeslagen');
  await page.selectOption('#pf-doel', '30');
  await page.click('#pf-go');
  await expect(page.locator('#pf-run')).toBeVisible();

  // 3. Per beurt: wachten op de bevestiging (uittrekken gezien), dan verbeteren tot het klopt met de waarheid.
  const corrections = [];
  for (let t = 0; t < truth.length; t++) {
    await expect(page.locator('#pf-review')).toBeVisible({ timeout: 90_000 });
    if (t === 0) await page.screenshot({ path: `screenshots/e2e-${info.project.name}-proef-beurt.png` });
    const want = truth[t];
    const seen = await page.evaluate(() => window.__proef.beurt.pijlen.map(p => p.herkend?.code ?? null));
    for (let i = 0; i < 3; i++) {
      const have = await page.evaluate(i => window.__proef.beurt.pijlen[i]?.werkelijk, i);
      if (have === want[i]) continue;
      corrections.push({ beurt: t + 1, pijl: i + 1, camera: seen[i] ?? null, goed: want[i] });
      if (have === undefined) await page.click('#pf-add'); else await page.click(`[data-fix="${i}"]`);
      const code = want[i];
      if (/^[DT]/.test(code)) await page.click(`[data-mult="${code[0]}"]`);
      await page.click(`#pf-nums [data-code="${code}"]`);
    }
    // Pijlen die de camera zag maar die er niet waren (meer dan 3): 'Geen pijl'.
    const extra = await page.evaluate(() => window.__proef.beurt.pijlen.length);
    for (let i = 3; i < extra; i++) { corrections.push({ beurt: t + 1, pijl: i + 1, spook: true }); await page.click(`[data-ghost="${i}"]`); }
    await page.click('#pf-ok');
    await expect(page.locator('#pf-run')).toBeVisible();
  }

  // 4. Gegevens: werkelijke scores = waarheid, met herkenning, betrouwbaarheid en tijden per pijl.
  const proef = await page.evaluate(() => window.__proef.proef);
  const done = proef.beurten.filter(b => b.bevestigd);
  expect(done.map(b => b.pijlen.filter(p => p.werkelijk != null).map(p => p.werkelijk))).toEqual(truth);
  expect(done.every(b => b.verwijderd === 'auto')).toBe(true);
  const herkend = done.flatMap(b => b.pijlen).filter(p => p.herkend);
  expect(herkend.length).toBeGreaterThanOrEqual(4);
  for (const p of herkend) {
    expect(p.herkend.confidence).toBeGreaterThan(0);
    expect(typeof p.tijd.analyse).toBe('number');
    expect(p.tijd.naBeweging).toBeGreaterThanOrEqual(0);
  }

  // 5. Stoppen → uitkomst tegen de doelen.
  await page.click('#pf-stop');
  await expect(page.locator('#pf-done')).toBeVisible();
  await expect(page.locator('#pf-goals tr')).toHaveCount(6);
  await page.screenshot({ path: `screenshots/e2e-${info.project.name}-proef-uitkomst.png`, fullPage: true });

  // 6. Export: ZIP met JSON, CSV en beelden; geen adres of code.
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#pf-zip')]);
  await dl.saveAs(BASE + '-export.zip');   // voor tools/autoscore/proef-analyse.mjs (handmatige controle)
  const files = leesZip(new Uint8Array(readFileSync(BASE + '-export.zip')));
  const names = [...files.keys()];
  expect(names).toContain('proef.json');
  expect(names).toContain('proef.csv');
  expect(names.filter(n => n.startsWith('beelden/') && n.endsWith('.jpg')).length).toBeGreaterThanOrEqual(herkend.length);
  const json = JSON.parse(new TextDecoder().decode(files.get('proef.json')));
  expect(json.samenvatting.pijlen).toBe(6);
  expect(JSON.stringify(json)).not.toMatch(/token|"url"/);
  const csv = new TextDecoder().decode(files.get('proef.csv'));
  expect(csv.trim().split('\n')).toHaveLength(7);
  const jpg = files.get(names.find(n => n.endsWith('-p1.jpg')));
  expect([jpg[0], jpg[1]]).toEqual([0xff, 0xd8]);
  info.annotations.push({ type: 'proef', description: JSON.stringify({ correcties: corrections, samenvatting: { herkend: json.samenvatting.herkend, handmatig: json.samenvatting.handmatigFrac, stilFout: json.samenvatting.stilFoutFrac, tijd: json.samenvatting.tijd } }) });

  // 7. Herladen: de afgeronde proef blijft bewaard (IndexedDB).
  await page.reload();
  await expect(page.locator('#pf-show')).toBeVisible();
  await expect(page.locator('#pf-resume')).toBeHidden();
});
