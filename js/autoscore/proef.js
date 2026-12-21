// OKKIE. AutoScore — praktijkproef (autoscore-proef.html). Gebruikt dezelfde sessie als de app (session.js: vaste
// kalibratie, herkenning, uittrekken, opnieuw verbinden) en legt per pijl vast: wat de camera zag, wat het werkelijk
// was, betrouwbaarheid, of de app zou vragen, verwerkingstijd en correcties. Voortgang en beelden staan in
// IndexedDB op dit toestel, zodat herladen of een lege accu niets kost. Exporteren = ZIP-download (in de iPhone-app
// via het deelmenu).
import { startSession } from './session.js';
import { loadSettings, calibrationFor } from './settings.js';
import { nieuweProef, nieuweBeurt, herkendePijl, gemistePijl, uitkomst, geworpen, resultaten, pct, naarCSV, maakZip, exportGegevens } from './proef-data.js';
import { label } from '../logic.js';
import { confColor } from './overlay.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const show = (id, on) => { $(id).hidden = !on; };

// ---------- Opslag op dit toestel ----------
const DB = 'okkie-autoscore-proef';
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('proef'); r.result.createObjectStore('beelden'); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function dbDo(store, mode, fn) {
  const db = await idb();
  return new Promise((res, rej) => {
    const tx = db.transaction(store, mode), st = tx.objectStore(store);
    const out = fn(st);
    tx.oncomplete = () => { db.close(); res(out?.result); };
    tx.onerror = () => { db.close(); rej(tx.error); };
  });
}
const dbGet = (store, key) => dbDo(store, 'readonly', st => st.get(key));
const dbPut = (store, key, val) => dbDo(store, 'readwrite', st => st.put(val, key));
const dbClear = store => dbDo(store, 'readwrite', st => st.clear());
const dbAll = store => dbDo(store, 'readonly', st => st.getAllKeys());

// ---------- Toestand ----------
const ui = { proef: null, beurt: null, session: null, phase: 'start', opened: null, wachtrij: [], pick: null, mult: 'S', retry: 0, retryTimer: 0, saveTimer: 0, live: true };
window.__proef = ui;   // voor tests en diagnose

function saveSoon() {
  clearTimeout(ui.saveTimer);
  ui.saveTimer = setTimeout(saveNow, 300);
}
function saveNow() {
  clearTimeout(ui.saveTimer);
  return ui.proef ? dbPut('proef', 'huidig', ui.proef).catch(e => console.warn('Proef bewaren lukte niet', e)) : Promise.resolve();
}

async function snap(name) {
  if (!ui.proef?.beelden || !ui.session) return null;
  try {
    const s = await ui.session.snapshot();
    if (!s) return null;
    await dbPut('beelden', name, s.blob);
    (ui.proef.beeldInfo ||= {})[name] = { crop: s.crop, breed: s.width, hoog: s.height };
    return name;
  } catch { return null; }
}
const nr3 = n => String(n).padStart(3, '0');

// ---------- Voorbereiding ----------
async function prepare() {
  const settings = loadSettings();
  const cal = calibrationFor(settings);
  const items = [
    { ok: true, t: settings.source === 'brug' ? `Camera: IP-camera via de camerabrug (${settings.bridge.stream === 'sub' ? 'substroom' : 'hoofdbeeld'})` : settings.source === 'app' ? `Camera: IP-camera rechtstreeks in de app (${settings.camera.stream === 'sub' ? 'substroom' : 'hoofdbeeld'})` : 'Camera: camera van dit toestel' },
    { ok: !!cal, t: cal ? `Kalibratie opgeslagen (${new Date(cal.at).toLocaleString('nl-NL')}, ${cal.method})` : 'Nog geen kalibratie: stel eerst de camera in.' },
    { ok: true, t: `Vraagdrempel: ${Math.round(settings.askBelow * 100)} % (daaronder zou OKKIE in de app vragen)` },
  ];
  $('pf-checks').innerHTML = items.map(i => `<li class="${i.ok ? 'goed' : 'slecht'}">${esc(i.t)}${!i.ok ? ' <a href="./autoscore.html">Camera instellen</a>' : ''}</li>`).join('');
  $('pf-go').disabled = !cal;
  let saved = null;
  try { saved = await dbGet('proef', 'huidig'); } catch {}
  if (saved?.beurten) {
    const n = geworpen(saved);
    show('pf-go', false); show('pf-new', true);
    show('pf-resume', !saved.afgerond && !!cal); show('pf-show', true);
    $('pf-resume').textContent = `Verder met de proef (${n} van ${saved.doel})`;
    ui.proef = saved;
  }
}

async function begin(fresh) {
  const settings = loadSettings();
  const cal = calibrationFor(settings);
  if (!cal) return;
  if (fresh || !ui.proef) {
    await dbClear('beelden').catch(() => {});
    ui.proef = nieuweProef({ doel: Number($('pf-doel').value), askBelow: settings.askBelow, beelden: $('pf-beelden').checked, bron: { soort: settings.source, stroom: settings.source === 'brug' ? settings.bridge.stream : settings.source === 'app' ? settings.camera.stream : null }, kalibratie: cal.model });
  }
  ui.proef.afgerond = null;
  ui.beurt = ui.proef.beurten.find(b => !b.bevestigd) || nieuweBeurt(ui.proef);
  saveSoon();
  setPhase('run');
  await startSessie(settings);
}

// ---------- Sessie ----------
function netwerk(l) {
  const net = ui.proef.netwerk, open = net.length && !net[net.length - 1].terug;
  if (l === 'weg' && !open) net.push({ weg: new Date().toISOString(), terug: null });
  if (l === 'ok' && open) net[net.length - 1].terug = new Date().toISOString();
  saveSoon();
}
function status(st) {
  $('pf-status').textContent = st.text;
  $('pf-dot').className = 'as-dot ' + (st.level === 'ok' ? 'ok' : st.level === 'err' ? 'err' : 'busy');
  if (st.link && ui.proef) netwerk(st.link);
}
async function startSessie(settings) {
  clearTimeout(ui.retryTimer);
  let canRetry = false;
  const s = await startSession(settings, {
    onStatus: st => { if (st.retry) canRetry = true; status(st); },
    onDart, onRemoved, onEvent,
  });
  if (ui.phase === 'start' || ui.phase === 'done') { s?.stop(); return; }
  if (!s) {
    if (canRetry) {
      const wait = Math.min(30000, 3000 * 2 ** Math.min(ui.retry++, 4));
      $('pf-status').textContent += ` Opnieuw proberen over ${Math.round(wait / 1000)} s…`;
      ui.retryTimer = setTimeout(() => startSessie(loadSettings()), wait);
    }
    return;
  }
  ui.retry = 0;
  ui.session = s;
  netwerk('ok');
  const src = s.source;
  ui.proef.bron = { ...ui.proef.bron, breed: src.width, hoog: src.height, label: src.label };
  if (ui.beurt && !ui.beurt.model) ui.beurt.model = s.model;
  saveSoon();
}
function stopSessie() { clearTimeout(ui.retryTimer); ui.session?.stop(); ui.session = null; }

function onEvent(e, meta) {
  const b = ui.beurt; if (!b || ui.phase === 'done') return;
  if (e.type === 'ready' && !b.leeg && !b.pijlen.length) snap(`beelden/b${nr3(b.nr)}-leeg.jpg`).then(n => { if (n) { b.leeg = n; saveSoon(); } });
  if (e.type === 'changed' && b.veranderd.length < 3) {
    const k = b.veranderd.length + 1, entry = { at: meta.at, area: e.area, beeld: null };
    b.veranderd.push(entry);
    snap(`beelden/b${nr3(b.nr)}-v${k}.jpg`).then(n => { entry.beeld = n; saveSoon(); });
  }
  if (e.type === 'light') ui.proef.notities.push({ at: meta.at, t: 'licht veranderde', gain: e.gain });
}

function onDart(e, meta) {
  if (ui.phase === 'review') { ui.wachtrij.push([e, meta]); return; }
  if (ui.phase === 'wacht') endWait('gemist');   // gegooid zonder 'Bord is leeg': uittrekken niet gezien
  addDart(e, meta);
}
function addDart(e, meta) {
  const b = ui.beurt;
  const p = herkendePijl(e, meta, ui.proef.askBelow);
  b.pijlen.push(p);
  const n = b.pijlen.length;
  snap(`beelden/b${nr3(b.nr)}-p${n}.jpg`).then(name => { p.beeld = name; saveSoon(); });
  saveSoon();
  renderRun();
}

function onRemoved() {
  if (ui.phase === 'wacht') { endWait('na-knop'); return; }
  if (ui.phase !== 'run') return;
  const b = ui.beurt;
  if (!b.pijlen.some(p => p.herkend)) return;
  b.verwijderd = 'auto';
  openReview('auto');
}

// ---------- Beurt bevestigen ----------
function openReview(via) {
  ui.opened = via;
  setPhase('review');
  renderReview();
}
function renderReview() {
  const b = ui.beurt;
  $('pf-review-h').textContent = `Beurt ${b.nr}: klopt dit?`;
  show('pf-false', ui.opened === 'auto');
  const real = b.pijlen.filter(p => p.werkelijk != null).length;
  $('pf-add').disabled = real >= 3;
  $('pf-darts').innerHTML = b.pijlen.map((p, i) => {
    const h = p.herkend, u = uitkomst(p);
    const what = p.werkelijk == null ? 'geen pijl' : label(p.werkelijk);
    const cam = h ? (h.code !== p.werkelijk ? `camera: ${label(h.code)}` : '') : 'camera zag hem niet';
    return `<li class="pf-dart ${u || ''}">
      <span class="pf-nr">${i + 1}</span>
      <span class="pf-code" style="${h ? `--c:${confColor(h.confidence)}` : ''}">${esc(what)}</span>
      <span class="pf-meta">${h ? `${Math.round(h.confidence * 100)} %${p.zouVragen ? ' · zou vragen' : ''}` : ''}${cam ? `<br>${esc(cam)}` : ''}</span>
      <span class="pf-acts"><button class="as-btn" data-fix="${i}">Wijzig</button>${h ? `<button class="as-btn" data-ghost="${i}">${p.werkelijk == null ? 'Was wel een pijl' : 'Geen pijl'}</button>` : `<button class="as-btn" data-del="${i}">Weg</button>`}</span>
    </li>`;
  }).join('') || '<li class="pf-none">Geen pijlen gezien. Voeg ze toe met de knop hieronder.</li>';
  drawShot();
  $('pf-ok').focus({ preventScroll: true });
}
async function drawShot() {
  const b = ui.beurt, c = $('pf-shot'), ctx = c.getContext('2d');
  const name = [...b.pijlen].reverse().find(p => p.beeld)?.beeld || b.leeg;
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, c.width, c.height);
  if (!name) { $('pf-shot').parentElement.hidden = true; return; }
  const blob = await dbGet('beelden', name).catch(() => null);
  if (!blob) { $('pf-shot').parentElement.hidden = true; return; }
  $('pf-shot').parentElement.hidden = false;
  const img = await createImageBitmap(blob);
  const info = ui.proef.beeldInfo?.[name];
  const s = Math.min(c.width / img.width, c.height / img.height);
  const ox = (c.width - img.width * s) / 2, oy = (c.height - img.height * s) / 2;
  ctx.drawImage(img, ox, oy, img.width * s, img.height * s);
  b.pijlen.forEach((p, i) => {
    if (!p.herkend?.image || !info) return;
    const x = ox + (p.herkend.image.x - info.crop.x) * s, y = oy + (p.herkend.image.y - info.crop.y) * s;
    ctx.strokeStyle = confColor(p.herkend.confidence); ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = 'bold 14px system-ui'; ctx.fillText(String(i + 1), x + 11, y - 9);
  });
}
$('pf-darts').addEventListener('click', e => {
  const t = e.target.closest('button'); if (!t) return;
  const b = ui.beurt;
  if (t.dataset.fix != null) openPicker(Number(t.dataset.fix));
  else if (t.dataset.ghost != null) { const p = b.pijlen[t.dataset.ghost]; p.werkelijk = p.werkelijk == null ? p.herkend.code : null; p.gecorrigeerd = p.werkelijk !== p.herkend.code; renderReview(); saveSoon(); }
  else if (t.dataset.del != null) { b.pijlen.splice(Number(t.dataset.del), 1); renderReview(); saveSoon(); }
});
$('pf-add').addEventListener('click', () => openPicker(-1));
$('pf-false').addEventListener('click', () => {
  // Vals alarm: de camera dacht dat de pijlen eruit waren. Beurt loopt door.
  const b = ui.beurt; b.valsVerwijderd++; b.verwijderd = null;
  setPhase('run');
});
$('pf-ok').addEventListener('click', () => {
  const b = ui.beurt;
  b.bevestigd = true; b.eind = new Date().toISOString();
  saveNow();
  if (geworpen(ui.proef) >= ui.proef.doel) { finish(); return; }
  if (ui.opened === 'auto') nextTurn();
  else setPhase('wacht');
});
function nextTurn() {
  ui.beurt = nieuweBeurt(ui.proef);
  ui.beurt.model = ui.session?.model || null;   // kalibratie van dit moment (kan na uittrekken bijgesteld zijn)
  // Het bord is nu leeg: dit beeld is de referentie van de nieuwe beurt.
  snap(`beelden/b${nr3(ui.beurt.nr)}-leeg.jpg`).then(n => { if (n && ui.beurt) { ui.beurt.leeg ||= n; saveSoon(); } });
  setPhase('run');
  const q = ui.wachtrij.splice(0);
  for (const [e, m] of q) addDart(e, m);
  saveSoon();
}
// Na 'Beurt klaar': wachten tot de pijlen eruit zijn.
function endWait(how) {
  const prev = ui.proef.beurten[ui.proef.beurten.length - 1];
  if (prev.pijlen.some(p => p.herkend)) prev.verwijderd = how;
  if (how === 'gemist') ui.session?.resetEmpty();
  nextTurn();
}
$('pf-empty').addEventListener('click', () => endWait('gemist'));

// ---------- Keuze (welke was het) ----------
function openPicker(i) {
  ui.pick = i; ui.mult = 'S';
  const p = i >= 0 ? ui.beurt.pijlen[i] : null;
  $('pf-picker-q').textContent = i >= 0 ? `Pijl ${i + 1}: welke was het?` : 'Welke pijl zag de camera niet?';
  renderPicker(p?.werkelijk);
  show('pf-picker', true);
  $('pf-nums').querySelector('button')?.focus({ preventScroll: true });
}
function renderPicker(current) {
  for (const b of document.querySelectorAll('[data-mult]')) b.setAttribute('aria-pressed', String(b.dataset.mult === ui.mult));
  const nums = Array.from({ length: 20 }, (_, k) => k + 1).map(n => `<button data-code="${ui.mult}${n}" class="${current === ui.mult + n ? 'best' : ''}">${n}</button>`).join('');
  $('pf-nums').innerHTML = nums + `<button data-code="SB" class="${current === 'SB' ? 'best' : ''}">25</button><button data-code="DB" class="${current === 'DB' ? 'best' : ''}">Bull</button><button data-code="M" class="wide ${current === 'M' ? 'best' : ''}">Mis</button>`;
}
$('pf-picker').addEventListener('click', e => {
  const t = e.target.closest('button'); if (!t) return;
  if (t.dataset.mult) { ui.mult = t.dataset.mult; renderPicker(); return; }
  if (t.dataset.cancel != null) { show('pf-picker', false); return; }
  if (t.dataset.code) {
    const code = t.dataset.code, b = ui.beurt;
    if (ui.pick >= 0) { const p = b.pijlen[ui.pick]; p.werkelijk = code; p.gecorrigeerd = !p.herkend || p.herkend.code !== code; }
    else b.pijlen.push(gemistePijl(code));
    show('pf-picker', false);
    saveSoon(); renderReview();
  }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('pf-picker').hidden) show('pf-picker', false); });

// ---------- Lopende proef ----------
function renderRun() {
  const b = ui.beurt, n = geworpen(ui.proef);
  $('pf-count').textContent = n; $('pf-goal').textContent = ui.proef.doel;
  $('pf-bar').style.width = Math.min(100, (n / ui.proef.doel) * 100) + '%';
  $('pf-turn-nr').textContent = b ? b.nr : '–';
  for (let i = 0; i < 3; i++) {
    const p = b?.pijlen[i], el = $('pf-s' + i);
    el.textContent = p ? label(p.herkend ? p.herkend.code : p.werkelijk) : '–';
    el.style.color = p?.herkend ? confColor(p.herkend.confidence) : '';
    el.classList.toggle('ask', !!p?.zouVragen);
    el.title = p?.herkend ? `${Math.round(p.herkend.confidence * 100)} % zeker` : '';
  }
  const r = resultaten(ui.proef);
  $('pf-tally').textContent = r.pijlen ? `Tot nu toe (bevestigd): ${r.tel.goed} van ${r.pijlen} goed herkend · ${r.handmatig}× handmatig · ${r.tel.stilFout}× onopgemerkt fout` : '';
}
function setPhase(p) {
  ui.phase = p;
  show('pf-start', p === 'start');
  show('pf-run', p === 'run' || p === 'wacht');
  show('pf-review', p === 'review');
  show('pf-done', p === 'done');
  show('pf-wait', p === 'wacht');
  $('pf-turn-done').disabled = p !== 'run';
  if (p === 'run' || p === 'wacht') renderRun();
}
$('pf-turn-done').addEventListener('click', () => { if (ui.phase === 'run') openReview('knop'); });
$('pf-pause').addEventListener('click', async () => {
  if (!ui.session) return;
  if (ui.session.paused) { await ui.session.resume(); $('pf-pause').textContent = 'Pauze'; }
  else { ui.session.pause(); $('pf-pause').textContent = 'Verder'; }
});
$('pf-stop').addEventListener('click', () => finish());
$('pf-live').addEventListener('change', e => { ui.live = e.target.checked; show('pf-stage', ui.live); });

// Klein live beeld met de inslagen van deze beurt (5× per seconde is genoeg).
let lastDraw = 0;
function drawLive(t) {
  requestAnimationFrame(drawLive);
  if (!ui.live || (ui.phase !== 'run' && ui.phase !== 'wacht') || t - lastDraw < 200) return;
  const src = ui.session?.source, d = src?.drawable(); if (!d || !src.width) return;
  lastDraw = t;
  const c = $('pf-canvas'), roi = ui.session.roi || { x: 0, y: 0, w: src.width, h: src.height };
  const cw = Math.min(720, c.clientWidth * (devicePixelRatio || 1)) | 0, ch = Math.round(cw * roi.h / roi.w);
  if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; $('pf-stage').style.aspectRatio = `${roi.w} / ${roi.h}`; }
  const ctx = c.getContext('2d'), s = cw / roi.w;
  ctx.drawImage(d, roi.x, roi.y, roi.w, roi.h, 0, 0, cw, ch);
  (ui.beurt?.pijlen || []).forEach((p, i) => {
    if (!p.herkend?.image) return;
    const x = (p.herkend.image.x - roi.x) * s, y = (p.herkend.image.y - roi.y) * s;
    ctx.strokeStyle = confColor(p.herkend.confidence); ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = 'bold 12px system-ui'; ctx.fillText(String(i + 1), x + 9, y - 7);
  });
}
requestAnimationFrame(drawLive);

// ---------- Uitkomst ----------
function finish() {
  stopSessie();
  if (ui.beurt && !ui.beurt.bevestigd && !ui.beurt.pijlen.length) ui.proef.beurten = ui.proef.beurten.filter(b => b !== ui.beurt);
  ui.proef.afgerond = new Date().toISOString();
  saveNow();
  setPhase('done');
  renderDone();
}
function renderDone() {
  const r = resultaten(ui.proef);
  $('pf-goals').innerHTML = r.doelen.map(d => `<tr class="${d.ok ? 'goed' : 'slecht'}"><td>${esc(d.label)}</td><td>${esc(d.tekst || (d.id === 'verwijderen' ? `${pct(d.waarde, 0)}${r.valsVerwijderd ? `, ${r.valsVerwijderd}× vals` : ''}` : pct(d.waarde)))}${d.interval ? `<small> (${pct(d.interval[0], 0)}–${pct(d.interval[1], 0)})</small>` : ''}</td><td>${esc(d.doel)}</td><td aria-label="${d.ok ? 'gehaald' : 'niet gehaald'}">${d.ok ? '✓' : '✗'}</td></tr>`).join('');
  const t = r.tel;
  $('pf-detail').textContent = `${r.pijlen} pijlen in ${r.beurten} beurten. Goed ${t.goed}, fout ${t.fout}, niet gezien ${t.gemist} (waarvan mis ${t.gemistMis}), pijl gezien die er niet was ${t.spook}. OKKIE zou ${t.gevraagd}× vragen (juiste antwoord ${t.gevraagdInKeuzes}× tussen de keuzes). Analyse per beeld: mediaan ${r.analyse.mediaan ?? '–'} ms. Tussen haakjes: de onzekerheid (95 %) bij dit aantal pijlen.`;
}
$('pf-more').addEventListener('click', async () => { ui.proef.doel = Math.max(ui.proef.doel, geworpen(ui.proef) + 30); await begin(false); });
$('pf-again').addEventListener('click', async () => { if (confirm('Nieuwe proef beginnen? De vorige proef en de beelden op dit toestel worden gewist. Bewaar eerst het resultaat als je het wilt houden.')) { ui.proef = null; setPhase('start'); await begin(true); } });
$('pf-go').addEventListener('click', () => begin(true));
$('pf-resume').addEventListener('click', () => begin(false));
$('pf-new').addEventListener('click', async () => { if (confirm('Nieuwe proef beginnen? De vorige proef en de beelden op dit toestel worden gewist.')) { ui.proef = null; await begin(true); } });
$('pf-show').addEventListener('click', () => { setPhase('done'); renderDone(); });

async function download(withImages) {
  const files = [];
  const data = exportGegevens(ui.proef);
  files.push({ name: 'proef.json', data: JSON.stringify(data, null, 2) });
  files.push({ name: 'proef.csv', data: '\ufeff' + naarCSV(ui.proef) });
  files.push({ name: 'LEESMIJ.txt', data: `OKKIE. AutoScore praktijkproef ${ui.proef.gestart}\r\n\r\nproef.json  alle gegevens per beurt en pijl, plus de samenvatting tegen de doelen\r\nproef.csv   één regel per pijl (opent in Excel/Numbers)\r\nbeelden/    uitsneden van het bord per pijl (alleen als dat aanstond)\r\n\r\nGeen camera-adres of toegangscode. Analyse: node tools/autoscore/proef-analyse.mjs <dit bestand>\r\n` });
  if (withImages && ui.proef.beelden) {
    const keys = await dbAll('beelden').catch(() => []);
    for (const k of keys) { const b = await dbGet('beelden', k); if (b) files.push({ name: k, data: new Uint8Array(await b.arrayBuffer()) }); }
  }
  const zip = maakZip(files);
  const d = new Date(), stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
  const name = `okkie-proef-${stamp}${withImages ? '' : '-gegevens'}.zip`, blob = new Blob([zip], { type: 'application/zip' });
  // In de iPhone-app werkt een downloadlink niet: via het iOS-deelmenu (Bewaar in Bestanden, AirDrop, WhatsApp).
  const N = await import('../native.js');
  if (N.isNative()) { await N.saveFile(name, blob, 'OKKIE. praktijkproef').catch(e => alert(e.message || 'Bewaren lukte niet.')); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
$('pf-zip').addEventListener('click', () => download(true));
$('pf-zip-light').addEventListener('click', () => download(false));

window.addEventListener('pagehide', () => { if (ui.proef) dbPut('proef', 'huidig', ui.proef).catch(() => {}); });
setPhase('start');
prepare();
