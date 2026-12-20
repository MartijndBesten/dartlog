// OKKIE. AutoScore — rekenwerk buiten de hoofdthread (Web Worker, type: module). Ook direct bruikbaar zonder
// worker via handle() (zie engine.js), bijvoorbeeld in Node-tests of oudere browsers.
//
// Berichten (allemaal met optioneel id voor het antwoord):
//   calibrate { frame }                 → automatische kalibratie (+ beoordeling van de positie)
//   manual    { points, width, height } → kalibratie uit vier (of vijf) handmatig gezette punten
//   ensure    { frame, saved }          → vaste kalibratie controleren, zo nodig automatisch opnieuw
//   measure   { frame, model }          → meetlat camerapositie (scherpte, dekking, perspectief, licht, triplering)
//   start     { model, options }        → herkenning starten; antwoord bevat de ROI (alleen dat stuk hoeft mee)
//   frame     { frame, now }            → één camerabeeld; antwoord: gebeurtenissen (pijl, uittrekken, ...)
//   reset / accept / stop
// frame = { data: Uint8ClampedArray (RGBA), width, height, crop?: { x, y } }
import { autoCalibrate, ensureCalibration, fromManualPoints, modelFromJSON, assess } from './calibration.js';
import { createDetector } from './detector.js';
import { measurePosition } from './positioning.js';

let detector = null;
let prevLum = null;

function poseInfo(model) {
  const a = assess(model);
  return { level: a.level, msgs: a.msgs, pxPerMm: a.pxPerMm, inside: a.inside, angle: a.pose.angle, distance: a.pose.distance, fromImage: a.pose.fromImage, foot: a.pose.foot };
}

export function handle(msg) {
  const { cmd } = msg;
  if (cmd === 'calibrate') {
    const t = Date.now();
    const r = autoCalibrate(msg.frame);
    return { ok: r.ok, reason: r.reason, model: r.model ? r.model.toJSON() : null, inliers: r.inliers, error: r.error, light: r.light, pose: r.model ? poseInfo(r.model) : null, ms: Date.now() - t };
  }
  if (cmd === 'manual') {
    const m = fromManualPoints(msg.points, msg.width, msg.height, msg.k1 || 0);
    return { ok: !!m, model: m ? m.toJSON() : null, pose: m ? poseInfo(m) : null };
  }
  if (cmd === 'ensure') {
    const t = Date.now();
    const r = ensureCalibration(msg.frame, msg.saved ? modelFromJSON(msg.saved) : null);
    return { ...r, model: r.model ? r.model.toJSON() : null, pose: r.model ? poseInfo(r.model) : null, ms: Date.now() - t };
  }
  if (cmd === 'measure') {
    const m = msg.model ? modelFromJSON(msg.model) : null;
    const model = m && (m.width !== msg.frame.width || m.height !== msg.frame.height) ? m.resized(msg.frame.width, msg.frame.height) : m;
    const r = measurePosition(msg.frame, model, prevLum);
    prevLum = r.lum;
    delete r.lum;
    return r;
  }
  if (cmd === 'start') {
    const m = modelFromJSON(msg.model);
    if (!m) return { ok: false, reason: 'Geen geldige kalibratie' };
    detector = createDetector(m, msg.options || {});
    return { ok: true, roi: detector.roi, pose: { angle: detector.pose.angle, foot: detector.pose.foot } };
  }
  if (cmd === 'frame') {
    if (!detector) return { events: [] };
    try { return { events: detector.process(msg.frame, msg.now), state: detector.state }; }
    catch (e) { return { events: [{ type: 'error', message: String(e.message || e) }] }; }
  }
  if (cmd === 'reset') { detector?.resetEmpty(); return { ok: true }; }
  if (cmd === 'accept') { detector?.acceptCurrent(); return { ok: true }; }
  if (cmd === 'stop') { detector = null; prevLum = null; return { ok: true }; }
  return { error: 'onbekend commando ' + cmd };
}

// In een worker: berichten afhandelen. (In Node of de hoofdthread bestaat `self.postMessage` niet zo.)
if (typeof self !== 'undefined' && typeof self.postMessage === 'function' && typeof window === 'undefined') {
  self.onmessage = e => {
    const msg = e.data;
    let res;
    try { res = handle(msg); } catch (err) { res = { error: String(err && err.message || err) }; }
    self.postMessage({ id: msg.id, ...res });
  };
}
