// OKKIE. camerabrug — RTSP-client voor IP-camera's (H.264 over TCP, RTP interleaved).
// Overgenomen uit het Thuis.-project van dezelfde eigenaar (app/service/camera.js), daar getest met de LSC Smart
// Connect Solar 2K met de open toolkit van Niek/lsc-solar-ip-camera. Ongewijzigd in werking; alleen de
// HTTP-routes van Thuis. zijn weggelaten (die staan in brug.mjs).
//
// RtspSessie(ip, pad, poort, opEenheid(buf, rtpTijd, sleutel), opEinde(reden), opties) → { stop() }
//   levert per beeld één H.264-toegangseenheid in Annex B (met startcodes). SPS/PPS zitten meestal in de stroom;
//   staan ze alleen in de SDP (sprop-parameter-sets), dan worden ze vóór elk sleutelbeeld gezet.
// peil(ip, poort, klaar({ ok, reden, ms }), ms) → bereikbaarheid via OPTIONS.
// privéAdres(ip) → alleen 10/8, 172.16/12 en 192.168/16 (de brug is geen doorgeefluik naar internet).
'use strict';
var net = require('net');

var RTSP_POORT = 8554;
var PADEN = { hoofd: 'main_ch', sub: 'sub_ch' };
var MAX_STROMEN = 2;
var VERBIND_MS = 4000;        // TCP-verbinding: een slapende camera antwoordt niet
var ANTWOORD_MS = 5000;       // per RTSP-antwoord
var STIL_MS = 8000;           // geen beeld meer: verbinding sluiten, het startscherm verbindt opnieuw
var LEVEN_MS = 20000;         // GET_PARAMETER als teken van leven (upstream antwoordt daarop tijdens PLAY)
var MAX_EENHEID = 4 * 1024 * 1024; // één beeld groter dan dit is geen camerabeeld
var KOP = 12;                 // per beeld naar het startscherm: lengte, duur (ms), vlaggen

function privéAdres(ip) {
  var m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(ip || ''));
  if (!m) { return false; }
  var d = m.slice(1).map(Number);
  if (d.some(function (x) { return x > 255; })) { return false; }
  if (d[0] === 10) { return true; }
  if (d[0] === 172 && d[1] >= 16 && d[1] <= 31) { return true; }
  if (d[0] === 192 && d[1] === 168) { return true; }
  return false;
}

// Eén RTSP-sessie over TCP (RTP 'interleaved'), alleen video, H.264. Roept opEenheid(buffer, rtpTijd, sleutel) aan
// met één volledig beeld in Annex-B (startcodes), en opEinde(reden) precies één keer.
function RtspSessie(ip, pad, poort, opEenheid, opEinde, opties) {
  opties = opties || {};
  var basis = 'rtsp://' + ip + ':' + poort + '/' + pad;
  var sock = null, cseq = 0, wacht = null, rest = Buffer.alloc(0), speelt = false, sessie = null;
  var klaar = false, antwoordTimer = null, stilTimer = null, levenTimer = null, verbindTimer = null;
  var stukken = [], eenheidTijd = null, eenheidGrootte = 0, sleutel = false, fu = null, heeftSps = false, heeftIdr = false, parameters = [];
  var START = Buffer.from([0, 0, 0, 1]);

  function einde(reden) {
    if (klaar) { return; }
    klaar = true;
    clearTimeout(antwoordTimer); clearTimeout(stilTimer); clearInterval(levenTimer); clearTimeout(verbindTimer);
    if (sock) {
      try { if (speelt && sessie) { sock.write('TEARDOWN ' + basis + ' RTSP/1.0\r\nCSeq: ' + (++cseq) + '\r\nSession: ' + sessie + '\r\n\r\n'); } } catch (e) { /* al dicht */ }
      sock.destroy(); sock = null;
    }
    opEinde(reden);
  }
  function stuur(methode, extra, opAntwoord) {
    cseq += 1;
    wacht = { cseq: cseq, methode: methode, klaar: opAntwoord };
    sock.write(methode + ' ' + basis + ' RTSP/1.0\r\nCSeq: ' + cseq + '\r\nUser-Agent: OKKIE-camerabrug\r\n' + (extra || '') + '\r\n');
    clearTimeout(antwoordTimer);
    antwoordTimer = setTimeout(function () { einde('geen antwoord op ' + methode); }, opties.antwoordMs || ANTWOORD_MS);
  }
  function stil() {
    clearTimeout(stilTimer);
    stilTimer = setTimeout(function () { einde('geen beeld'); }, opties.stilMs || STIL_MS);
  }

  // Beeld afronden: alles met dezelfde RTP-tijd hoort bij één beeld; de markeerbit sluit het af.
  function rondAf() {
    if (stukken.length) {
      var voor = heeftIdr && !heeftSps ? parameters.flatMap(function (p) { return [START, p]; }) : [];
      var buf = Buffer.concat(voor.concat(stukken));
      opEenheid(buf, eenheidTijd, sleutel || voor.length > 0);
    }
    stukken = []; eenheidGrootte = 0; sleutel = false; heeftSps = false; heeftIdr = false; eenheidTijd = null;
  }
  function nal(data) {
    if (!data.length) { return; }
    var type = data[0] & 0x1f;
    if (type === 5 || type === 7) { sleutel = true; }
    if (type === 7) { heeftSps = true; }
    if (type === 5) { heeftIdr = true; }
    if (eenheidGrootte + data.length + 4 > MAX_EENHEID) { stukken = []; eenheidGrootte = 0; fu = null; return; }
    stukken.push(START, data); eenheidGrootte += 4 + data.length;
  }
  function rtp(pakket) {
    if (pakket.length < 12 || (pakket[0] >> 6) !== 2) { return; }
    var cc = pakket[0] & 0x0f, ext = pakket[0] & 0x10, pad = pakket[0] & 0x20, marker = pakket[1] & 0x80;
    var tijd = pakket.readUInt32BE(4), o = 12 + cc * 4, eind = pakket.length;
    if (ext) { if (eind < o + 4) { return; } o += 4 + pakket.readUInt16BE(o + 2) * 4; }
    if (pad) { eind -= pakket[eind - 1]; }
    if (o >= eind) { return; }
    if (eenheidTijd !== null && tijd !== eenheidTijd) { rondAf(); }
    eenheidTijd = tijd;
    var data = pakket.slice(o, eind), type = data[0] & 0x1f;
    if (type >= 1 && type <= 23) { nal(data); }
    else if (type === 24) {                                    // STAP-A: meerdere kleine NAL's
      for (var i = 1; i + 2 <= data.length;) {
        var n = data.readUInt16BE(i); i += 2;
        if (i + n > data.length) { break; }
        nal(data.slice(i, i + n)); i += n;
      }
    } else if (type === 28 && data.length > 2) {               // FU-A: één NAL in stukken
      var begin = data[1] & 0x80, slot = data[1] & 0x40;
      if (begin) { fu = [Buffer.from([(data[0] & 0xe0) | (data[1] & 0x1f)]), data.slice(2)]; }
      else if (fu) { fu.push(data.slice(2)); }
      if (slot && fu) { nal(Buffer.concat(fu)); fu = null; }
    }
    if (marker) { rondAf(); }
  }

  function verwerkAntwoord(tekst, inhoud) {
    var regels = tekst.split('\r\n'), status = /^RTSP\/1\.0 (\d{3})/.exec(regels[0]), kop = {};
    regels.slice(1).forEach(function (r) { var i = r.indexOf(':'); if (i > 0) { kop[r.slice(0, i).trim().toLowerCase()] = r.slice(i + 1).trim(); } });
    if (!wacht || Number(kop.cseq) !== wacht.cseq) { return; }     // antwoord op GET_PARAMETER tijdens het spelen
    clearTimeout(antwoordTimer);
    var w = wacht; wacht = null;
    if (!status || status[1] !== '200') { einde(w.methode + ' geweigerd (' + (status ? status[1] : '?') + ')'); return; }
    if (w.klaar) { w.klaar(kop, inhoud || ''); }
  }

  function data(stuk) {
    rest = rest.length ? Buffer.concat([rest, stuk]) : stuk;
    while (rest.length && !klaar) {
      if (rest[0] === 0x24) {                                   // '$' kanaal lengte(2) RTP
        if (rest.length < 4) { return; }
        var lengte = rest.readUInt16BE(2);
        if (rest.length < 4 + lengte) { return; }
        var kanaal = rest[1], pakket = rest.slice(4, 4 + lengte);
        rest = rest.slice(4 + lengte);
        if (kanaal === 0 && speelt) { stil(); rtp(pakket); }
        continue;
      }
      var tekst = rest.toString('latin1', 0, Math.min(rest.length, 8192));
      var eind = tekst.indexOf('\r\n\r\n');
      if (eind < 0) {
        if (rest.length > 8192) { einde('ongeldig antwoord'); }
        return;
      }
      var kopTekst = tekst.slice(0, eind), lengteM = /content-length:\s*(\d+)/i.exec(kopTekst);
      var body = lengteM ? Number(lengteM[1]) : 0;
      if (rest.length < eind + 4 + body) { return; }
      var inhoud = rest.toString('utf8', eind + 4, eind + 4 + body);
      rest = rest.slice(eind + 4 + body);
      if (kopTekst.indexOf('RTSP/1.0') === 0) { verwerkAntwoord(kopTekst, inhoud); }
      else { /* verzoek van de server (zeldzaam): negeren */ }
    }
  }

  var doel = opties.naar ? opties.naar(ip) : { host: ip, port: poort };   // alleen de tests wijzen elders heen
  sock = net.connect({ host: doel.host, port: doel.port });
  sock.setNoDelay(true);
  verbindTimer = setTimeout(function () { einde('geen antwoord'); }, opties.verbindMs || VERBIND_MS);
  sock.on('error', function (e) { einde(e && e.code === 'ECONNREFUSED' ? 'weigert' : 'onbereikbaar (' + ((e && e.code) || 'fout') + ')'); });
  sock.on('close', function () { einde('verbinding gesloten'); });
  sock.on('data', data);
  sock.on('connect', function () {
    clearTimeout(verbindTimer);
    stuur('OPTIONS', '', function () {
      stuur('DESCRIBE', 'Accept: application/sdp\r\n', function (kop, sdp) {
        parameters = spropSets(sdp);
        stuur('SETUP', 'Transport: RTP/AVP/TCP;unicast;interleaved=0-1\r\n', function (kop) {
          sessie = String(kop.session || '').split(';')[0];
          stuur('PLAY', sessie ? 'Session: ' + sessie + '\r\nRange: npt=0.000-\r\n' : '', function () {
            speelt = true; stil();
            levenTimer = setInterval(function () {
              if (!sock || klaar) { return; }
              try { sock.write('GET_PARAMETER ' + basis + ' RTSP/1.0\r\nCSeq: ' + (++cseq) + '\r\n' + (sessie ? 'Session: ' + sessie + '\r\n' : '') + '\r\n'); } catch (e) { /* sluit vanzelf */ }
            }, opties.levenMs || LEVEN_MS);
            if (opties.opSpeelt) { opties.opSpeelt(); }
          });
        });
      });
    });
  });
  return { stop: function () { einde('gestopt'); } };
}

// sprop-parameter-sets=<base64 SPS>,<base64 PPS> uit de SDP (zelfde regel als OkkieCamera.swift).
function spropSets(sdp) {
  var m = /sprop-parameter-sets=([^;\s]+)/.exec(sdp || '');
  if (!m) { return []; }
  return m[1].split(',').map(function (b) { return Buffer.from(b, 'base64'); }).filter(function (b) { return b.length > 0; });
}

// Bereikbaarheid: TCP-verbinding met poort 8554 en een OPTIONS-verzoek. 'weigert' = het toestel is er, maar de
// RTSP-dienst niet (nog aan het opstarten, of de kaart zit er niet in); 'geen antwoord' = slaapt of is weg.
function peil(ip, poort, klaar, ms, naar) {
  var doel = naar ? naar(ip) : { host: ip, port: poort };
  var begon = Date.now(), af = false, sock = net.connect({ host: doel.host, port: doel.port });
  function uit(r) {
    if (af) { return; }
    af = true; clearTimeout(t); sock.destroy();
    r.ms = Date.now() - begon; klaar(r);
  }
  var t = setTimeout(function () { uit({ ok: false, reden: 'geen antwoord' }); }, ms || VERBIND_MS);
  var verbonden = false, SLOOT = 'camera sloot meteen (laat de camera dit apparaat toe? of kijken er al vier?)';
  sock.on('connect', function () { verbonden = true; sock.write('OPTIONS rtsp://' + ip + ':' + poort + '/main_ch RTSP/1.0\r\nCSeq: 1\r\nUser-Agent: OKKIE-camerabrug\r\n\r\n'); });
  var tekst = '';
  sock.on('data', function (d) {
    tekst += d.toString('latin1');
    if (tekst.indexOf('\r\n') > 0) { uit(/^RTSP\/1\.0 200/.test(tekst) ? { ok: true } : { ok: false, reden: 'onverwacht antwoord' }); }
  });
  // Meteen dicht zonder antwoord: de camera laat dit apparaat niet toe (toegangslijst op de SD-kaart) of er kijken er al vier.
  // Dat komt binnen als een gewone sluiting, of als een verbroken verbinding (ECONNRESET: de camera sloot terwijl ons
  // verzoek nog onderweg was; op Windows altijd zo, gezien op 7-12-2026).
  sock.on('error', function (e) {
    var code = e && e.code;
    if (verbonden && (code === 'ECONNRESET' || code === 'ECONNABORTED' || code === 'EPIPE')) { uit({ ok: false, reden: SLOOT }); return; }
    uit({ ok: false, reden: code === 'ECONNREFUSED' ? 'weigert' : 'geen antwoord' });
  });
  sock.on('close', function () { uit({ ok: false, reden: SLOOT }); });
}


module.exports = { RtspSessie: RtspSessie, peil: peil, spropSets: spropSets, privéAdres: privéAdres, RTSP_POORT: RTSP_POORT, PADEN: PADEN };
