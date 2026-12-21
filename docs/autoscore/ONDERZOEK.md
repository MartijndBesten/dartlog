# OKKIE. AutoScore — onderzoek

Wat is uitgezocht en waarom de oplossing zo is gekozen. **Feit** = gemeten of in bron/code nagegaan;
**aanname** = nog te bevestigen met de echte camera.

## 1. Eén camera: wat kan wel en wat niet
- Commerciële systemen met hoge nauwkeurigheid gebruiken meerdere camera's rondom het bord (vanaf de zijkanten), zodat
  de punt van een pijl altijd door minstens één camera gezien wordt. OKKIE. kiest bewust voor één camera die de
  gebruiker al heeft (telefoon of de LSC-camera): geen extra hardware.
- **Feit (simulatie):** met één camera is de punt van de pijl het zwakke punt. Recht van voren verbergt de flight de
  punt (frontaal: 70,8% per pijl in de benchmark). Schuin van boven werkt het best: de pijl tekent zich af als een
  streep die van de punt *weg* van de camera loopt; de punt is het uiteinde het dichtst bij het voetpunt van de
  camera op het bordvlak.
- **Feit (simulatie):** een pijl die achter een andere zit, wordt vaak gedeeltelijk afgedekt. De motor zoekt dan langs
  de verwachte richting door het masker van de bestaande pijlen ('verborgen N mm'), geeft een lagere betrouwbaarheid
  en vraagt het. Hij gokt niet stil.
- Daarom: betrouwbaarheid per pijl, vragen onder de drempel, correctie in 1–2 tikken. Het doel is *nooit stil fout*,
  niet *nooit vragen*.

## 2. Camerapositie (advies, nog te meten)
- Boven het bord, aan dezelfde kant als de verlichting, 35–45° schuin (55° is het maximum: de kast verbergt dan de
  bovenkant), ongeveer 0,8–1 m van de bull, verlichting buiten beeld.
- **Feit (simulatie):** boven-35/45/55 → 100% per pijl met grondwaarheid; zij-45 95,8%; onder-45 is gevoeliger voor
  de schaduw van de pijl.
- **Feit (echte foto's, alleen kalibratie):** 4 van 4 foto's van het echte bord kalibreren automatisch, visueel
  gecontroleerd (overlay valt op de ringen). De meetlat noemt de foto's 'matig': de triplering is 4,9–7,5 px breed;
  advies ≥ 8 px (dichterbij of hoofdstroom 2304×1296).
- De live meetlat (`autoscore.html`) meet dit tijdens het ophangen: dekking, perspectief (hoek en kant), resolutie van
  de triplering in px, scherpte (re-blur-methode, 1 = scherp), belichting, kleur en ruis, met één advies.

## 3. LSC Smart Connect Solar Camera 2K
- RTSP met eigen firmware (Niek/lsc-solar-ip-camera, SD-kaart): `main_ch` 2304×1296 en `sub_ch`, poort 8554, H.264.
- **Aanname:** een zonne-/accucamera die continu streamt, raakt leeg; tijdens trainingen aan USB-stroom.
  De brug meldt 'slaapt de camera?' als er binnen 15 s geen beeld komt.
- Hoofdstroom voor de herkenning (de triplering moet ≥ 8 px zijn); substroom alleen als terugval.
- De bestaande RTSP-code uit Thuis. (RTSP over TCP, interleaved, H.264-depacketizing) is hergebruikt; browsers spelen
  geen RTSP af, dus er moet altijd een brug tussen.

## 4. Verwerking in de browser
- WebCodecs `VideoDecoder` decodeert H.264 in de browser (geen transcoderen in de brug). **Feit:** werkt alleen in
  een beveiligde context (https of localhost). Daardoor werkt de IP-camera nu alleen met OKKIE. op dezelfde computer
  als de brug. De https-route naar telefoons staat als open vraag in `VRAGEN.md`.
- Rekenwerk in een Web Worker: ±55–70 ms per analyse op 1280×720 (laptop, simulatie), alleen de ROI rond het bord.
- Dubbele beelden: het scherm tekent tot 60×/s, de camera levert er 10–30. Zonder teller per camerabeeld zag de
  herkenning hetzelfde beeld meerdere keren en leek een snelle hand 'stil' (gevonden in de ketentest, opgelost).

## 5. Licht en schaduw
- Vier classificatieprofielen bij de kalibratie: normaal, witbalans + plaatselijke versterking, alleen versterking,
  alleen witbalans. Grote gekleurde vlakken aan de beeldrand (muur, balk) en lange smalle strepen worden genegeerd;
  het bord is waar rood en groen dicht naast elkaar liggen.
- Schaduwregel in het verschilbeeld: alleen donkerder met dezelfde kleurverhouding = schaduw, geen pijl.
- Licht verandert sterk (lamp aan/uit) → de herkenning begint opnieuw met een stil beeld.

## 6. Vaste kalibratie
Zie `ARCHITECTUUR.md` → *Vaste (permanente) kalibratie*. Kort: opslaan per camera + bord, bij elke start en na elk
uittrekken in milliseconden controleren, bij verschuiving automatisch bijstellen.

## 7. Beugel
Zie `BEUGEL.md`. Ontwerp pas na het vaststellen van de echte positie met de echte camera.
