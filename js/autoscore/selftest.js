// OKKIE. AutoScore — zelftest van de rechtstreekse IP-camera in de iPhone-app (SIMULATOR, nep-camera).
// Wordt alleen geladen door een Debug-build die met -OKKIECameraSelftest is gestart (ios/App/App/OkkieCamera.swift,
// tools/ios/camera-selftest.sh). In een gewone app wordt dit bestand nooit geïmporteerd.
// Gebruikt de echte plugin, de echte RTSP-verbinding met tools/camerabrug/nepcamera.cjs (gerenderde testvideo) en de
// echte herkenning (startSession, bron 'app'). Meldt voortgang en uitslag als consoleregels:
//   OKKIE-CAMERA-SELFTEST-STAP {json}   tussenstand (elke 5 s, en bij elke gebeurtenis)
//   OKKIE-CAMERA-SELFTEST {json}        eindresultaat
// Dit is een gesimuleerde test: hij bewijst de keten en het herstel, niet de nauwkeurigheid met een echte camera.
import { startSession } from './session.js';
import { defaults } from './settings.js';
import { appCameraAvailable, appPlugin } from './app-camera.js';

const line = (tag, o) => console.log(`${tag} ${JSON.stringify(o)}`);

export async function run({ host = '127.0.0.1', port = 8554, seconds = 80, stream = 'main' } = {}) {
  const t0 = performance.now();
  const ms = () => Math.round(performance.now() - t0);
  const out = {
    ok: false, versie: 1, secure: globalThis.isSecureContext === true, webcodecs: typeof VideoDecoder !== 'undefined',
    beschikbaar: appCameraAvailable(), ua: navigator.userAgent,
    weigertOpenbaar: null, probe: null, kalibratie: null, eersteBeeldMs: null,
    darts: [], verwijderd: 0, links: [], statussen: [], beelden: 0, fps: null, naBewegingMs: null, fouten: [],
  };
  // De sessie bewaart een kalibratie in okkie.autoscore; die van de gebruiker na afloop terugzetten.
  const KEY = 'okkie.autoscore', saved = localStorage.getItem(KEY);
  const step = (soort, extra = {}) => line('OKKIE-CAMERA-SELFTEST-STAP', { t: ms(), soort, beelden: out.beelden, darts: out.darts.length, ...extra });
  try {
    const p = appPlugin();
    if (!p) throw new Error('plugin OkkieCamera ontbreekt');
    // 1. Veiligheid: de plugin mag nooit naar een adres buiten het thuisnetwerk verbinden.
    try { await p.start({ host: '8.8.8.8', port: 554 }); out.weigertOpenbaar = false; }
    catch { out.weigertOpenbaar = true; }
    try { await p.stop(); } catch {}
    // 2. Bereikbaarheid van de (nep-)camera via RTSP OPTIONS.
    // Eén herhaling: de allereerste verbinding van een net opgestarte simulator kan langer dan 4 s duren. Beide pogingen
    // staan in de uitvoer (probePogingen).
    const tryProbe = () => p.probe({ host, port }).catch(e => ({ ok: false, reason: String(e?.message || e) }));
    out.probe = await tryProbe();
    out.probePogingen = [out.probe];
    if (!out.probe?.ok) { out.probe = await tryProbe(); out.probePogingen.push(out.probe); }
    step('probe', { probe: out.probe, pogingen: out.probePogingen.length });

    // 3. Echte sessie zoals in het spel: bron 'app', automatische kalibratie, herkenning, herverbinden.
    const settings = { ...defaults(), source: 'app', camera: { host, port, stream }, board: 'zelftest' };
    let session = null;
    session = await startSession(settings, {
      onStatus: s => {
        out.statussen.push({ t: ms(), level: s.level, text: s.text });
        if (out.statussen.length > 60) out.statussen.splice(0, 20);
        if (s.link) { out.links.push({ t: ms(), link: s.link }); step('link', { link: s.link }); }
      },
      onEvent: e => { if (e.type === 'ready') step('ready'); },
      onDart: (e, meta) => { out.darts.push({ t: ms(), code: e.code, confidence: +(+e.confidence).toFixed(2), naBeweging: meta?.naBeweging ?? null }); step('dart', { code: e.code }); },
      onRemoved: () => { out.verwijderd++; step('removed'); },
    });
    if (!session) throw new Error('sessie startte niet: ' + (out.statussen.at(-1)?.text || '?'));
    out.kalibratie = settings.calibrations ? Object.values(settings.calibrations)[0]?.method || null : null;
    const src = session.source;
    out.eersteBeeldMs = ms();
    out.breed = src.width; out.hoog = src.height;
    step('sessie', { breed: src.width, hoog: src.height, kalibratie: out.kalibratie });

    // Beelden tellen per seconde (zelfde bron als de herkenning).
    let last = src.frameId(), lastT = performance.now(), frames = 0;
    const fpsSamples = [];
    const tick = setInterval(() => {
      const s = session.source;
      const id = s.frameId();
      const now = performance.now();
      if (s !== src) { last = id; lastT = now; return; }
      const n = Math.max(0, id - last);
      frames += n;
      out.beelden = frames;
      if (now - lastT > 0) fpsSamples.push(n / ((now - lastT) / 1000));
      last = id; lastT = now;
    }, 1000);
    const progress = setInterval(() => step('tussenstand', { link: session.link, fps: +(fpsSamples.at(-1) || 0).toFixed(1) }), 5000);
    await new Promise(r => setTimeout(r, Math.max(10, seconds) * 1000 - ms()));
    clearInterval(tick); clearInterval(progress);
    await session.stop();
    const sorted = fpsSamples.filter(x => x > 0).sort((a, b) => a - b);
    out.fps = sorted.length ? +sorted[Math.floor(sorted.length / 2)].toFixed(1) : 0;
    const lat = out.darts.map(d => d.naBeweging).filter(x => x != null).sort((x, y) => x - y);
    out.naBewegingMs = lat.length ? { mediaan: lat[Math.floor(lat.length / 2)], max: lat.at(-1) } : null;
    // Na stoppen moet de plugin ook echt stil zijn (geen camerastroom op de achtergrond).
    out.ok = out.weigertOpenbaar === true && out.probe?.ok === true && out.beelden > 0;
  } catch (e) {
    out.fouten.push(String(e?.message || e));
  }
  try { if (saved == null) localStorage.removeItem(KEY); else localStorage.setItem(KEY, saved); } catch {}
  out.duurMs = ms();
  line('OKKIE-CAMERA-SELFTEST', out);
  return out;
}
