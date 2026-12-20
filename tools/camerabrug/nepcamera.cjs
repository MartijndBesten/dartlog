'use strict';
// Nagebootste LSC Solar 2K met de toolkit (alleen voor tests): RTSP over TCP zoals tools/src/rtsp_server.c van
// Niek/lsc-solar-ip-camera het aanbiedt: OPTIONS, DESCRIBE (SDP zonder sprop-parameter-sets), SETUP met
// RTP/AVP/TCP interleaved, PLAY, GET_PARAMETER, TEARDOWN; een pad met 'sub_ch' geeft de substroom, elk ander pad de
// hoofdstroom; SPS/PPS in de stroom bij elk sleutelbeeld; grote NAL's als FU-A; hoogstens vier kijkers.
// Overgenomen uit het Thuis.-project (tests/fake-camera.cjs). Het beeld komt uit een H.264-bestand dat je opgeeft,
// bijvoorbeeld de synthetische testvideo van tools/autoscore/maak-testvideo.mjs (geen camerabeelden).
const net = require('net');
const fs = require('fs');

const MTU = 1400;

// Annex-B in NAL's splitsen en per beeld groeperen (één slice per beeld, zoals de testbestanden).
function splitsNals(buf) {
  const starts = [];
  for (let i = 0; i + 3 < buf.length; i++) {
    if (buf[i] === 0 && buf[i + 1] === 0 && (buf[i + 2] === 1 || (buf[i + 2] === 0 && buf[i + 3] === 1))) {
      const lengte = buf[i + 2] === 1 ? 3 : 4;
      starts.push({ at: i, data: i + lengte });
      i += lengte - 1;
    }
  }
  return starts.map((s, n) => buf.slice(s.data, n + 1 < starts.length ? starts[n + 1].at : buf.length));
}
function beelden(bestand) {
  const nals = splitsNals(fs.readFileSync(bestand));
  // Een beeld kan uit meerdere slices bestaan (x264 met threads, sommige camera's). Een nieuw beeld begint bij een
  // slice met first_mb_in_slice = 0 (eerste bit na de NAL-kop is 1).
  const uit = [];
  let huidig = [], heeftSlice = false;
  for (const nal of nals) {
    const type = nal[0] & 0x1f, slice = type === 1 || type === 5;
    const nieuw = (slice && (nal[1] & 0x80) && heeftSlice) || (!slice && heeftSlice && (type === 7 || type === 8 || type === 9 || type === 6));
    if (nieuw) { uit.push({ nals: huidig, sleutel: huidig.some((x) => (x[0] & 0x1f) === 5) }); huidig = []; heeftSlice = false; }
    huidig.push(nal);
    if (slice) heeftSlice = true;
  }
  if (huidig.length && heeftSlice) uit.push({ nals: huidig, sleutel: huidig.some((x) => (x[0] & 0x1f) === 5) });
  return uit;
}
// Wat de ontvanger moet terugkrijgen: per beeld Annex-B met 4-byte startcodes.
function annexB(beeld) { return Buffer.concat(beeld.nals.flatMap((n) => [Buffer.from([0, 0, 0, 1]), n])); }

function rtpPakketten(beeld, seq, tijd) {
  const uit = [];
  const kop = (marker) => {
    const h = Buffer.alloc(12);
    h[0] = 0x80; h[1] = 96 | (marker ? 0x80 : 0);
    h.writeUInt16BE(seq.n & 0xffff, 2); seq.n += 1;
    h.writeUInt32BE(tijd >>> 0, 4); h.writeUInt32BE(0x4c534332, 8);
    return h;
  };
  beeld.nals.forEach((nal, i) => {
    const laatste = i === beeld.nals.length - 1;
    if (nal.length <= MTU) { uit.push(Buffer.concat([kop(laatste), nal])); return; }
    const ind = (nal[0] & 0xe0) | 28, type = nal[0] & 0x1f;
    for (let o = 1; o < nal.length; o += MTU) {
      const eerst = o === 1, eind = o + MTU >= nal.length;
      const fu = Buffer.from([ind, (eerst ? 0x80 : 0) | (eind ? 0x40 : 0) | type]);
      uit.push(Buffer.concat([kop(laatste && eind), fu, nal.slice(o, Math.min(nal.length, o + MTU))]));
    }
  });
  return uit;
}

function maakNepCamera(opties = {}) {
  const cam = {
    port: 0, server: null, kijkers: new Set(), sockets: new Set(), verzoeken: [], teardowns: 0, verbindingen: 0,
    stil: !!opties.stil,            // verbinding aannemen maar nooit antwoorden (slapende wifi)
    stopNa: opties.stopNa || 0,     // na zoveel beelden geen beeld meer sturen (vastgelopen wifi)
    fps: opties.fps || 15,
    bronnen: { hoofd: beelden(opties.hoofd), sub: beelden(opties.sub || opties.hoofd) },
    herhaal: opties.herhaal !== false,   // aan het eind opnieuw beginnen (zoals een camera die doorloopt)
    sdpParameters: !!opties.sdpParameters,   // SPS/PPS alleen in de SDP (sprop-parameter-sets), niet in de stroom
  };
  if (cam.sdpParameters) {
    const ps = [];
    for (const naam of ['hoofd', 'sub']) for (const b of cam.bronnen[naam]) {
      for (const n of b.nals) if (((n[0] & 0x1f) === 7 || (n[0] & 0x1f) === 8) && !ps.some(x => x.equals(n))) ps.push(n);
      b.nals = b.nals.filter(n => (n[0] & 0x1f) !== 7 && (n[0] & 0x1f) !== 8);
    }
    cam.sprop = ps.map(n => n.toString('base64')).join(',');
  }

  function verwerkSocket(sock) {
    cam.verbindingen += 1;
    cam.sockets.add(sock); sock.on('close', () => cam.sockets.delete(sock));
    if (cam.stil) { sock.on('error', () => {}); sock.resume(); return; }
    if (cam.kijkers.size >= 4) { /* zoals upstream: weigeren */ }
    let rest = '', spelen = null, keuze = 'hoofd';
    const kijker = { sock, stop: () => { clearInterval(spelen); spelen = null; } };
    sock.on('error', () => {});
    sock.on('close', () => { kijker.stop(); cam.kijkers.delete(kijker); });
    sock.on('data', (d) => {
      if (d[0] === 0x24) { return; }
      rest += d.toString('latin1');
      let eind;
      while ((eind = rest.indexOf('\r\n\r\n')) >= 0) {
        const verzoek = rest.slice(0, eind); rest = rest.slice(eind + 4);
        const [regel] = verzoek.split('\r\n');
        const [methode, uri] = regel.split(' ');
        const cseq = (/CSeq:\s*(\d+)/i.exec(verzoek) || [])[1] || '0';
        cam.verzoeken.push({ methode, uri });
        if (uri && uri.indexOf('sub_ch') >= 0) { keuze = 'sub'; }
        const ok = (extra = '', body = '') => sock.write(`RTSP/1.0 200 OK\r\nCSeq: ${cseq}\r\nServer: LSC-Tuya-smolrtsp\r\n${extra}${body ? `Content-Length: ${Buffer.byteLength(body)}\r\n` : ''}\r\n${body}`);
        if (methode === 'OPTIONS' || methode === 'GET_PARAMETER') { ok('Public: OPTIONS, DESCRIBE, SETUP, PLAY, TEARDOWN, GET_PARAMETER\r\n'); }
        else if (methode === 'DESCRIBE') {
          ok('Content-Type: application/sdp\r\n', `v=0\r\no=- 0 0 IN IP4 0.0.0.0\r\ns=LSC Camera\r\nc=IN IP4 0.0.0.0\r\nt=0 0\r\na=control:*\r\nm=video 0 RTP/AVP 96\r\na=rtpmap:96 H264/90000\r\na=fmtp:96 packetization-mode=1;profile-level-id=640028${cam.sprop ? ';sprop-parameter-sets=' + cam.sprop : ''}\r\na=control:trackID=0\r\n`);
        } else if (methode === 'SETUP') {
          if (cam.kijkers.size >= 4) { sock.write(`RTSP/1.0 453 Not Enough Bandwidth\r\nCSeq: ${cseq}\r\n\r\n`); continue; }
          cam.kijkers.add(kijker);
          ok('Transport: RTP/AVP/TCP;unicast;interleaved=0-1\r\nSession: 12345678;timeout=60\r\n');
        } else if (methode === 'PLAY') {
          ok('Session: 12345678\r\n');
          const bron = cam.bronnen[keuze], seq = { n: 1000 };
          let i = 0, tijd = 0xfffff000, gestuurd = 0;              // tijdstempel loopt bewust over 2^32 heen
          kijker.stroom = keuze;
          spelen = setInterval(() => {
            if (cam.stopNa && gestuurd >= cam.stopNa) { return; }
            if (!cam.herhaal && i >= bron.length) { return; }
            for (const p of rtpPakketten(bron[i % bron.length], seq, tijd)) {
              const h = Buffer.from([0x24, 0, 0, 0]); h.writeUInt16BE(p.length, 2);
              sock.write(Buffer.concat([h, p]));
            }
            i += 1; gestuurd += 1; tijd = (tijd + Math.round(90000 / cam.fps)) >>> 0;
          }, Math.round(1000 / cam.fps));
        } else if (methode === 'TEARDOWN') { cam.teardowns += 1; ok(); kijker.stop(); }
        else { sock.write(`RTSP/1.0 501 Not Implemented\r\nCSeq: ${cseq}\r\n\r\n`); }
      }
    });
  }

  cam.start = (port) => new Promise((resolve) => {
    cam.server = net.createServer(verwerkSocket);
    cam.server.listen(port || cam.port || 0, '127.0.0.1', () => { cam.port = cam.server.address().port; resolve(cam); });
  });
  cam.stop = () => new Promise((resolve) => {
    for (const k of cam.kijkers) { k.stop(); k.sock.destroy(); }
    cam.kijkers.clear();
    for (const s of cam.sockets) { s.destroy(); }
    cam.sockets.clear();
    if (!cam.server) { resolve(); return; }
    cam.server.close(() => resolve()); cam.server = null;
  });
  cam.verwacht = (naam, n) => cam.bronnen[naam].slice(0, n).map(annexB);
  return cam;
}

module.exports = { maakNepCamera, splitsNals, beelden, annexB };

// Los starten: node tools/camerabrug/nepcamera.cjs bestand.h264 [poort] [fps]
if (require.main === module) {
  const [bestand, poort, fps] = process.argv.slice(2);
  maakNepCamera({ hoofd: bestand, fps: Number(fps) || 8 }).start(Number(poort) || 8554).then((c) => console.log(`nep-camera op rtsp://127.0.0.1:${c.port}/main_ch`));
}
