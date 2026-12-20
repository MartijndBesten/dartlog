#!/usr/bin/env node
// OKKIE. AutoScore — analyse van een praktijkproef (ZIP uit autoscore-proef.html, of de uitgepakte map).
//
//   node tools/autoscore/proef-analyse.mjs okkie-proef-20261221-2015.zip
//   node tools/autoscore/proef-analyse.mjs okkie-proef.zip --opnieuw        # herkenning opnieuw op de echte beelden
//   node tools/autoscore/proef-analyse.mjs okkie-proef.zip --json uit.json
//
// Geeft: uitkomst tegen de doelen, elke fout met beurt/pijl, hoe betrouwbaar de 'zekerheid' van de motor is, en welke
// vraagdrempel de minste vragen geeft bij minder dan 1 % onopgemerkte fouten. Met --opnieuw draait de huidige
// herkenning op de bewaarde beelden (vereist ffmpeg om JPEG te lezen), zodat een nieuwe versie van de motor op echte
// beelden te vergelijken is met wat er tijdens de proef gebeurde. Dit is de meetlat voor de volgende ontwikkelronde.
//
// Echte proefbestanden horen niet in de (openbare) repository: ze bevatten beelden uit iemands huis.
import { readFileSync, statSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import { leesZip, resultaten, allePijlen, uitkomst, pct } from '../../js/autoscore/proef-data.js';
import { modelFromJSON } from '../../js/autoscore/calibration.js';
import { createDetector } from '../../js/autoscore/detector.js';
import { label } from '../../js/logic.js';


export function laad(pad) {
  if (statSync(pad).isDirectory()) {
    const files = new Map();
    const walk = d => { for (const n of readdirSync(d, { withFileTypes: true })) { const p = join(d, n.name); if (n.isDirectory()) walk(p); else files.set(relative(pad, p).replace(/\\/g, '/'), new Uint8Array(readFileSync(p))); } };
    walk(pad);
    return files;
  }
  return leesZip(new Uint8Array(readFileSync(pad)));
}

// Welke vraagdrempel? Per drempel: hoe vaak vragen en hoe vaak stil fout (op de pijlen die de camera zag).
export function drempels(proef) {
  const p = allePijlen(proef).filter(x => x.werkelijk != null || x.herkend);
  const n = p.filter(x => x.werkelijk != null).length;
  const rows = [];
  for (let t = 0.5; t <= 0.951; t += 0.05) {
    let vraag = 0, stil = 0;
    for (const x of p) {
      if (!x.herkend) continue;
      const u = uitkomst(x), ask = x.herkend.confidence < t;
      if (ask) vraag++; else if (u === 'fout' || u === 'spook') stil++;
    }
    const gemist = p.filter(x => !x.herkend && x.werkelijk != null).length;
    rows.push({ drempel: +t.toFixed(2), handmatig: n ? (vraag + gemist) / n : 0, stilFout: n ? stil / n : 0, vraag, stil });
  }
  const ok = rows.filter(r => r.stilFout < 0.01);
  const advies = ok.length ? ok.reduce((a, b) => (b.handmatig < a.handmatig ? b : a)) : null;
  return { rows, advies };
}

// Klopt de 'zekerheid'? Per klasse: aantal en hoe vaak de camera gelijk had.
export function betrouwbaarheid(proef) {
  const klassen = [[0, 0.5], [0.5, 0.7], [0.7, 0.8], [0.8, 0.9], [0.9, 0.95], [0.95, 1.01]];
  const p = allePijlen(proef).filter(x => x.herkend);
  return klassen.map(([a, b]) => {
    const in_ = p.filter(x => x.herkend.confidence >= a && x.herkend.confidence < b);
    const goed = in_.filter(x => uitkomst(x) === 'goed').length;
    return { klasse: `${Math.round(a * 100)}–${Math.min(100, Math.round(b * 100))} %`, aantal: in_.length, goed, fractie: in_.length ? goed / in_.length : null };
  });
}

function decodeJpeg(bytes, w, h) {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'], { input: Buffer.from(bytes), maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error('ffmpeg kon een beeld niet lezen: ' + (r.stderr || '').toString().slice(0, 200));
  if (r.stdout.length !== w * h * 4) throw new Error(`beeldgrootte klopt niet (${r.stdout.length} bytes, verwacht ${w}×${h})`);
  return new Uint8ClampedArray(r.stdout.buffer, r.stdout.byteOffset, r.stdout.length);
}

// Herkenning opnieuw op de bewaarde beelden: per beurt een verse motor, eerst het lege bord, dan de beelden in
// tijdsvolgorde (elk een paar keer: de motor wil een 'stil' beeld). Vergelijkt per beurt als verzameling (een pijl
// die live gemist werd, kan nu bij een later beeld gevonden worden).
export function opnieuw(proef, files, { decode = decodeJpeg, askBelow = proef.askBelow } = {}) {
  const uit = { beurten: 0, pijlen: 0, goed: 0, vraag: 0, stilFout: 0, gemist: 0, extra: 0, details: [] };
  for (const b of proef.beurten.filter(x => x.bevestigd)) {
    const modelJson = b.model || proef.kalibratie;
    const model = modelFromJSON(modelJson);
    if (!model || !b.leeg || !files.has(b.leeg)) continue;
    const frames = [{ naam: b.leeg, at: '' }, ...b.pijlen.filter(p => p.beeld).map(p => ({ naam: p.beeld, at: p.at })), ...b.veranderd.filter(v => v.beeld).map(v => ({ naam: v.beeld, at: v.at }))]
      .filter(f => files.has(f.naam)).sort((x, y) => (x.at < y.at ? -1 : 1));
    const det = createDetector(model);
    const found = [];
    for (const f of frames) {
      const info = proef.beeldInfo?.[f.naam];
      if (!info) continue;
      const data = decode(files.get(f.naam), info.crop.w, info.crop.h);
      // Hetzelfde beeld een paar keer, met ±1 ruis: de motor slaat precies gelijke beelden over (geen nieuw
      // camerabeeld) en wil een paar stille beelden voor hij kijkt.
      for (let k = 0; k < 4; k++) {
        const noisy = new Uint8ClampedArray(data.length), d = k % 2 ? 1 : -1;
        for (let i = 0; i < data.length; i++) noisy[i] = (i & 3) === 3 ? 255 : data[i] + d;
        for (const e of det.process({ data: noisy, width: info.crop.w, height: info.crop.h, crop: { x: info.crop.x, y: info.crop.y } }, Date.now())) if (e.type === 'dart') found.push(e);
      }
    }
    const truth = b.pijlen.map(p => p.werkelijk).filter(c => c != null);
    const rest = [...truth];
    const regels = [];
    for (const e of found) {
      const i = rest.indexOf(e.code), ask = e.confidence < askBelow;
      if (ask) uit.vraag++;
      if (i >= 0) { rest.splice(i, 1); uit.goed++; regels.push(`${label(e.code)} ✓${ask ? '?' : ''}`); }
      else { if (!ask) uit.stilFout++; uit.extra++; regels.push(`${label(e.code)} ✗${ask ? '?' : ''}`); }
    }
    uit.gemist += rest.length;
    uit.beurten++; uit.pijlen += truth.length;
    uit.details.push({ beurt: b.nr, werkelijk: truth.map(label).join(' '), opnieuw: regels.join(' '), live: b.pijlen.filter(p => p.herkend).map(p => label(p.herkend.code)).join(' ') });
  }
  return uit;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const file = args.find(a => !a.startsWith('--'));
  const opt = k => { const i = args.indexOf('--' + k); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : null; };
  if (!file) { console.error('Gebruik: node tools/autoscore/proef-analyse.mjs <proef.zip | map> [--opnieuw] [--json uit.json]'); process.exit(1); }
  const files = laad(file);
  const raw = files.get('proef.json');
  if (!raw) { console.error('Geen proef.json gevonden: is dit een exportbestand van de praktijkproef?'); process.exit(1); }
  const proef = JSON.parse(new TextDecoder().decode(raw));
  const r = resultaten(proef);
  const out = { bestand: file, gestart: proef.gestart, bron: proef.bron, resultaten: r };
  console.log(`\nOKKIE. AutoScore praktijkproef ${proef.gestart?.slice(0, 16).replace('T', ' ')} · ${r.pijlen} pijlen in ${r.beurten} beurten · ${proef.bron?.soort || '?'} ${proef.bron?.breed || '?'}×${proef.bron?.hoog || '?'} · vraagdrempel ${Math.round(proef.askBelow * 100)} %\n`);
  for (const d of r.doelen) console.log(`  ${d.ok ? '✓' : '✗'} ${d.label.padEnd(30)} ${(d.tekst || pct(d.waarde)).padEnd(18)} doel ${d.doel}${d.interval ? `   (95 %: ${pct(d.interval[0], 0)}–${pct(d.interval[1], 0)})` : ''}`);
  const t = r.tel;
  console.log(`\n  goed ${t.goed} · fout ${t.fout} · niet gezien ${t.gemist} (mis: ${t.gemistMis}) · gezien maar geen pijl ${t.spook} · zou vragen ${t.gevraagd} (juiste tussen keuzes ${t.gevraagdInKeuzes}) · analyse mediaan ${r.analyse.mediaan ?? '–'} ms, 95 % ${r.analyse.p95 ?? '–'} ms`);
  const fouten = allePijlen(proef).filter(p => uitkomst(p) !== 'goed');
  if (fouten.length) {
    console.log('\n  Niet goed (beurt.pijl  camera → werkelijk  zekerheid  opmerkingen  beeld):');
    for (const p of fouten) console.log(`   ${String(p.beurt).padStart(3)}.${p.plek}  ${(p.herkend ? label(p.herkend.code) : '—').padStart(4)} → ${(p.werkelijk == null ? 'geen' : label(p.werkelijk)).padEnd(4)}  ${p.herkend ? Math.round(p.herkend.confidence * 100) + ' %' : '    '}${p.zouVragen ? ' (vraagt)' : ''}  ${(p.herkend?.notes || []).join(', ')}  ${p.beeld || ''}`);
  }
  const bt = betrouwbaarheid(proef);
  console.log('\n  Zekerheid van de motor tegen de werkelijkheid:');
  for (const k of bt) if (k.aantal) console.log(`   ${k.klasse.padEnd(10)} ${String(k.aantal).padStart(4)} pijlen, ${pct(k.fractie, 0)} goed`);
  const dr = drempels(proef);
  console.log('\n  Vraagdrempel → handmatig / onopgemerkt fout:');
  for (const x of dr.rows) console.log(`   ${Math.round(x.drempel * 100)} %   ${pct(x.handmatig).padStart(8)}   ${pct(x.stilFout).padStart(8)}${dr.advies?.drempel === x.drempel ? '   ← minste handwerk bij < 1 % stil fout' : ''}`);
  out.betrouwbaarheid = bt; out.drempels = dr;
  if (opt('opnieuw')) {
    const o = opnieuw(proef, files);
    out.opnieuw = o;
    console.log(`\n  Huidige motor opnieuw op de bewaarde beelden: ${o.goed} van ${o.pijlen} goed (${pct(o.pijlen ? o.goed / o.pijlen : 0)}), ${o.vraag}× vragen, ${o.stilFout}× stil fout, ${o.gemist} niet gevonden, ${o.extra} extra.`);
    for (const d of o.details) console.log(`   beurt ${String(d.beurt).padStart(3)}: werkelijk ${d.werkelijk.padEnd(14)} live ${d.live.padEnd(14)} opnieuw ${d.opnieuw}`);
    console.log('   (stilstaande beelden: het uittrekken en bewegende handen worden zo niet nagespeeld)');
  }
  const j = opt('json');
  if (j && j !== true) { writeFileSync(j, JSON.stringify(out, null, 2)); console.log(`\n  Opgeslagen: ${j}`); }
  console.log('');
}
