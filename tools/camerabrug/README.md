# OKKIE. camerabrug

Maakt het beeld van een IP-camera (RTSP, H.264), zoals de LSC Smart Connect Solar Camera 2K met RTSP-firmware,
bruikbaar voor OKKIE. AutoScore. Browsers kunnen geen RTSP afspelen; deze kleine dienst haalt het beeld op en geeft
de H.264-beelden ongewijzigd door. OKKIE. decodeert ze zelf in de browser (WebCodecs). Geen cloud, niets bewaard,
geen dependencies (alleen Node 18+).

## Gebruik
```sh
node tools/camerabrug/brug.mjs --camera 192.168.x.y     # eerste keer: adres van de camera in je thuisnetwerk
node tools/camerabrug/brug.mjs                          # daarna: het onthouden adres
```
De brug toont een toegangscode. Open daarna **op dezelfde computer** `http://localhost:8787/autoscore.html` → bron
*IP-camera via camerabrug*, adres `http://localhost:8787`, code invullen. (AutoScore staat nog niet op
app.okkiedarts.nl; de brug serveert de pagina's van de ontwikkelbranch zelf.) De praktijkproef:
`http://localhost:8787/autoscore-proef.html` (zie `docs/autoscore/PRAKTIJKPROEF.md`).

Valt de camera of de wifi weg, dan verbindt OKKIE vanzelf opnieuw (1, 2, 4… tot 10 s); een stroom waar niets meer
door komt wordt na 6 s zelf afgebroken.

Opties: `--poort 8787`, `--rtsp-poort 8554`, `--alleen-lokaal` (alleen deze computer), `--nieuwe-code`.

## Waarom alleen op dezelfde computer?
Decoderen met WebCodecs mag alleen in een beveiligde context: https of localhost. Een telefoon die
`http://<ip-van-de-computer>:8787` opent is dat niet, en app.okkiedarts.nl (https) mag geen `http://<ip>` ophalen.
Voor de iPhone zonder laptop: zie `docs/autoscore/IPHONE.md` (advies: de camera rechtstreeks in de iOS-app).

## Veiligheid
- Alleen camera's op een privé-adres (10/8, 172.16/12, 192.168/16): de brug is geen doorgeefluik naar internet.
- Toegangscode verplicht (`?code=` of kop `X-Okkie-Code`), vergeleken in constante tijd.
- CORS alleen voor app.okkiedarts.nl, de OKKIE.-apps en localhost; maximaal twee stromen tegelijk.
- Cameraadres en code staan alleen in `~/.okkie-camerabrug.json` (alleen leesbaar voor jou), nooit in de broncode.

## Testen zonder camera
`nepcamera.cjs` speelt een H.264-bestand af als RTSP-camera (`tests/unit/camerabrug.test.js`). Een testvideo met
bekende worpen maak je met `node tools/autoscore/maak-testvideo.mjs` (vereist ffmpeg voor h264).

Bron RTSP-sessie: overgenomen uit Thuis. (zelfde eigenaar), aangepast voor OKKIE.
