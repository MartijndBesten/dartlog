// OKKIE. AutoScore in de app: een klein paneel op het speelscherm en een keuzevenster als OKKIE twijfelt.
// Wordt pas geladen als AutoScore aanstaat (app.js laadt dit bestand met import()); wie geen camera gebruikt, merkt
// er niets van. Herkende pijlen gaan via dezelfde invoer als het toetsenbord (addDart), dus elke spelvorm, de
// regels, statistieken, records, badges en de stem werken zoals altijd.
//
// hooks: {
//   addDart(code)  — zoals een tik op het toetsenbord
//   undo()         — laatste pijl terug
//   canAuto()      — mag AutoScore nu pijlen invoeren? (speelscherm met losse pijlen, niet tijdens bewerken)
//   pending()      — aantal pijlen in de lopende beurt (0–2)
//   toast(text)
// }
import { label } from '../logic.js';
import { loadSettings } from './settings.js';

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function createAutoScore(hooks, { start } = {}) {
  let settings = loadSettings();
  let session = null, starting = false, wanted = false;
  let state = { level: 'busy', text: 'Camera wordt gestart…' };
  let last = null;            // laatste automatisch ingevoerde pijl (voor 'Wijzig')
  const queue = [];           // pijlen die op een keuze wachten
  let asking = null;
  let seenInTurn = 0;         // automatisch ingevoerde pijlen sinds het laatste uittrekken
  let retryTimer = 0, retries = 0, canRetry = false, retryAt = 0;   // camera/brug niet bereikbaar: vanzelf opnieuw proberen

  // Paneel: één blijvend element dat app.js na elke render opnieuw op het speelscherm zet.
  const panel = document.createElement('section');
  panel.className = 'as-panel';
  panel.dataset.testid = 'autoscore-panel';
  panel.setAttribute('aria-live', 'polite');
  const sheet = document.createElement('div');
  sheet.className = 'as-sheet';
  sheet.hidden = true;
  sheet.dataset.testid = 'autoscore-sheet';
  document.body.append(sheet);

  function paint() {
    const dot = state.level === 'ok' ? 'ok' : state.level === 'err' ? 'err' : 'busy';
    panel.innerHTML = `<span class="as-dot ${dot}" aria-hidden="true"></span>
      <span class="as-grow" data-testid="autoscore-status">${esc(state.text)}</span>
      ${last ? `<button data-as="fix" data-testid="autoscore-fix" aria-label="Laatste pijl ${esc(label(last.code))} wijzigen">${esc(label(last.code))} · Wijzig</button>` : ''}
      ${session ? `<button data-as="pause">${session.paused ? 'Verder' : 'Pauze'}</button>` : state.level === 'err' ? '<button data-as="retry">Opnieuw</button>' : ''}`;
  }
  panel.addEventListener('click', e => {
    const b = e.target.closest('[data-as]'); if (!b) return;
    const a = b.dataset.as;
    if (a === 'fix' && last) { const ev = last; last = null; hooks.undo(); seenInTurn = Math.max(0, seenInTurn - 1); ask(ev, true); }
    else if (a === 'pause' && session) { if (session.paused) session.resume().then(paint); else session.pause(); paint(); }
    else if (a === 'retry') { stopSession(); retries = 0; retryAt = 0; ensure(); }
  });

  // ---------- Keuzevenster ----------
  function ask(ev, fixing = false) {
    if (asking) { queue.push(ev); return; }
    asking = ev;
    const opts = [ev.code, ...(ev.alternatives || [])].filter((c, i, a) => a.indexOf(c) === i && c !== 'M').slice(0, 4);
    const nr = hooks.pending() + 1;
    sheet.innerHTML = `<div class="as-sheet-card" role="dialog" aria-modal="false" aria-labelledby="as-q">
      <p class="as-q" id="as-q">${fixing ? `Pijl ${nr} wijzigen` : `Pijl ${nr}: welke was het?`}</p>
      <p class="as-sub">${fixing ? 'Kies de juiste, of tik hem zelf in.' : `OKKIE twijfelt (${Math.round(ev.confidence * 100)}% zeker).`}</p>
      <div class="as-fix-opts">${opts.map((c, i) => `<button data-pick="${esc(c)}" class="${i === 0 && ev.code !== 'M' ? 'best' : ''}">${esc(label(c))}</button>`).join('')}<button data-pick="M" class="${ev.code === 'M' ? 'best' : ''}">Mis</button></div>
      <button class="as-link" data-pick="">Zelf intikken</button></div>`;
    sheet.hidden = false;
    sheet.querySelector('button')?.focus({ preventScroll: true });
  }
  sheet.addEventListener('click', e => {
    const b = e.target.closest('[data-pick]'); if (!b) return;
    const code = b.dataset.pick;
    sheet.hidden = true; sheet.innerHTML = '';
    const ev = asking; asking = null;
    if (code && hooks.canAuto()) { hooks.addDart(code); seenInTurn++; last = { ...ev, code }; }
    paint();
    if (queue.length) ask(queue.shift());
  });

  function onDart(ev) {
    if (!hooks.canAuto()) return;
    if (asking || ev.confidence < settings.askBelow) { ask(ev); return; }
    hooks.addDart(ev.code);
    seenInTurn++;
    last = ev;
    paint();
  }

  // Uitgetrokken terwijl de beurt nog niet vol is: de rest was waarschijnlijk mis (naast het bord of eruit
  // gevallen). Niet gokken: vragen, met 'Mis' als grote knop.
  function onRemoved() {
    last = null;
    const p = hooks.canAuto() ? hooks.pending() : 0;
    const auto = seenInTurn;
    seenInTurn = 0;
    paint();
    if (!p || asking || !auto) return;
    const rest = 3 - p;
    asking = { code: 'M', confidence: 0, alternatives: [] };
    sheet.innerHTML = `<div class="as-sheet-card" role="dialog" aria-modal="false" aria-labelledby="as-q">
      <p class="as-q" id="as-q">Pijlen uitgetrokken</p>
      <p class="as-sub">${p} van de 3 pijlen gezien. ${rest === 1 ? 'Was de laatste mis?' : 'Waren de andere twee mis?'}</p>
      <div class="as-fix-opts"><button class="best" data-miss="${rest}">${rest === 1 ? 'Ja, mis' : '2× mis'}</button></div>
      <button class="as-link" data-miss="0">Nee, zelf intikken</button></div>`;
    sheet.hidden = false;
  }
  sheet.addEventListener('click', e => {
    const b = e.target.closest('[data-miss]'); if (!b) return;
    const n = Number(b.dataset.miss);
    sheet.hidden = true; sheet.innerHTML = ''; asking = null;
    for (let i = 0; i < n && hooks.canAuto() && hooks.pending() > 0; i++) hooks.addDart('M');
    if (queue.length) ask(queue.shift());
  });

  // ---------- Sessie ----------
  async function ensure() {
    if (session || starting || !wanted || Date.now() < retryAt) return;
    starting = true;
    state = { level: 'busy', text: 'Camera wordt gestart…' }; paint();
    const startSession = start || (await import('./session.js')).startSession;
    canRetry = false;
    const s = await startSession(settings, {
      onStatus: st => { state = st; if (st.retry) canRetry = true; paint(); },
      onDart, onRemoved,
    });
    starting = false;
    if (!s) {
      // Netwerk of camera even weg (wifi, camera slaapt, brug start nog): rustig opnieuw proberen zolang er gespeeld
      // wordt. Geen kalibratie of geen toestemming: niet blijven proberen, dan staat er een duidelijke melding.
      if (canRetry && wanted) {
        const wait = Math.min(30000, 3000 * 2 ** Math.min(retries++, 4));
        state = { level: 'err', text: `${state.text} Opnieuw proberen over ${Math.round(wait / 1000)} s…` };
        retryAt = Date.now() + wait - 50;
        clearTimeout(retryTimer); retryTimer = setTimeout(ensure, wait);
      }
      paint(); return;
    }
    retries = 0;
    if (!wanted) { s.stop(); return; }
    session = s;
    paint();
  }
  function stopSession() {
    clearTimeout(retryTimer); retryAt = 0;
    session?.stop(); session = null;
    last = null; queue.length = 0; asking = null; seenInTurn = 0;
    sheet.hidden = true; sheet.innerHTML = '';
  }

  return {
    // Na elke render van de app: paneel plaatsen en de camera aan/uit zetten.
    sync() {
      settings = loadSettings();
      wanted = settings.enabled && hooks.canAuto();
      const main = document.querySelector('#app header.play-top');
      if (wanted && main) { if (panel.previousElementSibling !== main) main.after(panel); }
      else panel.remove();
      if (wanted) ensure();
      else if (session || starting) stopSession();
      if (!settings.enabled && !hooks.canAuto()) { sheet.hidden = true; }
    },
    stop() { wanted = false; stopSession(); panel.remove(); },
    get active() { return !!session; },
  };
}
