// OKKIE. AutoScore — praktijkproef: gegevens, uitkomsten, doelen en export. Geen DOM: ook gebruikt door
// tools/autoscore/proef-analyse.mjs en de unittests.
//
// Eén proef = een aantal beurten met per pijl wat de camera zag en wat het werkelijk was (door de speler na elke
// beurt bevestigd of verbeterd). Daaruit volgen de ontwikkeldoelen:
//   herkend      ≥ 98 %  pijlen die de camera zelf goed had (ook als OKKIE er in de app om zou vragen)
//   handmatig    <  5 %  pijlen waar de speler iets voor moet doen: OKKIE vraagt (onder de vraagdrempel) of zag
//                        de pijl niet (zelf invoeren of 'mis' bevestigen)
//   stilFout     <  1 %  fout ingevoerd zonder dat OKKIE het vraagt (verkeerde score of een pijl die er niet was)
//   verwijderen  ≥ 98 %  beurten waarin het uittrekken vanzelf werd gezien, en geen vals 'uitgetrokken'
//   vertraging           mediaan < 1 s en 95 % < 2 s, van eerste beweging tot score
//   netwerk              elke onderbreking vanzelf hersteld
import { points } from '../logic.js';

export const DOELEN = { herkend: 0.98, handmatig: 0.05, stilFout: 0.01, verwijderen: 0.98, mediaanMs: 1000, p95Ms: 2000 };

export function nieuweProef({ doel = 100, askBelow = 0.8, bron = null, kalibratie = null, beelden = true, nu = new Date() } = {}) {
  return { app: 'OKKIE. AutoScore praktijkproef', v: 1, id: 'p' + nu.getTime().toString(36), gestart: nu.toISOString(), afgerond: null, doel, askBelow, beelden, bron, kalibratie, beurten: [], netwerk: [], notities: [] };
}

export function nieuweBeurt(proef, nu = new Date()) {
  const b = { nr: proef.beurten.length + 1, start: nu.toISOString(), eind: null, bevestigd: false, verwijderd: null, valsVerwijderd: 0, leeg: null, veranderd: [], pijlen: [] };
  proef.beurten.push(b);
  return b;
}

// Eén herkende pijl uit de sessie (event + meta met tijden).
export function herkendePijl(ev, meta = {}, askBelow = 0.8) {
  return {
    herkend: { code: ev.code, confidence: ev.confidence, alternatives: ev.alternatives || [], notes: ev.notes || [], sigma: ev.sigma ?? null, wire: ev.wire ?? null, tip: ev.tip || null, image: ev.image || null },
    zouVragen: ev.confidence < askBelow,
    tijd: { naBeweging: meta.naBeweging ?? null, analyse: ev.ms ?? null, beeldLeeftijd: meta.beeldLeeftijd ?? null },
    werkelijk: ev.code,       // standaard: wat de camera zag; de speler verbetert dit bij de bevestiging
    gecorrigeerd: false,
    beeld: null,
    at: meta.at || new Date().toISOString(),
  };
}

// Een pijl die de camera niet zag (de speler voegt hem toe bij de bevestiging).
export function gemistePijl(code) {
  return { herkend: null, zouVragen: false, tijd: null, werkelijk: code, gecorrigeerd: true, beeld: null, at: new Date().toISOString() };
}

// goed | fout | spook (herkend, maar er was geen pijl) | gemist (niet herkend)
export function uitkomst(p) {
  if (!p.herkend) return p.werkelijk == null ? null : 'gemist';
  if (p.werkelijk == null) return 'spook';
  return p.herkend.code === p.werkelijk ? 'goed' : 'fout';
}

// Stond het juiste antwoord tussen de keuzes die OKKIE in de app zou tonen? (dan is het één tik)
export function inKeuzes(p) {
  if (!p.herkend || p.werkelijk == null) return false;
  return [p.herkend.code, ...(p.herkend.alternatives || []), 'M'].includes(p.werkelijk);
}

export function allePijlen(proef, alleenBevestigd = true) {
  const out = [];
  for (const b of proef.beurten) {
    if (alleenBevestigd && !b.bevestigd) continue;
    b.pijlen.forEach((p, i) => out.push({ ...p, beurt: b.nr, plek: i + 1 }));
  }
  return out;
}

export function geworpen(proef) {
  return allePijlen(proef, false).filter(p => p.werkelijk != null).length;
}

// Wilson-interval (95 %) voor een fractie: eerlijk bij kleine aantallen (bij 100 pijlen is 0 fouten nog geen 0 %).
export function wilson(k, n, z = 1.96) {
  if (!n) return [0, 1];
  const p = k / n, d = 1 + (z * z) / n, c = p + (z * z) / (2 * n), r = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (c - r) / d), Math.min(1, (c + r) / d)];
}

function kwantiel(arr, q) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b), i = (s.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return Math.round(s[lo] + (s[hi] - s[lo]) * (i - lo));
}

export function resultaten(proef) {
  const pijlen = allePijlen(proef);
  const echt = pijlen.filter(p => p.werkelijk != null);
  const n = echt.length;
  const tel = { goed: 0, fout: 0, spook: 0, gemist: 0, gevraagd: 0, gevraagdGoed: 0, gevraagdInKeuzes: 0, autoGoed: 0, stilFout: 0, gemistMis: 0, gecorrigeerd: 0 };
  for (const p of pijlen) {
    const u = uitkomst(p);
    if (u) tel[u]++;
    if (p.gecorrigeerd) tel.gecorrigeerd++;
    if (p.herkend && p.zouVragen) { tel.gevraagd++; if (u === 'goed') tel.gevraagdGoed++; if (inKeuzes(p)) tel.gevraagdInKeuzes++; }
    if (p.herkend && !p.zouVragen && u === 'goed') tel.autoGoed++;
    if (p.herkend && !p.zouVragen && (u === 'fout' || u === 'spook')) tel.stilFout++;
    if (u === 'gemist' && p.werkelijk === 'M') tel.gemistMis++;
  }
  const handmatig = tel.gevraagd + tel.gemist;
  const beurten = proef.beurten.filter(b => b.bevestigd);
  const metPijl = beurten.filter(b => b.pijlen.some(p => p.herkend));
  const verwijderdAuto = metPijl.filter(b => b.verwijderd === 'auto' || b.verwijderd === 'na-knop').length;
  const vals = beurten.reduce((s, b) => s + (b.valsVerwijderd || 0), 0);
  const tijden = pijlen.filter(p => p.herkend && p.tijd?.naBeweging != null).map(p => p.tijd.naBeweging);
  const analyse = pijlen.filter(p => p.herkend && p.tijd?.analyse != null).map(p => p.tijd.analyse);
  const net = proef.netwerk || [];
  const netHersteld = net.filter(x => x.terug).length;
  const r = {
    pijlen: n, beurten: beurten.length, tel, handmatig,
    herkend: n ? tel.goed / n : 0,
    zonderHulp: n ? tel.autoGoed / n : 0,
    handmatigFrac: n ? handmatig / n : 0,
    stilFoutFrac: n ? tel.stilFout / n : 0,
    verwijderen: metPijl.length ? verwijderdAuto / metPijl.length : null,
    valsVerwijderd: vals,
    tijd: { mediaan: kwantiel(tijden, 0.5), p95: kwantiel(tijden, 0.95), max: tijden.length ? Math.max(...tijden) : null },
    analyse: { mediaan: kwantiel(analyse, 0.5), p95: kwantiel(analyse, 0.95) },
    netwerk: { onderbrekingen: net.length, hersteld: netHersteld, langsteMs: net.reduce((m, x) => Math.max(m, x.terug ? Date.parse(x.terug) - Date.parse(x.weg) : 0), 0) },
    interval: { herkend: wilson(tel.goed, n), handmatig: wilson(handmatig, n), stilFout: wilson(tel.stilFout, n) },
  };
  r.doelen = [
    { id: 'herkend', label: 'Correct herkend', waarde: r.herkend, doel: '≥ 98 %', ok: n > 0 && r.herkend >= DOELEN.herkend, interval: r.interval.herkend },
    { id: 'handmatig', label: 'Handmatige bevestigingen', waarde: r.handmatigFrac, doel: '< 5 %', ok: n > 0 && r.handmatigFrac < DOELEN.handmatig, interval: r.interval.handmatig },
    { id: 'stilFout', label: 'Onopgemerkt fout', waarde: r.stilFoutFrac, doel: '< 1 %', ok: n > 0 && r.stilFoutFrac < DOELEN.stilFout, interval: r.interval.stilFout },
    { id: 'verwijderen', label: 'Uittrekken vanzelf gezien', waarde: r.verwijderen, doel: '≥ 98 %, geen vals alarm', ok: r.verwijderen != null && r.verwijderen >= DOELEN.verwijderen && vals === 0 },
    { id: 'tijd', label: 'Vertraging (mediaan / 95 %)', waarde: r.tijd.mediaan, doel: '< 1 s / < 2 s', ok: r.tijd.mediaan != null && r.tijd.mediaan < DOELEN.mediaanMs && r.tijd.p95 < DOELEN.p95Ms, tekst: r.tijd.mediaan == null ? "–" : `${sec(r.tijd.mediaan)} / ${sec(r.tijd.p95)}` },
    { id: 'netwerk', label: 'Herstel na netwerkuitval', waarde: net.length ? netHersteld / net.length : null, doel: 'altijd vanzelf', ok: net.length === netHersteld, tekst: net.length ? `${netHersteld} van ${net.length} vanzelf` : 'geen uitval' },
  ];
  return r;
}

const sec = ms => (ms / 1000).toFixed(2).replace('.', ',') + ' s';
export function pct(x, d = 1) { return x == null ? '–' : (x * 100).toFixed(d).replace('.', ',') + ' %'; }

// Eén regel per pijl, puntkomma-gescheiden (opent direct goed in een Nederlandse spreadsheet).
export function naarCSV(proef) {
  const kop = ['beurt', 'pijl', 'herkend', 'werkelijk', 'uitkomst', 'betrouwbaarheid', 'zou_vragen', 'juiste_in_keuzes', 'alternatieven', 'opmerkingen', 'na_beweging_ms', 'analyse_ms', 'beeld_leeftijd_ms', 'punten_herkend', 'punten_werkelijk', 'beeld'];
  const rij = [kop.join(';')];
  for (const p of allePijlen(proef)) {
    const h = p.herkend;
    rij.push([p.beurt, p.plek, h?.code ?? '', p.werkelijk ?? '', uitkomst(p) ?? '', h ? h.confidence.toFixed(3).replace('.', ',') : '', h ? (p.zouVragen ? 'ja' : 'nee') : '', h ? (inKeuzes(p) ? 'ja' : 'nee') : '', (h?.alternatives || []).join(' '), (h?.notes || []).join(' '), p.tijd?.naBeweging ?? '', p.tijd?.analyse ?? '', p.tijd?.beeldLeeftijd != null ? Math.round(p.tijd.beeldLeeftijd) : '', h ? points(h.code) : '', p.werkelijk != null ? points(p.werkelijk) : '', p.beeld ?? ''].join(';'));
  }
  return rij.join('\n') + '\n';
}

// ---------- ZIP (alleen opslaan, geen compressie: JPEG's worden toch niet kleiner) ----------
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

// files: [{ name, data: Uint8Array | string }] → Uint8Array
export function maakZip(files, datum = new Date()) {
  const enc = new TextEncoder();
  const dosT = ((datum.getHours() << 11) | (datum.getMinutes() << 5) | (datum.getSeconds() >> 1)) & 0xffff;
  const dosD = (((datum.getFullYear() - 1980) << 9) | ((datum.getMonth() + 1) << 5) | datum.getDate()) & 0xffff;
  const parts = [], central = [];
  let off = 0;
  for (const f of files) {
    const name = enc.encode(f.name), data = typeof f.data === 'string' ? enc.encode(f.data) : f.data, crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint16(10, dosT, true); h.setUint16(12, dosD, true); h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true);
    h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
    parts.push(new Uint8Array(h.buffer), name, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
    c.setUint16(12, dosT, true); c.setUint16(14, dosD, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
    c.setUint16(28, name.length, true); c.setUint32(42, off, true);
    central.push(new Uint8Array(c.buffer), name);
    off += 30 + name.length + data.length;
  }
  const cdSize = central.reduce((s, x) => s + x.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cdSize, true); e.setUint32(16, off, true);
  const all = [...parts, ...central, new Uint8Array(e.buffer)];
  const out = new Uint8Array(all.reduce((s, x) => s + x.length, 0));
  let o = 0; for (const x of all) { out.set(x, o); o += x.length; }
  return out;
}

// Leest een ZIP zonder compressie (zoals maakZip maakt). Geeft Map(name → Uint8Array).
export function leesZip(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), dec = new TextDecoder();
  let e = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('Geen geldig ZIP-bestand');
  const count = dv.getUint16(e + 10, true);
  let p = dv.getUint32(e + 16, true);
  const out = new Map();
  for (let k = 0; k < count; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('Beschadigd ZIP-bestand');
    const method = dv.getUint16(p + 10, true), size = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nl));
    if (method !== 0) throw new Error(`${name}: gecomprimeerd ZIP-bestand; gebruik het originele exportbestand`);
    const lnl = dv.getUint16(lo + 26, true), lxl = dv.getUint16(lo + 28, true), start = lo + 30 + lnl + lxl;
    out.set(name, u8.subarray(start, start + size));
    p += 46 + nl + xl + cl;
  }
  return out;
}

// Gegevens voor de export: zonder adressen of toegangscodes (die horen alleen op dit toestel).
export function exportGegevens(proef) {
  const kopie = JSON.parse(JSON.stringify(proef));
  if (kopie.bron) { delete kopie.bron.url; delete kopie.bron.token; delete kopie.bron.deviceId; delete kopie.bron.host; }
  kopie.samenvatting = resultaten(proef);
  return kopie;
}
