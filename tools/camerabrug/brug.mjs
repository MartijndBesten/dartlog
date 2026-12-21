#!/usr/bin/env node
// OKKIE. camerabrug — maakt het beeld van een IP-camera (RTSP, H.264) bruikbaar voor OKKIE. in de browser.
//
// Browsers kunnen geen rtsp:// afspelen. Deze kleine dienst draait op een computer in hetzelfde netwerk als de
// camera (laptop, mini-pc, Raspberry Pi), haalt het beeld op via RTSP over TCP en geeft de H.264-beelden ongewijzigd
// door aan OKKIE., dat ze in de browser zelf decodeert (WebCodecs). Geen omzetten, geen cloud, niets bewaard.
//
//   node tools/camerabrug/brug.mjs --camera 192.168.x.y            # eerste keer: adres opgeven
//   node tools/camerabrug/brug.mjs                                 # daarna: onthouden adres
//
// Opties: --camera <ip>  --poort 8787  --rtsp-poort 8554  --alleen-lokaal  --nieuwe-code
// Het camera-adres en de toegangscode staan alleen in ~/.okkie-camerabrug.json op deze computer.
//
// Routes (code = toegangscode, als ?code=… of kop X-Okkie-Code):
//   GET /brug/status   → { ok, camera: { bereikbaar, ms, reden }, stromen }
//   GET /brug/stroom?s=main|sub → doorlopende stroom: per beeld 12 bytes kop (lengte, duur ms, vlaggen; bit 0 =
//                                 sleutelbeeld) + H.264 Annex B. Begint bij het eerste sleutelbeeld.
//   GET /…             → de OKKIE-webbestanden (zelfde herkomst als de brug). Alleen de app-bestanden, niet de rest
//                        van de repository. Let op: het decoderen (WebCodecs) vraagt een beveiligde context; dat is
//                        http://localhost op deze computer zelf, niet http://<ip> vanaf een ander toestel. Zie
//                        docs/autoscore/ARCHITECTUUR.md voor de https-route naar telefoons (open vraag).
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { homedir, networkInterfaces } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { RtspSessie, peil, privéAdres } = require('./rtsp.cjs');

const VERSIE = '0.1.0';
const REPO = fileURLToPath(new URL('../..', import.meta.url));
const CONFIG = process.env.OKKIE_BRUG_CONFIG || join(homedir(), '.okkie-camerabrug.json');
const PADEN = { main: 'main_ch', sub: 'sub_ch' };
const MAX_STROMEN = 2;
// Toegestane herkomsten voor de browser (CORS). De brug zelf (zelfde herkomst) mag altijd.
const HERKOMSTEN = [/^https:\/\/app\.okkiedarts\.nl$/, /^capacitor:\/\/localhost$/, /^https?:\/\/localhost(:\d+)?$/, /^http:\/\/127\.0\.0\.1(:\d+)?$/];
// Alleen deze webbestanden worden geserveerd.
const WEB = [/^index\.html$/, /^autoscore\.html$/, /^autoscore-proef\.html$/, /^manifest\.webmanifest$/, /^js\/.+\.js$/, /^css\/.+\.css$/, /^icons\/[^/]+\.(svg|png|ico)$/, /^uitleg\//];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

function args(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2), v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    o[k] = v;
  }
  return o;
}

export async function laadConfig(pad = CONFIG) {
  try { return JSON.parse(await readFile(pad, 'utf8')); } catch { return {}; }
}

function nieuweCode() {
  // 12 tekens zonder verwarrende letters; eenvoudig over te typen.
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789', b = randomBytes(12);
  return Array.from(b, x => abc[x % abc.length]).join('').replace(/(.{4})(?=.)/g, '$1-');
}

function gelijk(a, b) {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length === y.length && timingSafeEqual(x, y);
}

// Maakt de brug; geeft { server, poort, stop } terug. Ook gebruikt door de tests (met naar: nep-camera).
export function maakBrug({ camera, code, rtspPoort = 8554, naar = null, log = () => {}, web = true } = {}) {
  if (!privéAdres(camera)) throw new Error('Geef het adres van de camera in je thuisnetwerk op (bijv. 192.168.x.y).');
  const actief = new Set();
  const stand = { gestart: 0, laatsteBeeld: 0, laatsteFout: null };

  function cors(req, res) {
    const o = req.headers.origin;
    if (o && HERKOMSTEN.some(r => r.test(o))) {
      res.setHeader('Access-Control-Allow-Origin', o);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'X-Okkie-Code');
      res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
      // Chrome: een openbare site (https://app.okkiedarts.nl) die een adres in het thuisnetwerk vraagt.
      if (req.headers['access-control-request-private-network']) res.setHeader('Access-Control-Allow-Private-Network', 'true');
    }
  }
  function json(res, status, data) {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
  }

  function stroom(req, res, s) {
    const pad = PADEN[s] || PADEN.main;
    if (actief.size >= MAX_STROMEN) [...actief][0].stop('te veel kijkers');
    let gestuurd = false, vorige = null, beelden = 0;
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    const a = {};
    const sessie = RtspSessie(camera, pad, rtspPoort, (buf, tijd, sleutel) => {
      if (!gestuurd && !sleutel) return;             // pas beginnen bij een sleutelbeeld (met SPS/PPS)
      gestuurd = true; beelden++; stand.laatsteBeeld = Date.now();
      let duur = vorige === null ? 0 : Math.round(((tijd - vorige) >>> 0) / 90);
      vorige = tijd;
      if (duur > 2000) duur = 0;
      // Loopt de browser achter, dan beelden laten vallen tot het volgende sleutelbeeld.
      if ((res.writableLength || 0) > 2 * 1024 * 1024) { gestuurd = false; return; }
      const kop = Buffer.alloc(12);
      kop.writeUInt32BE(buf.length, 0); kop.writeUInt32BE(duur, 4); kop.writeUInt32BE(sleutel ? 1 : 0, 8);
      res.write(Buffer.concat([kop, buf]));
    }, reden => {
      if (reden !== 'gestopt') stand.laatsteFout = reden;
      log(`stroom ${pad}: ${reden} na ${beelden} beelden`);
      actief.delete(a);
      try { res.end(); } catch {}
    }, { naar });
    a.stop = () => sessie.stop();
    actief.add(a); stand.gestart++;
    req.on('close', () => sessie.stop());
  }

  async function bestand(req, res, path) {
    const rel = normalize(path === '/' ? 'index.html' : path).replace(/^[/\\]+/, '').replace(/\\/g, '/');
    if (rel.startsWith('..') || !WEB.some(r => r.test(rel))) { res.writeHead(404); return res.end('Niet gevonden'); }
    try {
      const body = await readFile(join(REPO, rel));
      res.writeHead(200, { 'Content-Type': TYPES[extname(rel)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(body);
    } catch { res.writeHead(404); res.end('Niet gevonden'); }
  }

  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://brug');
    cors(req, res);
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    if (req.method !== 'GET') { res.writeHead(405); return res.end(); }
    if (url.pathname.startsWith('/brug/')) {
      if (!gelijk(url.searchParams.get('code') || req.headers['x-okkie-code'], code)) return json(res, 401, { ok: false, reden: 'Verkeerde of ontbrekende toegangscode.' });
      if (url.pathname === '/brug/status') {
        return peil(camera, rtspPoort, r => json(res, 200, { ok: true, versie: VERSIE, camera: { bereikbaar: r.ok, ms: r.ms, reden: r.reden || null }, stromen: actief.size, laatsteBeeld: stand.laatsteBeeld, laatsteFout: stand.laatsteFout }), 4000, naar);
      }
      if (url.pathname === '/brug/stroom') return stroom(req, res, url.searchParams.get('s'));
      return json(res, 404, { ok: false });
    }
    if (web) return bestand(req, res, decodeURIComponent(url.pathname));
    res.writeHead(404); res.end();
  });
  return {
    server,
    listen: (poort, host) => new Promise(r => server.listen(poort, host, () => r(server.address().port))),
    stop: () => new Promise(r => { for (const a of actief) a.stop(); server.close(() => r()); }),
    stand,
  };
}

function lanAdressen() {
  const uit = [];
  for (const lijst of Object.values(networkInterfaces())) for (const n of lijst || []) if (n.family === 'IPv4' && !n.internal) uit.push(n.address);
  return uit;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const a = args(process.argv.slice(2));
  const cfg = await laadConfig();
  if (a.camera && a.camera !== true) cfg.camera = a.camera;
  if (!cfg.code || a['nieuwe-code']) cfg.code = nieuweCode();
  if (!cfg.camera) {
    console.error('Geef de camera op: node tools/camerabrug/brug.mjs --camera 192.168.x.y');
    process.exit(1);
  }
  await writeFile(CONFIG, JSON.stringify(cfg, null, 2), { mode: 0o600 });
  const poort = Number(a.poort || cfg.poort || 8787);
  const host = a['alleen-lokaal'] ? '127.0.0.1' : '0.0.0.0';
  const brug = maakBrug({ camera: cfg.camera, code: cfg.code, rtspPoort: Number(a['rtsp-poort'] || 8554), log: m => console.log(new Date().toISOString().slice(11, 19), m) });
  await brug.listen(poort, host);
  console.log(`OKKIE. camerabrug ${VERSIE}`);
  console.log(`Toegangscode: ${cfg.code}`);
  console.log(`Op deze computer:  http://localhost:${poort}/autoscore.html`);
  if (host !== '127.0.0.1') for (const ip of lanAdressen()) console.log(`In het netwerk:    http://${ip}:${poort}/autoscore.html`);
  peil(cfg.camera, Number(a['rtsp-poort'] || 8554), r => console.log(r.ok ? `Camera bereikbaar (${r.ms} ms).` : `Camera niet bereikbaar: ${r.reden}.`));
}
