import { test, expect } from '@playwright/test';
// De app-kant zonder camera: session.js wordt vervangen door een nepsessie die de test zelf pijlen laat 'herkennen'.
// Zo zijn correctie, uittrekken en de spelvormen in elk project (ook telefoonformaat) te testen.
const FAKE_SESSION = `export async function startSession(settings, { onStatus, onDart, onRemoved }) {
  let paused = false;
  // Netwerk nagebootst: zolang window.__netDown > 0 is de camera onbereikbaar (zoals bij wifi-uitval).
  window.__tries = (window.__tries || 0) + 1;
  if (window.__netDown > 0) { window.__netDown--; onStatus({ level: 'err', text: 'De camerabrug is niet bereikbaar.', retry: true, link: 'weg' }); return null; }
  window.__as = { dart: (code, confidence = 0.95, alternatives = []) => onDart({ type: 'dart', code, confidence, alternatives, notes: [], ms: 12 }, { naBeweging: 450 }), removed: () => onRemoved(), started: (window.__as?.started || 0) + 1 };
  onStatus({ level: 'ok', text: 'Camera kijkt mee.' });
  return { stop() { window.__as.stopped = true; }, get paused() { return paused; }, pause() { paused = true; }, async resume() { paused = false; }, async resetEmpty() {},
    source: { width: 1280, height: 720, label: 'nep', drawable() { return null; } }, roi: null, model: null, link: 'ok', async snapshot() { return null; } };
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
  test('camera onbereikbaar bij de start: OKKIE probeert het vanzelf opnieuw en gaat verder', async ({ page }) => {
    page.on('pageerror', e => { throw e; });
    await withFakeCamera(page);
    await page.addInitScript(() => { window.__netDown = 1; });
    await startScore(page);
    await expect(page.getByTestId('autoscore-status')).toContainText('Opnieuw proberen over 3 s');
    // Intussen gewoon met de hand verder: opnieuw tekenen mag de wachttijd niet overslaan.
    await page.locator('.nums [data-act=key][data-arg="20"]').first().click();
    expect(await page.evaluate(() => window.__tries)).toBe(1);
    await expect(page.getByTestId('autoscore-status')).toHaveText('Camera kijkt mee.', { timeout: 6000 });
    expect(await page.evaluate(() => window.__tries)).toBe(2);
    await fire(page, 'T20', 0.97);
    await expect(page.getByTestId('turn-total')).toHaveText('80');
  });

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

test('praktijkproef op telefoonformaat: beurt bevestigen en verbeteren met duim-grote knoppen', async ({ page }, info) => {
  page.on('pageerror', e => { throw e; });
  await page.route('**/js/autoscore/session.js', route => route.fulfill({ contentType: 'text/javascript', body: FAKE_SESSION }));
  await page.addInitScript(() => localStorage.setItem('okkie.autoscore', JSON.stringify({ v: 1, enabled: false, unlocked: true, source: 'toestel', board: 'bord-1', askBelow: 0.8, calibrations: { 'toestel:standaard|bord-1': { model: { H: [1, 0, 0, 0, 1, 0, 0, 0, 1], width: 1280, height: 720 }, at: '2026-12-20T10:00:00.000Z', method: 'automatisch' } } })));
  await page.goto('/autoscore-proef.html');
  await page.click('#pf-go');
  await expect(page.locator('#pf-status')).toHaveText('Camera kijkt mee.');
  await fire(page, 'T20', 0.95); await fire(page, 'S1', 0.9, ['S20']); await fire(page, 'D5', 0.6, ['S5']);
  await expect(page.locator('#pf-s2')).toHaveText('D5');
  await page.evaluate(() => window.__as.removed());
  await expect(page.locator('#pf-review')).toBeVisible();
  // Pijl 2 was eigenlijk een 20.
  await page.click('[data-fix="1"]');
  await page.click('#pf-nums [data-code="S20"]');
  await expect(page.locator('.pf-dart').nth(1)).toContainText('camera: 1');
  await page.screenshot({ path: `screenshots/e2e-${info.project.name}-proef-bevestigen.png` });
  for (const b of await page.locator('#pf-review button:visible').all()) {
    const box = await b.boundingBox();
    expect(box.height, await b.textContent()).toBeGreaterThanOrEqual(36);
  }
  await page.click('#pf-ok');
  await expect(page.locator('#pf-count')).toHaveText('3');
  await expect(page.locator('#pf-tally')).toContainText('2 van 3 goed herkend · 1× handmatig · 1× onopgemerkt fout');
});

test('verborgen tot ontgrendeld: vijf tikken op "Versie" tonen het schuifje, AutoScore blijft uit', async ({ page }) => {
  page.on('pageerror', e => { throw e; });
  await page.goto('/');
  await page.fill('#wname', 'Testspeler');
  await page.click('text=Let\'s play darts');
  await page.click('.tabbar [data-go=more]');
  await expect(page.getByTestId('autoscore-toggle')).toHaveCount(0);
  const v = page.getByTestId('version');
  for (let i = 0; i < 4; i++) await v.click();
  await expect(page.getByTestId('autoscore-toggle')).toHaveCount(0);
  await v.click();
  await expect(page.getByTestId('autoscore-toggle')).toBeVisible();
  await expect(page.getByTestId('autoscore-toggle')).not.toBeChecked();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('okkie.autoscore')))).toEqual({ unlocked: true });
  // Gewone gegevens onaangeroerd.
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('oche.data')).players.map(p => p.name))).toEqual(['Testspeler']);
});
