// OKKIE. AutoScore — één speelsessie met de camera, zonder eigen scherm. Opent de camera uit de instellingen,
// controleert de opgeslagen (vaste) kalibratie, start de herkenning en meldt gebeurtenissen terug:
//   onStatus({ level: 'busy'|'ok'|'warn'|'err', text })
//   onDart({ code, confidence, alternatives, notes, tip, ... })   één herkende pijl
//   onRemoved()                                                   pijlen uit het bord gehaald
//   onEvent(event, meta)                                          elke gebeurtenis van de herkenning (diagnose, proef)
// onDart en onEvent krijgen meta = { t, naBeweging (ms van de eerste beweging tot nu), beeldLeeftijd }.
// onStatus kan link: 'weg' | 'ok' meegeven (verbinding met de camera) en retry: true als opnieuw proberen zin heeft.
// Valt de camera weg (netwerk, telefoon even op slot), dan verbindt de sessie vanzelf opnieuw en gaat verder met
// dezelfde kalibratie. Na elk uittrekken (leeg bord) wordt de kalibratie stil nagekeken; is de camera iets verschoven, dan wordt die
// bijgesteld en opgeslagen. Beelden blijven op het toestel en worden nergens bewaard.
import { createEngine, createGrabber } from './engine.js';
import { openDeviceCamera } from './sources.js';
import { saveSettings, calibrationFor, storeCalibration } from './settings.js';

export async function startSession(settings, { onStatus = () => {}, onDart = () => {}, onRemoved = () => {}, onEvent = () => {}, openSource } = {}) {
  const engine = createEngine();
  const grab = createGrabber();
  let src = null, stopped = false, paused = false, busy = false, lastFrame = -1, roi = null, model = null, raf = 0, checking = false;
  let motionAt = null, deadSince = 0, reopening = false, watch = 0, link = 'ok';
  const status = (level, text, extra = {}) => { if (!stopped) onStatus({ level, text, ...extra }); };
  const setLink = l => { if (l !== link) { link = l; status(l === 'ok' ? 'ok' : 'warn', l === 'ok' ? 'Camera weer verbonden.' : 'Verbinding met de camera weg. Opnieuw verbinden…', { link: l }); } };

  const stop = async () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(raf); clearInterval(watch);
    try { src?.stop(); } catch {}
    try { await engine.call('stop'); } catch {}
    engine.terminate();
  };

  status('busy', 'Camera wordt gestart…');
  async function open() {
    if (openSource) return openSource(settings);
    if (settings.source === 'brug') {
      const { openBridgeCamera } = await import('./bridge-client.js');
      return openBridgeCamera(settings.bridge, {
        onStatus: s => {
          if (s.link) { link = s.link; }
          status(s.level === 'ok' ? 'ok' : s.level === 'err' ? 'err' : 'warn', s.text, s.link ? { link: s.link } : {});
        },
      });
    }
    if (settings.source === 'app') {
      const { openAppCamera } = await import('./app-camera.js');
      return openAppCamera(settings.camera, {
        onStatus: s => {
          if (s.link) { link = s.link; }
          status(s.level === 'ok' ? 'ok' : s.level === 'err' ? 'err' : 'warn', s.text, s.link ? { link: s.link } : {});
        },
      });
    }
    return openDeviceCamera({ deviceId: settings.deviceId });
  }
  try { src = await open(); }
  catch (e) {
    // Camera of brug (nog) niet bereikbaar: de app probeert het zelf later opnieuw (retry).
    status('err', e?.message || 'De camera kon niet worden gestart.', { retry: e?.name !== 'NotAllowedError', link: 'weg' });
    await stop();
    return null;
  }
  if (stopped) return null;

  // Wachten op het eerste beeld (een camera levert soms pas na een halve seconde).
  const firstFrame = async () => {
    for (let i = 0; i < 100 && !stopped; i++) { const d = src.drawable(); if (d && src.width) return d; await new Promise(r => setTimeout(r, 50)); }
    return null;
  };

  async function check(silent) {
    const d = await firstFrame();
    if (!d) { status('err', 'Geen beeld van de camera.'); return false; }
    if (!silent) status('busy', 'Kalibratie controleren…');
    const f = grab(d, src.width, src.height);
    const saved = calibrationFor(settings)?.model || null;
    const r = await engine.call('ensure', { frame: f, saved }, [f.data.buffer]);
    if (!r.ok || !r.model) {
      status('err', saved ? 'Het bord is niet meer goed te herkennen. Kijk of de camera nog goed hangt, of open "Camera instellen".' : 'Nog geen kalibratie: open eerst "Camera instellen".');
      return false;
    }
    if (r.status !== 'ok') { storeCalibration(settings, r.model, r.status === 'bijgesteld' ? 'bijgesteld' : 'automatisch'); saveSettings(settings); }
    const changed = !model || r.status !== 'ok';
    model = r.model;
    if (changed) {
      const s = await engine.call('start', { model });
      if (!s.ok) { status('err', s.reason || 'Herkenning kon niet starten.'); return false; }
      roi = s.roi;
    }
    return true;
  }

  if (!(await check(false))) { await stop(); return null; }
  status('busy', 'Even stil houden: OKKIE kijkt naar het lege bord…');

  async function step() {
    if (stopped) return;
    raf = requestAnimationFrame(step);
    if (paused || busy || checking) return;
    const id = src.frameId();
    if (id === lastFrame) return;
    lastFrame = id;
    const d = src.drawable(); if (!d) return;
    busy = true;
    let r;
    try {
      const f = grab(d, src.width, src.height, roi);
      r = await engine.call('frame', { frame: f, now: Date.now() }, [f.data.buffer]);
    } catch { r = { events: [] }; }
    busy = false;
    const evs = r.events || [];
    for (const e of evs) await handle(e);
    // Na een analyse met pijlen begint de volgende worp opnieuw te tellen vanaf de eerste beweging.
    if (evs.some(e => e.type === 'dart')) motionAt = null;
  }

  // Waakhond: een toestelcamera kan stoppen (telefoon op slot, andere app pakte de camera). Dan opnieuw openen met
  // dezelfde kalibratie. De camerabrug verbindt zelf opnieuw (bridge-client.js) en meldt dat via link.
  async function reopen() {
    if (reopening || stopped) return;
    reopening = true;
    setLink('weg');
    try { src?.stop(); } catch {}
    for (let i = 0; !stopped; i++) {
      try { src = await open(); lastFrame = -1; deadSince = 0; setLink('ok'); break; }
      catch { await new Promise(r => setTimeout(r, Math.min(10000, 1000 * 2 ** Math.min(i, 4)))); }
    }
    reopening = false;
  }
  watch = setInterval(() => {
    if (stopped || !src || src.kind === 'brug') return;
    if (src.live === false) { deadSince ||= performance.now(); if (performance.now() - deadSince > 2500) reopen(); }
    else deadSince = 0;
  }, 1000);

  async function handle(e) {
    if (stopped) return;
    const t = performance.now();
    if (e.type === 'motion') { if (motionAt == null) motionAt = t; }
    const meta = { t, naBeweging: motionAt == null ? null : Math.round(t - motionAt), beeldLeeftijd: src?.lastFrameAge ?? null, at: new Date().toISOString() };
    if (e.type !== 'motion') motionAt = e.type === 'dart' ? motionAt : null;
    try { onEvent(e, meta); } catch {}
    if (e.type === 'ready') status('ok', 'Camera kijkt mee.');
    else if (e.type === 'light') status('busy', 'Het licht veranderde: even stil houden…');
    else if (e.type === 'error') status('warn', e.message);
    else if (e.type === 'dart') onDart(e, meta);
    else if (e.type === 'removed') {
      onRemoved();
      // Leeg bord: goed moment om de vaste kalibratie stil na te kijken.
      checking = true;
      try { if (!(await check(true))) paused = true; } finally { checking = false; }
    }
  }
  raf = requestAnimationFrame(step);

  return {
    stop,
    get paused() { return paused; },
    pause() { paused = true; status('warn', 'Camera gepauzeerd.'); },
    async resume() {
      // Opnieuw beginnen: de herkenning leert het bord opnieuw kennen zodra het beeld stil is.
      model = null;
      if (!(await check(false))) return;
      paused = false;
      status('busy', 'Even stil houden: OKKIE kijkt naar het lege bord…');
    },
    // Na een handmatige correctie of als de stand van de app en het bord uit elkaar lopen.
    async resetEmpty() { await engine.call('reset'); },
    get source() { return src; },
    get link() { return link; },
    get roi() { return roi; },
    get model() { return model; },
    // Huidig camerabeeld als JPEG, alleen het werkgebied rond het bord (voor de praktijkproef; blijft op het toestel).
    async snapshot({ quality = 0.9 } = {}) {
      const d = src?.drawable(); if (!d || !src.width) return null;
      const r = roi || { x: 0, y: 0, w: src.width, h: src.height };
      const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(r.w, r.h) : Object.assign(document.createElement('canvas'), { width: r.w, height: r.h });
      c.getContext('2d').drawImage(d, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
      const blob = c.convertToBlob ? await c.convertToBlob({ type: 'image/jpeg', quality }) : await new Promise(res => c.toBlob(res, 'image/jpeg', quality));
      return blob ? { blob, crop: { ...r }, width: src.width, height: src.height } : null;
    },
  };
}
