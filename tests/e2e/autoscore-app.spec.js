import { test, expect } from '@playwright/test';
// De app-kant zonder camera: session.js wordt vervangen door een nepsessie die de test zelf pijlen laat 'herkennen'.
// Zo zijn correctie, uittrekken en de spelvormen in elk project (ook telefoonformaat) te testen.
const FAKE_SESSION = `export async function startSession(settings, { onStatus, onDart, onRemoved }) {
  let paused = false;
  window.__as = { dart: (code, confidence = 0.95, alternatives = []) => onDart({ type: 'dart', code, confidence, alternatives, notes: [] }), removed: () => onRemoved(), started: (window.__as?.started || 0) + 1 };
  onStatus({ level: 'ok', text: 'Camera kijkt mee.' });
  return { stop() { window.__as.stopped = true; }, get paused() { return paused; }, pause() { paused = true; }, async resume() { paused = false; }, async resetEmpty() {} };
}`;
async function withFakeCamera(page, enabled = true) {
  const asked = [];
  await page.route('**/js/autoscore/session.js', route => { asked.push(route.request().url()); route.fulfill({ contentType: 'text/javascript', body: FAKE_SESSION }); });
  await page.addInitScript(on => { if (!localStorage.getItem('okkie.autoscore')) localStorage.setItem('okkie.autoscore', JSON.stringify({ v: 1, enabled: on, unlocked: true, source: 'toestel', askBelow: 0.8 })); }, enabled);
  return asked;
}
async function startScore(page) {
  await page.goto('/');
  await page.fill('#wname', 'Testspeler');
  await page.click('text=Let\'s play darts');
  await page.click('.action.train');
  await page.click('[data-testid=start-score]');
}
// De serviceworker zou session.js zelf leveren; dan ziet page.route het verzoek niet.
test.use({ serviceWorkers: 'block' });
const fire = (page, ...a) => page.evaluate(a => window.__as.dart(...a), a);

test.describe('AutoScore in de app (nepsessie)', () => {
  test('zekere pijlen gaan direct in de beurt, twijfel wordt gevraagd en Wijzig corrigeert in twee tikken', async ({ page }, info) => {
    page.on('pageerror', e => { throw e; });
    await withFakeCamera(page);
    await startScore(page);
    await expect(page.getByTestId('autoscore-status')).toHaveText('Camera kijkt mee.');
    await fire(page, 'T20', 0.97, ['S20']);
    await expect(page.getByTestId('turn-total')).toHaveText('60');
    // Twijfel: venster met de beste gok voorop; één tik.
    await fire(page, 'S5', 0.55, ['S20', 'S1']);
    const sheet = page.getByTestId('autoscore-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('[data-pick]').first()).toHaveText('5');
    await page.screenshot({ path: `screenshots/e2e-${info.project.name}-autoscore-twijfel.png` });
    await sheet.locator('[data-pick="S20"]').click();
    await expect(sheet).toBeHidden();
    await expect(page.getByTestId('turn-total')).toHaveText('80');
    // Zeker maar fout: Wijzig → juiste kiezen.
    await fire(page, 'S1', 0.9, ['S20', 'S18']);
    await expect(page.getByTestId('live-total')).toHaveText('81');
    await page.getByTestId('autoscore-fix').click();
    await expect(page.getByTestId('turn-total')).toHaveText('80');
    await sheet.locator('[data-pick="S20"]').click();
    await expect(page.getByTestId('live-total')).toHaveText('100');
    const d = await page.evaluate(() => JSON.parse(localStorage.getItem('oche.data')).active.training);
    expect(d.turns[0].darts).toEqual(['T20', 'S20', 'S20']);
  });

  test('uitgetrokken met twee pijlen: één tik voor "mis"', async ({ page }) => {
    page.on('pageerror', e => { throw e; });
    await withFakeCamera(page);
    await startScore(page);
    await expect(page.getByTestId('autoscore-status')).toHaveText('Camera kijkt mee.');
    await fire(page, 'S20'); await fire(page, 'S19');
    await page.evaluate(() => window.__as.removed());
    const sheet = page.getByTestId('autoscore-sheet');
    await expect(sheet).toContainText('2 van de 3 pijlen gezien');
    await sheet.locator('[data-miss="1"]').click();
    await expect(page.getByTestId('live-total')).toHaveText('39');
    const d = await page.evaluate(() => JSON.parse(localStorage.getItem('oche.data')).active.training);
    expect(d.turns[0].darts).toEqual(['S20', 'S19', 'M']);
  });

  test('501: herkende pijlen volgen de wedstrijdregels', async ({ page }) => {
    page.on('pageerror', e => { throw e; });
    await withFakeCamera(page);
    await page.goto('/');
    await page.fill('#wname', 'Testspeler');
    await page.click('text=Let\'s play darts');
    await page.click('.action.match');
    await page.click('[data-act=match-set][data-arg="bestOf:1"]');
    await page.click('[data-testid=start-match]');
    await expect(page.getByTestId('autoscore-status')).toHaveText('Camera kijkt mee.');
    // Drie gelijke pijlen direct na elkaar (zoals twee pijlen die in één beeld herkend worden): geen 'spook-tik'.
    await page.evaluate(() => { for (let i = 0; i < 3; i++) window.__as.dart('T20'); });
    await expect(page.getByTestId('rest-0')).toHaveText('321');
  });

  test('uit: geen paneel, geen cameracode geladen; aanzetten in Instellingen', async ({ page }) => {
    page.on('pageerror', e => { throw e; });
    const asked = await withFakeCamera(page, false);
    await startScore(page);
    await expect(page.locator('.play-top')).toBeVisible();
    await expect(page.getByTestId('autoscore-panel')).toHaveCount(0);
    expect(asked).toHaveLength(0);
    expect(await page.evaluate(() => [...document.scripts].length && performance.getEntriesByType('resource').some(r => r.name.includes('/autoscore/')))).toBe(false);
    await page.click('[data-act=pause]');
  });

  test('wie de diagnosepagina nooit opende, ziet geen schuifje', async ({ page }) => {
    await page.goto('/');
    await page.fill('#wname', 'Testspeler');
    await page.click('text=Let\'s play darts');
    await page.click('.tabbar [data-go=more]');
    await expect(page.locator('text=Instellingen')).toBeVisible();
    await expect(page.getByTestId('autoscore-toggle')).toHaveCount(0);
  });
});
