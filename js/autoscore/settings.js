// OKKIE. AutoScore — instellingen en kalibraties, alleen op dit toestel (localStorage, eigen sleutel).
// Bewust apart van de spelersgegevens (oche.data): komt niet in back-ups, overzetten of de community, en bevat
// geen beelden. Het adres van een IP-camera of brug staat alleen hier, nooit in de broncode of analytics.
const KEY = 'okkie.autoscore';

export function defaults() {
  return {
    v: 1,
    enabled: false,           // AutoScore aan/uit (standaard uit: wie geen camera heeft, ziet niets extra)
    source: 'toestel',        // 'toestel' (camera van telefoon/laptop), 'brug' (IP-camera via de camerabrug) of
                              // 'app' (IP-camera rechtstreeks, alleen in de iPhone-app: app-camera.js)
    deviceId: '',             // gekozen camera van dit toestel
    bridge: { url: '', token: '', stream: 'main' },
    camera: { host: '', port: 8554, stream: 'main' },   // IP-camera rechtstreeks (alleen op dit toestel)
    board: 'bord-1',
    askBelow: 0.8,            // onder deze betrouwbaarheid vraagt OKKIE om bevestiging
    preview: false,           // live beeld standaard tonen tijdens het spelen
    calibrations: {},         // { [camera|bord]: { model, at, method } }
  };
}

export function loadSettings(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(KEY);
    if (!raw) return defaults();
    const j = JSON.parse(raw);
    return { ...defaults(), ...j, bridge: { ...defaults().bridge, ...(j.bridge || {}) }, camera: { ...defaults().camera, ...(j.camera || {}) }, calibrations: j.calibrations || {} };
  } catch { return defaults(); }
}

export function saveSettings(s, storage = globalThis.localStorage) {
  try { storage?.setItem(KEY, JSON.stringify(s)); return true; } catch { return false; }
}

export function cameraKey(s) {
  if (s.source === 'brug') return 'brug:' + (s.bridge.stream || 'main');
  if (s.source === 'app') return 'app:' + (s.camera?.stream || 'main');
  return 'toestel:' + (s.deviceId || 'standaard');
}
export function calibrationFor(s) { return s.calibrations[cameraKey(s) + '|' + s.board] || null; }
export function storeCalibration(s, model, method) {
  s.calibrations[cameraKey(s) + '|' + s.board] = { model, at: new Date().toISOString(), method };
  return s;
}
