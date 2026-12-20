// OKKIE. AutoScore — één speelsessie met de camera, zonder eigen scherm. Opent de camera uit de instellingen,
// controleert de opgeslagen (vaste) kalibratie, start de herkenning en meldt gebeurtenissen terug:
//   onStatus({ level: 'busy'|'ok'|'warn'|'err', text })
//   onDart({ code, confidence, alternatives, notes, tip, ... })   één herkende pijl
//   onRemoved()                                                   pijlen uit het bord gehaald
// Na elk uittrekken (leeg bord) wordt de kalibratie stil nagekeken; is de camera iets verschoven, dan wordt die
// bijgesteld en opgeslagen. Beelden blijven op het toestel en worden nergens bewaard.
import { createEngine, createGrabber } from './engine.js';
import { openDeviceCamera } from './sources.js';
import { saveSettings, calibrationFor, storeCalibration } from './settings.js';

export async function startSession(settings, { onStatus = () => {}, onDart = () => {}, onRemoved = () => {}, openSource } = {}) {
  const engine = createEngine();
  const grab = createGrabber();
  let src = null, stopped = false, paused = false, busy = false, lastFrame = -1, roi = null, model = null, raf = 0, checking = false;
  const status = (level, text) => { if (!stopped) onStatus({ level, text }); };

  const stop = async () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(raf); clearTimeout(raf);
    try { src?.stop(); } catch {}
    try { await engine.call('stop'); } catch {}
    engine.terminate();
  };

  status('busy', 'Camera wordt gestart…');
  try {
    if (openSource) src = await openSource(settings);
    else if (settings.source === 'brug') {
      const { openBridgeCamera } = await import('./bridge-client.js');
      src = await openBridgeCamera(settings.bridge, { onStatus: s => status(s.level === 'ok' ? 'ok' : s.level === 'err' ? 'err' : 'warn', s.text) });
    } else src = await openDeviceCamera({ deviceId: settings.deviceId });
  } catch (e) {
    status('err', e?.message || 'De camera kon niet worden gestart.');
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
    for (const e of r.events || []) await handle(e);
  }

  async function handle(e) {
    if (stopped) return;
    if (e.type === 'ready') status('ok', 'Camera kijkt mee.');
    else if (e.type === 'light') status('busy', 'Het licht veranderde: even stil houden…');
    else if (e.type === 'error') status('warn', e.message);
    else if (e.type === 'dart') onDart(e);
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
  };
}
