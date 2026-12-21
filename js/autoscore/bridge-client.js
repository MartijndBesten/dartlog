// OKKIE. AutoScore — IP-camera via de camerabrug (tools/camerabrug). De brug stuurt H.264-beelden ongewijzigd door;
// de browser decodeert ze zelf met WebCodecs (Chrome/Edge 94+, Safari 16.4+, Firefox 130+). Geeft dezelfde vorm
// als een toestelcamera (sources.js): drawable(), width, height, frameId(), stop().
//
// Netwerkgrenzen (belangrijk):
// - Vanaf https://app.okkiedarts.nl mag de browser geen http-adres in het thuisnetwerk ophalen (gemengde inhoud),
//   behalve http://localhost. Werkt dus: OKKIE op de computer waar de brug draait, OKKIE geopend vanaf de brug zelf
//   (http://<computer>:8787/), en later de apps. Zie docs/autoscore/ARCHITECTUUR.md.
// - Valt het netwerk weg, dan verbindt de client vanzelf opnieuw (1, 2, 4… tot 10 s).

export function codecFromSps(sps) {
  const h = b => b.toString(16).padStart(2, '0');
  return 'avc1.' + h(sps[1]) + h(sps[2]) + h(sps[3]);
}

// Annex B → losse NAL's (zonder startcode).
export function splitNals(u8) {
  const out = [];
  let start = -1;
  for (let i = 0; i + 2 < u8.length; i++) {
    if (u8[i] === 0 && u8[i + 1] === 0 && (u8[i + 2] === 1 || (u8[i + 2] === 0 && u8[i + 3] === 1))) {
      if (start >= 0) out.push(u8.subarray(start, i));
      i += u8[i + 2] === 1 ? 2 : 3;
      start = i + 1;
    }
  }
  if (start >= 0 && start < u8.length) out.push(u8.subarray(start));
  return out;
}

// Leest de doorlopende stroom van de brug: per beeld 12 bytes kop + data. Roept onUnit({ data, duration, key }).
export function createUnitParser(onUnit) {
  let buf = new Uint8Array(0);
  return chunk => {
    const n = new Uint8Array(buf.length + chunk.length); n.set(buf); n.set(chunk, buf.length); buf = n;
    let o = 0;
    while (buf.length - o >= 12) {
      const dv = new DataView(buf.buffer, buf.byteOffset + o, 12);
      const len = dv.getUint32(0), dur = dv.getUint32(4), flags = dv.getUint32(8);
      if (len > 8 * 1024 * 1024) throw new Error('ongeldige stroom');
      if (buf.length - o - 12 < len) break;
      onUnit({ data: buf.slice(o + 12, o + 12 + len), duration: dur, key: !!(flags & 1) });
      o += 12 + len;
    }
    buf = buf.slice(o);
  };
}

// refresh(): optioneel, vóór elke nieuwe verbinding na een onderbreking; geeft { url, token } (de iPhone-app kan na de
// achtergrond een ander adres of een andere poort krijgen, zie app-camera.js).
export async function openBridgeCamera({ url, token, stream = 'main' }, { onStatus = () => {}, fetchImpl = globalThis.fetch, firstFrameMs = 15000, stallMs = 6000, retryMs = 1000, refresh = null } = {}) {
  if (!url) throw new Error('Vul het adres van de camerabrug in.');
  // WebCodecs bestaat alleen in een beveiligde context (https of localhost). Een pagina via http://<ip-van-de-brug>
  // op een telefoon is dat niet: open OKKIE. dan op de computer van de brug zelf (http://localhost:8787).
  if (globalThis.isSecureContext === false) throw new Error('Het camerabeeld van de brug werkt alleen via https of op de computer van de brug zelf (http://localhost:8787). Op een telefoon: gebruik de camera van de telefoon.');
  if (typeof VideoDecoder === 'undefined') throw new Error('Deze browser kan het camerabeeld niet zelf decoderen (WebCodecs ontbreekt). Gebruik een recente Chrome, Edge of Safari.');
  let base = url.replace(/\/+$/, '');
  let q = `code=${encodeURIComponent(token || '')}`;
  // Eerst de status: geeft een duidelijke melding bij een verkeerde code of een slapende camera.
  let st;
  try { st = await (await fetchImpl(`${base}/brug/status?${q}`, { cache: 'no-store' })).json(); }
  catch { throw new Error(location.protocol === 'https:' && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(base) ? 'De browser blokkeert een http-adres vanaf deze https-pagina. Open OKKIE via de brug zelf of op de computer met de brug (zie uitleg).' : 'De camerabrug is niet bereikbaar. Draait hij, en klopt het adres?'); }
  if (!st.ok) throw new Error(st.reden || 'De camerabrug weigert de verbinding.');
  if (!st.camera.bereikbaar) onStatus({ level: 'warn', text: `Brug bereikbaar, camera nog niet (${st.camera.reden}). Even geduld…` });

  let latest = null, frames = 0, width = 0, height = 0, stopped = false, decoder = null, configured = null, needKey = true, ts = 0;
  let lastFrameAt = 0, retry = 0, ctrl = null, stall = 0;
  let resolveFirst, rejectFirst;
  const first = new Promise((res, rej) => { resolveFirst = res; rejectFirst = rej; });

  function newDecoder() {
    decoder?.close?.();
    decoder = new VideoDecoder({
      output: f => {
        latest?.close(); latest = f; frames++; lastFrameAt = performance.now();
        width = f.displayWidth; height = f.displayHeight;
        if (frames === 1) resolveFirst();
      },
      error: e => { onStatus({ level: 'warn', text: 'Decoderfout, opnieuw beginnen bij het volgende sleutelbeeld.' }); configured = null; needKey = true; newDecoder(); },
    });
  }
  newDecoder();

  async function configure(unit) {
    const sps = splitNals(unit.data).find(n => (n[0] & 0x1f) === 7);
    if (!sps) return false;
    const codec = codecFromSps(sps);
    if (configured === codec) return true;
    const cfg = { codec, optimizeForLatency: true, hardwareAcceleration: 'no-preference' };
    const sup = await VideoDecoder.isConfigSupported(cfg).catch(() => ({ supported: false }));
    if (!sup.supported) { rejectFirst(new Error(`Deze browser kan ${codec} (H.264) niet decoderen.`)); return false; }
    decoder.configure(cfg); configured = codec;
    return true;
  }

  const pending = [];
  let pumping = false;
  async function pump() {
    if (pumping) return; pumping = true;
    while (pending.length) {
      const u = pending.shift();
      if (needKey && !u.key) continue;
      if (u.key && !(await configure(u))) continue;
      if (decoder.state !== 'configured') continue;
      // Loopt de decoder achter, dan tot het volgende sleutelbeeld overslaan (liever actueel dan alles).
      if (decoder.decodeQueueSize > 4 && !u.key) { needKey = true; continue; }
      needKey = false;
      ts += (u.duration || 66) * 1000;
      try { decoder.decode(new EncodedVideoChunk({ type: u.key ? 'key' : 'delta', timestamp: ts, data: u.data })); }
      catch { needKey = true; }
    }
    pumping = false;
  }

  async function connect() {
    for (let attempt = 0; !stopped; attempt++) {
      ctrl = new AbortController();
      try {
        if (attempt > 0 && refresh) {
          const r = await refresh();
          if (stopped) return;
          if (r?.url) { base = r.url.replace(/\/+$/, ''); q = `code=${encodeURIComponent(r.token || '')}`; }
        }
        const res = await fetchImpl(`${base}/brug/stroom?s=${stream}&${q}`, { signal: ctrl.signal, cache: 'no-store' });
        if (!res.ok || !res.body) throw new Error('stroom ' + res.status);
        needKey = true;
        let got = false, lastData = performance.now();
        // Wifi weg zonder dat de verbinding sluit: dan komt er gewoon niets meer. Na stallMs zelf afbreken.
        clearInterval(stall);
        stall = setInterval(() => { if (performance.now() - lastData > stallMs) ctrl.abort(); }, 1000);
        const parse = createUnitParser(u => {
          if (!got) { got = true; retry = 0; onStatus({ level: 'ok', text: 'Verbonden met de camera.', link: 'ok' }); }
          pending.push(u); pump();
        });
        const reader = res.body.getReader();
        for (;;) {
          const { value, done } = await reader.read();
          if (done || stopped) break;
          lastData = performance.now();
          parse(value);
        }
      } catch (e) {
        if (stopped) { clearInterval(stall); return; }
      }
      clearInterval(stall);
      if (stopped) return;
      retry = Math.min(retry + 1, 4);
      const wait = Math.min(10000, retryMs * 2 ** (retry - 1));
      onStatus({ level: 'warn', text: `Verbinding met de camera weg. Opnieuw verbinden over ${Math.round(wait / 1000)} s…`, link: 'weg' });
      await new Promise(r => setTimeout(r, wait));
    }
  }
  connect();
  const timeout = setTimeout(() => rejectFirst(new Error('Geen beeld van de camera binnen 15 seconden. Slaapt de camera? Hangt hij aan USB-stroom?')), firstFrameMs);
  const stop = () => { stopped = true; clearInterval(stall); ctrl?.abort(); latest?.close(); latest = null; try { decoder.close(); } catch {} };
  // Geen eerste beeld: alles netjes stoppen (anders blijft de verbindingslus op de achtergrond doorlopen).
  try { await first; } catch (e) { stop(); throw e; } finally { clearTimeout(timeout); }

  return {
    kind: 'brug',
    label: 'IP-camera (' + (stream === 'sub' ? 'substroom' : 'hoofdbeeld') + ')',
    get width() { return width; },
    get height() { return height; },
    drawable() { return latest; },
    frameId() { return frames; },
    // Beeld ouder dan 3 s: verbinding hapert.
    get live() { return performance.now() - lastFrameAt < 3000; },
    get lastFrameAge() { return performance.now() - lastFrameAt; },
    stop,
  };
}
