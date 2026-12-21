// OKKIE. AutoScore — diagnose en camerapositie (autoscore.html). Laat live zien wat de herkenning doet: kalibratie,
// meetlat voor de camerapositie, gevonden inslagpunten met betrouwbaarheid en alternatieven, en een logboek.
import { createEngine, createGrabber } from './engine.js';
import { listDeviceCameras, openDeviceCamera } from './sources.js';
import { appCameraAvailable, openAppCamera, scanAppCameras, validCameraHost } from './app-camera.js';
import { loadSettings, saveSettings, calibrationFor, storeCalibration } from './settings.js';
import { drawBoard, drawDarts, drawHandles, drawLoupe, confColor } from './overlay.js';
import { modelFromJSON, defaultPoints } from './calibration.js';
import { CAL_POINTS } from './geometry.js';
import { points as dartValue } from '../logic.js';

const $ = id => document.getElementById(id);
const settings = loadSettings();
// Wie deze pagina opent, krijgt in OKKIE. (Meer → Instellingen) het schuifje "Automatisch scoren met camera".
if (!settings.unlocked) { settings.unlocked = true; saveSettings(settings); }
const engine = createEngine();
const grab = createGrabber();
const canvas = $('as-canvas'), ctx = canvas.getContext('2d');
const log = [];
window.__autoscoreLog = log;   // voor diagnose en tests
const stats = window.__autoscoreStats = { frames: 0, skipped: 0 };
const NOCROP = new URLSearchParams(location.search).has('heelbeeld');
const ui = { model: null, saved: null, manual: null, drag: -1, darts: [], detecting: false, busy: false, lastFrame: -1, roi: null, measureAt: 0, measuring: false, src: null, events: 0 };

function note(type, data = {}) {
  const e = { t: new Date().toISOString(), type, ...data };
  log.push(e);
  const li = document.createElement('li');
  li.textContent = `${e.t.slice(11, 19)} ${type}${data.code ? ' ' + data.code + ' (' + Math.round(data.confidence * 100) + '%)' : ''}${data.message ? ': ' + data.message : ''}`;
  $('as-log').prepend(li);
}
function msg(id, text, err = false) { const el = $(id); el.textContent = text; el.classList.toggle('err', err); }

// ---------- Bronnen ----------
async function fillSources() {
  const sel = $('as-source');
  sel.innerHTML = '';
  let cams = [];
  try { cams = await listDeviceCameras(); } catch {}
  if (!cams.length) cams = [{ id: '', label: 'Camera van dit toestel' }];
  // In de iPhone-app: de IP-camera rechtstreeks (zonder computer) bovenaan.
  if (appCameraAvailable()) sel.append(new Option('IP-camera (rechtstreeks)', 'app'));
  for (const c of cams) sel.append(new Option(c.label, 'toestel:' + c.id));
  sel.append(new Option('IP-camera via camerabrug', 'brug'));
  sel.value = settings.source === 'brug' ? 'brug' : settings.source === 'app' && appCameraAvailable() ? 'app' : 'toestel:' + (cams.some(c => c.id === settings.deviceId) ? settings.deviceId : cams[0].id);
  showSource(sel.value);
  $('as-bridge-url').value = settings.bridge.url; $('as-bridge-token').value = settings.bridge.token; $('as-bridge-stream').value = settings.bridge.stream;
  $('as-ipcam-host').value = settings.camera.host; $('as-ipcam-stream').value = settings.camera.stream;
}
function showSource(v) {
  $('as-bridge').hidden = v !== 'brug';
  $('as-ipcam').hidden = v !== 'app';
  if (v !== 'app') $('as-ipcam-found').hidden = true;
}
$('as-source').addEventListener('change', e => showSource(e.target.value));

// Zoeken in het eigen wifi-netwerk naar een camera met RTSP (poort 8554). De eerste keer vraagt iOS om toestemming
// voor het lokale netwerk.
$('as-ipcam-scan').addEventListener('click', async () => {
  const btn = $('as-ipcam-scan'), list = $('as-ipcam-found');
  btn.disabled = true; list.hidden = true; list.innerHTML = '';
  msg('as-src-msg', 'Zoeken in je wifi-netwerk… (duurt een paar seconden)');
  try {
    const r = await scanAppCameras({ port: Number(settings.camera.port) || 8554 });
    if (!r.cameras.length) {
      msg('as-src-msg', 'Geen camera gevonden. Staat de camera aan en zit hij op hetzelfde wifi-netwerk? Gaf je OKKIE. toestemming voor het lokale netwerk (Instellingen → Privacy → Lokaal netwerk)?', true);
    } else {
      for (const c of r.cameras) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'as-btn'; b.textContent = c.host;
        b.addEventListener('click', () => { $('as-ipcam-host').value = c.host; list.hidden = true; msg('as-src-msg', `Camera ${c.host} gekozen. Tik op Camera starten.`); });
        list.append(b);
      }
      list.hidden = false;
      if (r.cameras.length === 1) $('as-ipcam-host').value = r.cameras[0].host;
      msg('as-src-msg', r.cameras.length === 1 ? `Camera gevonden op ${r.cameras[0].host}. Tik op Camera starten.` : `${r.cameras.length} apparaten gevonden. Kies je camera.`);
    }
  } catch (e) { msg('as-src-msg', e?.message || 'Zoeken lukte niet.', true); }
  finally { btn.disabled = false; }
});

async function start() {
  stop();
  const v = $('as-source').value;
  msg('as-src-msg', 'Camera wordt gestart…');
  try {
    if (v === 'app') {
      const host = $('as-ipcam-host').value.trim();
      if (!validCameraHost(host)) throw new Error('Vul het adres van de camera in je thuisnetwerk in (bijvoorbeeld 192.168.1.40), of tik op Zoek camera.');
      settings.source = 'app';
      settings.camera = { ...settings.camera, host, stream: $('as-ipcam-stream').value };
      ui.src = await openAppCamera(settings.camera, { onStatus: s => msg('as-src-msg', s.text, s.level === 'err') });
    } else if (v === 'brug') {
      settings.source = 'brug';
      settings.bridge = { url: $('as-bridge-url').value.trim(), token: $('as-bridge-token').value.trim(), stream: $('as-bridge-stream').value };
      const { openBridgeCamera } = await import('./bridge-client.js');
      ui.src = await openBridgeCamera(settings.bridge, { onStatus: s => msg('as-src-msg', s.text, s.level === 'err') });
    } else {
      settings.source = 'toestel';
      settings.deviceId = v.slice(8);
      ui.src = await openDeviceCamera({ deviceId: settings.deviceId });
      settings.deviceId = ui.src.deviceId || settings.deviceId;
      if (!$('as-source').options[0].text.startsWith('Camera ') || !$('as-source').value.slice(8)) fillSources().catch(() => {});
    }
    saveSettings(settings);
    msg('as-src-msg', `${ui.src.label}: ${ui.src.width}×${ui.src.height}`);
    $('as-empty').hidden = true;
    $('as-start').hidden = true; $('as-stop').hidden = false;
    for (const id of ['as-auto', 'as-manual', 'as-snap']) $(id).disabled = false;
    const cal = calibrationFor(settings);
    ui.saved = cal ? cal.model : null;
    $('as-verify').disabled = !ui.saved;
    if (ui.saved) { setModel(fitModel(ui.saved)); msg('as-cal-msg', `Opgeslagen kalibratie van ${new Date(cal.at).toLocaleString('nl-NL')} (${cal.method}). Controleer of die nog past.`); }
    note('camera', { label: ui.src.label, size: `${ui.src.width}×${ui.src.height}` });
  } catch (e) {
    msg('as-src-msg', cameraError(e), true);
    ui.src = null;
  }
}
function cameraError(e) {
  const n = e && e.name;
  if (n === 'NotAllowedError') return 'Geen toestemming voor de camera. Sta de camera toe in de instellingen van je browser.';
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'Deze camera is niet gevonden. Kies een andere bron.';
  if (n === 'NotReadableError') return 'De camera is al in gebruik door een andere app.';
  return (e && e.message) || 'Camera starten lukte niet.';
}
function stop() {
  if (ui.detecting) toggleDetect();
  ui.src?.stop(); ui.src = null;
  $('as-start').hidden = false; $('as-stop').hidden = true; $('as-empty').hidden = false;
}
$('as-start').addEventListener('click', start);
$('as-stop').addEventListener('click', () => { stop(); msg('as-src-msg', 'Gestopt.'); });

// Kalibratie op de resolutie van de bron.
function fitModel(json) {
  const m = modelFromJSON(json);
  if (!m || !ui.src) return m;
  return m.width === ui.src.width && m.height === ui.src.height ? m : m.resized(ui.src.width, ui.src.height);
}
function setModel(m) {
  ui.model = m;
  $('as-detect').disabled = !m; $('as-save').disabled = !m;
}

function frameNow() {
  const d = ui.src?.drawable();
  return d ? grab(d, ui.src.width, ui.src.height) : null;
}

// ---------- Kalibratie ----------
$('as-auto').addEventListener('click', async () => {
  const f = frameNow(); if (!f) return;
  ui.manual = null; $('as-manual-help').hidden = true;
  msg('as-cal-msg', 'Bord zoeken…');
  const r = await engine.call('calibrate', { frame: f }, [f.data.buffer]);
  note('kalibratie', { ok: r.ok, inliers: r.inliers, error: r.error, light: r.light?.name, ms: r.ms, message: r.reason });
  if (r.model) setModel(modelFromJSON(r.model));
  if (r.ok) msg('as-cal-msg', `Bord gevonden (${r.inliers} punten, afwijking ${r.error.toFixed(1)} px, ${r.ms} ms${r.light?.name !== 'normaal' ? ', met lichtcorrectie' : ''}). Klopt de 20 bovenaan en liggen de lijnen op de draden? Tik dan op Opslaan.`);
  else msg('as-cal-msg', r.reason + (r.model ? ' Het beste resultaat staat in beeld; zet de punten zo nodig zelf.' : ''), true);
});
$('as-manual').addEventListener('click', () => {
  if (!ui.src) return;
  const m = ui.model;
  ui.manual = m ? CAL_POINTS.map(p => m.toImage(p.x, p.y)) : defaultPoints(ui.src.width, ui.src.height);
  $('as-manual-help').hidden = false;
  updateManual();
});
async function updateManual() {
  const r = await engine.call('manual', { points: ui.manual, width: ui.src.width, height: ui.src.height, k1: ui.model?.k1 || 0 });
  if (r.ok) { setModel(modelFromJSON(r.model)); msg('as-cal-msg', 'Handmatig: ' + r.pose.msgs.map(x => x.t).join(' ')); }
}
$('as-save').addEventListener('click', () => {
  if (!ui.model) return;
  storeCalibration(settings, ui.model.toJSON(), ui.manual ? 'handmatig' : 'automatisch');
  saveSettings(settings);
  ui.saved = ui.model.toJSON(); ui.manual = null; $('as-manual-help').hidden = true; $('as-verify').disabled = false;
  msg('as-cal-msg', 'Kalibratie opgeslagen voor deze camera en dit bord. Bij de volgende keer controleert OKKIE alleen of hij nog past.');
  note('opgeslagen');
});
$('as-verify').addEventListener('click', async () => {
  const f = frameNow(); if (!f || !ui.saved) return;
  msg('as-cal-msg', 'Controleren…');
  const r = await engine.call('ensure', { frame: f, saved: ui.saved }, [f.data.buffer]);
  note('controle', { status: r.status, residual: r.residual, shift: r.shift, ms: r.ms });
  const txt = { ok: 'Past nog precies', bijgesteld: 'Camera iets verschoven: automatisch bijgesteld', nieuw: 'Camera flink verplaatst: opnieuw gekalibreerd. Controleer en sla op', eerste: 'Gekalibreerd', mislukt: 'Past niet meer en automatisch opnieuw lukte niet' }[r.status];
  if (r.model) setModel(modelFromJSON(r.model));
  msg('as-cal-msg', `${txt} (${r.ms} ms${r.residual != null && isFinite(r.residual) ? `, afwijking ${r.residual.toFixed(1)} px` : ''}).${r.reason ? ' ' + r.reason : ''}`, r.status === 'mislukt');
  if (r.status === 'bijgesteld') { storeCalibration(settings, r.model, 'bijgesteld'); saveSettings(settings); ui.saved = r.model; }
});

// Slepen van de punten (muis en aanraking).
function canvasPoint(ev) {
  const rect = canvas.getBoundingClientRect(), s = canvas.width / ui.src.width;
  return { x: ((ev.clientX - rect.left) * (canvas.width / rect.width)) / s, y: ((ev.clientY - rect.top) * (canvas.height / rect.height)) / s, cx: (ev.clientX - rect.left) * (canvas.width / rect.width), cy: (ev.clientY - rect.top) * (canvas.height / rect.height) };
}
canvas.addEventListener('pointerdown', ev => {
  if (!ui.manual || !ui.src) return;
  const p = canvasPoint(ev), s = canvas.width / ui.src.width;
  let best = -1, bd = 30 / s;
  ui.manual.forEach((q, i) => { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d < bd) { bd = d; best = i; } });
  if (best >= 0) { ui.drag = best; ui.dragAt = p; canvas.setPointerCapture(ev.pointerId); ev.preventDefault(); }
});
canvas.addEventListener('pointermove', ev => {
  if (ui.drag < 0) return;
  const p = canvasPoint(ev);
  ui.manual[ui.drag] = { x: Math.max(0, Math.min(ui.src.width, p.x)), y: Math.max(0, Math.min(ui.src.height, p.y)) };
  ui.dragAt = p;
});
canvas.addEventListener('pointerup', () => { if (ui.drag >= 0) { ui.drag = -1; updateManual(); } });

// ---------- Meetlat camerapositie ----------
async function measure() {
  if (ui.measuring || !ui.src || performance.now() - ui.measureAt < 700) return;
  ui.measuring = true; ui.measureAt = performance.now();
  const f = frameNow();
  if (f) {
    const r = await engine.call('measure', { frame: f, model: ui.model ? ui.model.toJSON() : null }, [f.data.buffer]);
    if (r.items) {
      $('as-advice').textContent = r.advice;
      $('as-metrics').innerHTML = '';
      for (const it of r.items) {
        const li = document.createElement('li'); li.className = it.level;
        li.innerHTML = '<b></b><span></span>'; li.firstChild.textContent = it.label; li.lastChild.textContent = it.value;
        if (it.tip) li.title = it.tip;
        $('as-metrics').append(li);
      }
    }
  }
  ui.measuring = false;
}

// ---------- Herkenning ----------
async function toggleDetect() {
  if (ui.detecting) {
    ui.detecting = false; await engine.call('stop');
    $('as-detect').textContent = 'Herkenning starten'; $('as-reset').disabled = true; msg('as-state', 'Herkenning gestopt.');
    return;
  }
  if (!ui.model) return;
  const r = await engine.call('start', { model: ui.model.toJSON() });
  if (!r.ok) { msg('as-state', r.reason, true); return; }
  ui.roi = r.roi; ui.detecting = true; ui.darts = []; renderTurn();
  $('as-detect').textContent = 'Herkenning stoppen'; $('as-reset').disabled = false;
  msg('as-state', 'Wacht op een stil beeld van het lege bord…');
  note('start', { roi: r.roi, angle: r.pose.angle });
}
$('as-detect').addEventListener('click', toggleDetect);
$('as-reset').addEventListener('click', async () => { await engine.call('reset'); ui.darts = []; renderTurn(); note('handmatig leeg'); });

async function detectStep() {
  if (!ui.detecting || ui.busy || !ui.src) return;
  const id = ui.src.frameId();
  if (id === ui.lastFrame) return;
  ui.lastFrame = id;
  const d = ui.src.drawable(); if (!d) return;
  ui.busy = true;
  const f = grab(d, ui.src.width, ui.src.height, NOCROP ? null : ui.roi);
  stats.frames++;
  const t0 = performance.now();
  const r = await engine.call('frame', { frame: f, now: Date.now() }, [f.data.buffer]);
  ui.busy = false;
  for (const e of r.events || []) handleEvent(e, performance.now() - t0);
}
function handleEvent(e, roundtrip) {
  if (e.type === 'motion') { msg('as-state', 'Beweging…'); return; }
  if (e.type === 'ready') { msg('as-state', 'Klaar: gooi een pijl.'); note('klaar'); return; }
  if (e.type === 'nochange' || e.type === 'changed') { msg('as-state', e.type === 'changed' ? 'Iets veranderd, maar geen pijl herkend (hand of schaduw?).' : 'Stil, geen verandering.'); if (e.type === 'changed') note('veranderd', { area: e.area }); return; }
  if (e.type === 'light') { msg('as-state', 'Licht veranderde sterk: opnieuw begonnen.'); note('licht', { gain: e.gain }); return; }
  if (e.type === 'removed') { msg('as-state', `Pijlen verwijderd${ui.darts.length < 3 && ui.darts.length ? ` (er waren er ${ui.darts.length}: mis?)` : ''}.`); note('uitgetrokken', { darts: ui.darts.length }); ui.darts = []; renderTurn(); return; }
  if (e.type === 'error') { msg('as-state', e.message, true); note('fout', { message: e.message }); return; }
  if (e.type === 'dart') {
    ui.darts.push(e);
    if (ui.darts.length > 3) ui.darts.shift();
    note('pijl', { code: e.code, confidence: e.confidence, alternatives: e.alternatives, notes: e.notes, tip: e.tip, wire: e.wire, sigma: e.sigma, ms: e.ms, roundtrip: Math.round(roundtrip) });
    renderTurn();
    const ask = e.confidence < Number($('as-ask').value);
    msg('as-state', `${e.code} herkend (${Math.round(e.confidence * 100)}% zeker${ask ? ', OKKIE zou hier om bevestiging vragen' : ''}) in ${e.ms} ms.`);
  }
}
function renderTurn() {
  let total = 0;
  for (let i = 0; i < 3; i++) {
    const d = ui.darts[i], el = $('as-slot-' + i);
    el.textContent = d ? d.code : '–';
    el.classList.toggle('ask', !!d && d.confidence < Number($('as-ask').value));
    el.style.color = d ? confColor(d.confidence) : '';
    if (d) total += dartValue(d.code);
  }
  $('as-total').textContent = total;
  const tb = $('as-darts'); tb.innerHTML = '';
  ui.darts.forEach((d, i) => {
    const tr = document.createElement('tr');
    for (const v of [i + 1, d.code, Math.round(d.confidence * 100) + '%', d.alternatives.slice(0, 3).join(' '), d.notes.join(', '), d.ms]) { const td = document.createElement('td'); td.textContent = v; tr.append(td); }
    tb.append(tr);
  });
}

// ---------- Tekenen ----------
function draw() {
  requestAnimationFrame(draw);
  const d = ui.src?.drawable();
  if (!d) return;
  const W = ui.src.width, H = ui.src.height;
  const cw = Math.min(1280, canvas.clientWidth * (devicePixelRatio || 1)) | 0;
  const ch = Math.round((cw * H) / W);
  if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; canvas.parentElement.style.aspectRatio = `${W} / ${H}`; }
  const s = cw / W;
  ctx.drawImage(d, 0, 0, cw, ch);
  if (ui.model && $('as-show-board').checked) drawBoard(ctx, ui.model, s);
  if (ui.roi && $('as-show-roi').checked) { ctx.strokeStyle = '#ffc53d'; ctx.setLineDash([6, 4]); ctx.strokeRect(ui.roi.x * s, ui.roi.y * s, ui.roi.w * s, ui.roi.h * s); ctx.setLineDash([]); }
  if ($('as-show-darts').checked) drawDarts(ctx, ui.darts.map((x, i) => ({ ...x, label: i + 1 })), s);
  if (ui.manual) {
    drawHandles(ctx, ui.manual, s, ['20', '6', '3', '11'], ui.drag);
    if (ui.drag >= 0 && ui.dragAt) {
      const q = ui.manual[ui.drag];
      drawLoupe(ctx, d, q.x, q.y, s, { x: Math.min(cw - 70, Math.max(70, ui.dragAt.cx)), y: Math.max(70, ui.dragAt.cy - 110) });
    }
  }
  detectStep();
  measure();
}
requestAnimationFrame(draw);

// ---------- Opslaan ----------
// In de iPhone-app werkt een downloadlink niet: daar via het deelmenu (Bewaar in Bestanden).
async function download(name, blob) {
  const N = await import('../native.js');
  if (N.isNative()) { await N.saveFile(name, blob, 'OKKIE. AutoScore').catch(e => msg('as-src-msg', e.message || 'Bewaren lukte niet.')); return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
// Het logboek is om te delen: zonder camera-adres en zonder code (IPv4-adressen en code=… worden vervangen).
const zonderAdres = text => text.replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, 'x.x.x.x').replace(/([?&]code=)[^&"\s]+/g, '$1…');
$('as-export').addEventListener('click', () => {
  const data = { app: 'OKKIE. AutoScore', versie: 1, datum: new Date().toISOString(), bron: ui.src ? { soort: ui.src.kind, breed: ui.src.width, hoog: ui.src.height } : null, kalibratie: ui.model?.toJSON() || null, gebeurtenissen: log };
  download(`autoscore-logboek-${Date.now()}.json`, new Blob([zonderAdres(JSON.stringify(data, null, 2))], { type: 'application/json' }));
});
$('as-snap').addEventListener('click', () => canvas.toBlob(b => b && download(`autoscore-${Date.now()}.png`, b), 'image/png'));
$('as-ask').addEventListener('change', renderTurn);

fillSources();
