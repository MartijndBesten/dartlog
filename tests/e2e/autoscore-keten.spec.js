import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// AutoScore, de hele keten in de echte app: nep-webcam (SYNTHETISCHE video met bekende worpen) → camera in de app →
// automatische kalibratie → herkenning in de worker → addDart → scoretraining, stand en opslag.
// Zegt niets over echte camerabeelden (zie docs/autoscore/TESTRESULTATEN.md). Alleen in Chromium op desktop: daar
// kan een videobestand als camera dienen.
const BASE = join(tmpdir(), 'okkie-autoscore-e2e');
const VIDEO = BASE + '.y4m';

test.describe.configure({ mode: 'serial' });
test.use({
  permissions: ['camera'],
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${VIDEO}`] },
});

test.beforeAll(({}, info) => {
  if (info.project.name !== 'desktop') return;
  if (!existsSync(VIDEO) || !existsSync(BASE + '.json')) {
    execFileSync(process.execPath, ['tools/autoscore/maak-testvideo.mjs', '--uit', BASE, '--beurten', '2', '--breed', '640', '--hoog', '360', '--fps', '10', '--formaten', 'y4m', '--leeg', '5'], { stdio: 'inherit' });
  }
});

const TAP_GAP = 60;
const key = async (page, n) => { await page.locator(`.nums [data-act=key][data-arg="${n}"], .specials [data-act=key][data-arg="${n}"]`).first().click(); await page.waitForTimeout(TAP_GAP); };
async function dart(page, code) {
  if (code === 'M') return key(page, 0);
  if (code === 'SB') return key(page, 25);
  if (code === 'DB') return key(page, 50);
  if (code[0] === 'D') await page.click('[data-act=mod][data-arg="2"]');
  if (code[0] === 'T') await page.click('[data-act=mod][data-arg="3"]');
  await key(page, code.slice(1));
}
const entered = page => page.evaluate(() => { const d = JSON.parse(localStorage.getItem('oche.data')); const t = d.active.training; return t ? [...t.turns.flatMap(x => x.darts), ...t.pending] : null; });

test('camera → herkenning → scoretraining: pijlen komen in de stand, twijfel wordt gevraagd', async ({ page, browserName }, info) => {
  test.skip(info.project.name !== 'desktop' || browserName !== 'chromium', 'nep-webcam alleen in Chromium op desktop');
  test.setTimeout(180_000);
  const truth = JSON.parse(readFileSync(BASE + '.json', 'utf8')).beurten.flat().map(d => d.code);
  page.on('pageerror', e => { throw e; });
  await page.addInitScript(() => {
    if (!localStorage.getItem('okkie.autoscore')) localStorage.setItem('okkie.autoscore', JSON.stringify({ v: 1, enabled: true, unlocked: true, source: 'toestel', board: 'bord-1', askBelow: 0.8 }));
  });
  await page.goto('/');
  await page.fill('#wname', 'Testspeler');
  await page.click('text=Let\'s play darts');
  // Het schuifje staat in de instellingen (alleen na het openen van de diagnosepagina, hier vooraf gezet).
  await page.click('.tabbar [data-go=more]');
  await expect(page.getByTestId('autoscore-toggle')).toBeChecked();
  await page.click('.tabbar [data-go=train]');
  await page.click('[data-testid=start-score]');
  await expect(page.getByTestId('autoscore-panel')).toBeVisible();

  const log = { gevraagd: [], automatisch: [] };
  const deadline = Date.now() + 150_000;
  let done = [];
  while (Date.now() < deadline) {
    done = (await entered(page)) || [];
    if (done.length >= truth.length) break;
    const sheet = page.getByTestId('autoscore-sheet');
    if (await sheet.isVisible()) {
      const want = truth[done.length];
      const pick = sheet.locator(`[data-pick="${want}"]`);
      if (!log.gevraagd.length) await page.screenshot({ path: `screenshots/e2e-${info.project.name}-autoscore-vraag.png` });
      log.gevraagd.push({ nr: done.length + 1, goed: want, opties: await sheet.locator('[data-pick]').evaluateAll(b => b.map(x => x.dataset.pick).filter(Boolean)) });
      if (await pick.count()) await pick.click();
      else { await sheet.locator('[data-pick=""]').click(); await dart(page, want); }
      await page.waitForTimeout(150);
      continue;
    }
    await page.waitForTimeout(200);
  }
  await page.screenshot({ path: `screenshots/e2e-${info.project.name}-autoscore.png` });
  info.annotations.push({ type: 'autoscore', description: JSON.stringify({ status: await page.getByTestId('autoscore-status').textContent(), ...log }) });
  done = (await entered(page)) || [];
  expect(done.slice(0, truth.length), 'alle pijlen in de goede volgorde; een stille fout laat deze vergelijking mislukken').toEqual(truth);
  // De stand van OKKIE zelf (niet die van de herkenning) telt.
  const pts = c => (c === 'M' ? 0 : c === 'SB' ? 25 : c === 'DB' ? 50 : { S: 1, D: 2, T: 3 }[c[0]] * Number(c.slice(1)));
  await expect(page.getByTestId('live-total')).toHaveText(String(truth.reduce((s, c) => s + pts(c), 0)));
  // Vragen mag, maar niet bij alles: minstens de helft automatisch.
  expect(log.gevraagd.length).toBeLessThanOrEqual(truth.length / 2);
});

