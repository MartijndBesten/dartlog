// OKKIE. AutoScore — SYNTHETISCHE testvideo met bekende worpen, voor tests van de hele keten (camera → herkenning →
// score) zonder echte camera. Schrijft ruwe RGB-beelden naar ffmpeg en maakt:
//   <uit>.mjpeg  — voor Chromium: --use-file-for-fake-video-capture (nep-webcam, ook in Playwright)
//   <uit>.h264   — H.264 Annex B, zoals een IP-camera die levert (voor de camerabrug en de nep-RTSP-camera)
//   <uit>.json   — de werkelijke scores per worp (grondwaarheid)
//
//   node tools/autoscore/maak-testvideo.mjs --uit /tmp/autoscore-test --beurten 2 --breed 960 --hoog 540 --fps 8
//
// Vereist ffmpeg in het pad. De beelden zijn gerenderd, geen camerabeelden.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { makeCamera, renderBoard, renderFrame, makeDart, rng, randomTarget } from '../../tests/autoscore/synth.js';
import { scoreAt } from '../../js/autoscore/geometry.js';

const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const OUT = arg('uit', '/tmp/autoscore-test');
const TURNS = Number(arg('beurten', 2));
const W = Number(arg('breed', 960)), H = Number(arg('hoog', 540)), FPS = Number(arg('fps', 8));
const SEED = Number(arg('seed', 11));
const FIXED = arg('worpen', '');   // optioneel vaste doelen: "T20,S5,D16;..." (bordcoördinaten worden dan het midden van het vak)

const deg = a => (a * Math.PI) / 180;
const d = 470, e = 45, s = Math.sin(deg(e)) * d;
const cam = makeCamera({ width: W, height: H, pos: [0, -s, -Math.cos(deg(e)) * d], fovH: 80 });
const base = renderBoard(cam, { light: [0, -700, -600] });
const r = rng(SEED);

function ff(fmt, file, extra) {
  const p = spawn('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-r', String(FPS), '-i', '-', ...extra, file], { stdio: ['pipe', 'inherit', 'inherit'] });
  return p;
}
const outs = [
  ff('mjpeg', OUT + '.mjpeg', ['-f', 'mjpeg', '-q:v', '3']),
  ff('h264', OUT + '.h264', ['-c:v', 'libx264', '-profile:v', 'main', '-pix_fmt', 'yuv420p', '-g', String(FPS * 2), '-bf', '0', '-tune', 'zerolatency', '-b:v', '1500k', '-f', 'h264']),
];
let n = 0;
// Elk beeld apart gerenderd (eigen ruis), zoals bij een echte camera: twee beelden zijn nooit precies gelijk.
async function push(make, count = 1) {
  for (let c = 0; c < count; c++) {
    const frame = make();
    const rgb = Buffer.alloc(W * H * 3);
    for (let i = 0, j = 0; i < frame.data.length; i += 4, j += 3) { rgb[j] = frame.data[i]; rgb[j + 1] = frame.data[i + 1]; rgb[j + 2] = frame.data[i + 2]; }
    for (const o of outs) if (!o.stdin.write(rgb)) await new Promise(res => o.stdin.once('drain', res));
    n++;
  }
}
const truth = { breed: W, hoog: H, fps: FPS, soort: 'synthetisch', beurten: [] };
let seed = 1;
const hand = (x, y, k = 0.04) => ({ x: W * x, y: H * y, dx: 60, dy: 20, r: W * k });
// Eerst een leeg bord (standaard 6 s: tijd om de camera te starten en te kalibreren).
await push(() => renderFrame(base, [], { seed: seed++ }), Math.round(FPS * Number(arg('leeg', 6))));
for (let t = 0; t < TURNS; t++) {
  const darts = [], turn = [];
  for (let k = 0; k < 3; k++) {
    const tg = randomTarget(r);
    // Worp: 2 beelden beweging (hand/pijl in beeld), dan 2 s stil.
    { const hx = 0.3 + r() * 0.4, hy = 0.35 + r() * 0.3; let k2 = 0; await push(() => renderFrame(base, darts, { seed: seed++, hand: hand(hx + 0.05 * k2++, hy) }), 2); }
    darts.push(makeDart(tg.x, tg.y, r, { colorIndex: k }));
    turn.push({ code: scoreAt(tg.x, tg.y), x: +tg.x.toFixed(1), y: +tg.y.toFixed(1), beeld: n });
    await push(() => renderFrame(base, darts, { seed: seed++ }), Math.round(FPS * 2));
  }
  truth.beurten.push(turn);
  // Uittrekken: hand 1 s, daarna 2,5 s leeg bord.
  for (let i = 0; i < FPS; i++) await push(() => renderFrame(base, darts, { seed: seed++, hand: hand(0.5, 0.45, 0.07) }));
  await push(() => renderFrame(base, [], { seed: seed++ }), Math.round(FPS * 2.5));
}
for (const o of outs) o.stdin.end();
await Promise.all(outs.map(o => new Promise(res => o.on('close', res))));
truth.beelden = n;
writeFileSync(OUT + '.json', JSON.stringify(truth, null, 2));
console.log(`${n} beelden, ${(n / FPS).toFixed(1)} s → ${OUT}.mjpeg / .h264 / .json`);
