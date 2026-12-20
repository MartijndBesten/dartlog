// OKKIE. AutoScore — IP-camera rechtstreeks in de iPhone-app (docs/autoscore/IPHONE.md, route A).
// De native plugin OkkieCamera (ios/App/App/OkkieCamera.swift) haalt het beeld zelf bij de camera op en zet het op
// http://127.0.0.1:<poort> klaar met hetzelfde protocol als de camerabrug. Daardoor hergebruikt dit precies dezelfde
// client (bridge-client.js, WebCodecs) en dezelfde herkenning. Geen laptop, geen extra kastje, geen cloud.
// In de browser en op Android bestaat deze bron niet (appCameraAvailable() = false).

const cap = () => {
  const c = typeof window !== 'undefined' ? window.Capacitor : null;
  try { return c?.isNativePlatform?.() ? c : null; } catch { return null; }
};
export const appPlugin = () => cap()?.Plugins?.OkkieCamera || null;

// Alleen in de iPhone-app, met de plugin, en met WebCodecs (iOS 16.4 of nieuwer).
export function appCameraAvailable() {
  return !!appPlugin() && cap()?.getPlatform?.() === 'ios' && typeof VideoDecoder !== 'undefined';
}

// Adres in het thuisnetwerk (10/8, 172.16/12, 192.168/16). De native kant controleert dit nogmaals.
export function validCameraHost(host) {
  const m = String(host || '').trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const p = m.slice(1).map(Number);
  if (p.some(n => n > 255)) return false;
  return p[0] === 10 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168);
}

export async function scanAppCameras({ port = 8554 } = {}) {
  const p = appPlugin();
  if (!p) throw new Error('Zoeken kan alleen in de OKKIE.-app op de iPhone.');
  return p.scan({ port });
}

export async function probeAppCamera({ host, port = 8554 }) {
  const p = appPlugin();
  if (!p) throw new Error('Alleen in de OKKIE.-app op de iPhone.');
  return p.probe({ host, port });
}

// Opent de camera als bron voor de sessie of de instelpagina. camera = { host, port, stream }.
export async function openAppCamera(camera, { onStatus = () => {}, ...opts } = {}) {
  const p = appPlugin();
  if (!p) throw new Error('De rechtstreekse camera werkt alleen in de OKKIE.-app op de iPhone.');
  if (typeof VideoDecoder === 'undefined') throw new Error('Werk iOS bij naar 16.4 of nieuwer om de camera rechtstreeks te gebruiken.');
  const host = String(camera?.host || '').trim();
  if (!host) throw new Error('Vul eerst het adres van de camera in (Camera instellen).');
  const port = Number(camera?.port) || 8554;
  let start;
  try { start = await p.start({ host, port }); }
  catch (e) { throw Object.assign(new Error(e?.message || 'De camera kon niet worden gestart.'), { name: 'AppCameraError' }); }
  const { openBridgeCamera } = await import('./bridge-client.js');
  let src;
  try {
    src = await openBridgeCamera({ url: start.url, token: start.code, stream: camera?.stream === 'sub' ? 'sub' : 'main' }, {
      ...opts,
      // Na de achtergrond of een storing: de plugin luistert zo nodig opnieuw (soms op een andere poort).
      refresh: async () => { const r = await p.start({ host, port }); return { url: r.url, token: r.code }; },
      onStatus: s => onStatus({ ...s, text: (s.text || '').replace(/^Brug bereikbaar, camera nog niet/, 'Camera nog niet bereikbaar').replace(/camerabrug|brug/gi, 'camera') }),
    });
  } catch (e) {
    try { await p.stop(); } catch {}
    // De brugteksten gaan over een computer; hier is de camera zelf het aanspreekpunt.
    throw new Error(/niet bereikbaar|weigert/i.test(e?.message || '') ? `De camera op ${host} antwoordt niet. Staat hij aan, en zit je telefoon op hetzelfde wifi-netwerk?` : (e?.message || 'Geen beeld van de camera.'));
  }
  const stop = src.stop;
  return Object.assign(src, {
    kind: 'brug',                  // zelfde verbindingsgedrag als de brug (verbindt zelf opnieuw)
    via: 'app',
    label: 'IP-camera ' + host + ' (' + (camera?.stream === 'sub' ? 'substroom' : 'hoofdbeeld') + ')',
    stop: () => { try { stop(); } finally { p.stop().catch(() => {}); } },
  });
}
