// Beoordeelt de uitslag van tools/ios/camera-selftest.sh (SIMULATIE met nep-camera en gerenderde video).
//   node tools/ios/camera-selftest-check.mjs <console-log> <grondwaarheid.json> <meting.txt> <naam>
// Faalt (exit 1) als de keten of het herstel niet werkt; geheugen en processortijd gaan als indicatie in het verslag.
import { readFileSync, appendFileSync, existsSync } from 'node:fs';

const [logFile, truthFile, samplesFile, name = 'simulator'] = process.argv.slice(2);
const log = readFileSync(logFile, 'utf8');
const m = log.match(/OKKIE-CAMERA-SELFTEST (\{.*\})/);
const fail = msg => { console.log(`::error::${name}: ${msg}`); process.exitCode = 1; };
if (!m) { fail('geen eindresultaat van de zelftest in het log'); process.exit(1); }
let out;
try { out = JSON.parse(m[1]); } catch { fail('eindresultaat onleesbaar'); process.exit(1); }
const truth = JSON.parse(readFileSync(truthFile, 'utf8')).beurten.flat().map(d => d.code);

// Geheugen en processor: regels "pid MB cpu naam", blokken gescheiden door "--".
const blocks = existsSync(samplesFile) ? readFileSync(samplesFile, 'utf8').split('--').map(b => b.trim().split('\n').filter(Boolean).map(l => l.split(' '))) : [];
const per = {};
for (const b of blocks) for (const [, mb, cpu, comm = '?'] of b) {
  const k = /WebContent/.test(comm) ? 'webproces' : 'app';
  (per[k] ||= []).push({ mb: Number(mb), cpu: Number(cpu) });
}
const stat = arr => arr?.length ? { maxMB: Math.max(...arr.map(x => x.mb)), gemCpu: +(arr.reduce((s, x) => s + x.cpu, 0) / arr.length).toFixed(1) } : null;
const meting = { app: stat(per.app), webproces: stat(per.webproces) };

const first = out.darts.slice(0, 6).map(d => d.code);
const hits = first.filter(c => truth.includes(c)).length;
const weg = out.links.findIndex(l => l.link === 'weg');
const terug = weg >= 0 && out.links.slice(weg).some(l => l.link === 'ok');
const checks = [
  ['plugin aanwezig en WebCodecs in de app', out.beschikbaar && out.webcodecs],
  ['beveiligde context (capacitor://)', out.secure],
  ['weigert een adres buiten het thuisnetwerk', out.weigertOpenbaar === true],
  ['nep-camera bereikbaar (RTSP OPTIONS)', out.probe?.ok === true],
  ['automatische kalibratie', out.kalibratie === 'automatisch'],
  ['beelden ontvangen (≥ 5 per seconde)', out.fps >= 5],
  ['pijlen herkend (≥ 3, ≥ 80% uit de video)', first.length >= 3 && hits / first.length >= 0.8],
  ['camera weg → vanzelf weer verbonden', terug],
  ['geen fouten', !out.fouten?.length],
];
for (const [t, ok] of checks) { console.log(`${ok ? '✓' : '✗'} ${t}`); if (!ok) fail(t); }
const regel = `${name}: ${out.breed}×${out.hoog}, ${out.fps} bps, ${out.darts.length} pijlen (${hits}/${first.length} eerste goed), reactietijd mediaan ${out.naBewegingMs?.mediaan ?? '?'} ms, ` +
  `app max ${meting.app?.maxMB ?? '?'} MB / ${meting.app?.gemCpu ?? '?'}% cpu, webproces max ${meting.webproces?.maxMB ?? '?'} MB / ${meting.webproces?.gemCpu ?? '?'}% cpu`;
console.log(regel);
console.log('OKKIE-CAMERA-SELFTEST-SAMENVATTING ' + JSON.stringify({ name, ...meting, fps: out.fps, darts: out.darts.map(d => d.code), links: out.links, naBewegingMs: out.naBewegingMs, ua: out.ua }));
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n### Camera-zelftest (gesimuleerd) — ${name}\n\n${checks.map(([t, ok]) => `- ${ok ? '✅' : '❌'} ${t}`).join('\n')}\n\n${regel}\n\n_${out.ua}_\n`);
}
