# OKKIE. AutoScore — testresultaten

Twee strikt gescheiden soorten: **gesimuleerd** (gerenderde beelden met bekende waarheid) en **echt** (beelden van
het echte bord). Gesimuleerde cijfers zijn geschikt om de motor te vergelijken en te verbeteren; ze bewijzen niets
over echte camerabeelden. **Met de echte LSC-camera is nog niet getest.**

Stand: 20 december 2026, branch `claude/autoscore-dartherkenning`.

## A. Echt (foto's van het echte bord, aangeleverd door de eigenaar)
| Wat | Uitkomst |
|---|---|
| Automatische kalibratie op 4 foto's (tegenlicht, kast, verschillende afstanden) | 4/4 gelukt, overlay visueel gecontroleerd: ringen en spaken vallen op het bord |
| Meetlat op die foto's | 'matig': triplering 4,9–7,5 px breed (advies ≥ 8 px), hoek 12–25° |
| Herkenning van pijlen | **niet getest** (geen echte opnames met pijlen) |

De foto's zelf staan niet in de repository (privé).

## B. Gesimuleerd — herkenningsbenchmark (`node tools/autoscore/benchmark.mjs`)
8 beurten (24 pijlen) per scenario, 1280×720 tenzij anders, kalibratie automatisch op het lege bord (dus inclusief
kalibratiefout), vraagdrempel 0,8. *Pijl* = juiste code vóór eventueel vragen. *Stil fout* = fout ingevoerd zonder
te vragen (het belangrijkste getal). *Gemist* = geen melding (na uittrekken vraagt de app dan 'mis?').

| Scenario | Pijl | Gevraagd | Stil fout | Gemist | Dubbel | Uittrekken | Puntfout (mediaan) | ms/analyse |
|---|---|---|---|---|---|---|---|---|
| boven 45° | 100% | 41,7% | 0% | 0 | 0 | 8/8 | 0,51 mm | 58 |
| boven 35° | 100% | 33,3% | 0% | 0 | 0 | 8/8 | 0,59 mm | 69 |
| boven 55° | 100% | 50,0% | 0% | 0 | 0 | 8/8 | 0,49 mm | 49 |
| zijkant 45° | 95,8% | 45,8% | 0% | 0 | 0 | 8/8 | 1,32 mm | 58 |
| onder 45° | 95,8% | 37,5% | 0% | 0 | 0 | 8/8 | 1,22 mm | 57 |
| frontaal (10°) | 66,7% | 83,3% | 4,2% | 1 | 0 | 8/8 | 0,90 mm | 70 |
| groothoek | 100% | 37,5% | 0% | 0 | 0 | 8/8 | 0,61 mm | 48 |
| weinig licht | 79,2% | 45,8% | 4,2% | 0 | 0 | 8/8 | 0,85 mm | 57 |
| wisselend licht | 95,8% | 54,2% | 0% | 1 | 0 | 8/8 | 0,38 mm | 61 |
| zijlicht (lange schaduwen) | 100% | 37,5% | 0% | 0 | 0 | 8/8 | 0,58 mm | 55 |
| groepje in T20 (afdekking) | 100% | 45,8% | 0% | 0 | 0 | 8/8 | 0,38 mm | 59 |
| verstopt achter vorige pijl | 91,7% | 54,2% | 0% | 1 | 0 | 8/8 | 0,51 mm | 61 |
| twee pijlen tegelijk | 87,5% | 37,5% | 0% | 2 | 0 | 8/8 | 0,54 mm | 67 |
| plafond 40°, 90 cm, 2304×1296 (verwachte LSC-opstelling) | 95,8% | 41,7% | 0% | 0 | 0 | 8/8 | 0,73 mm | 35 |
| substroom 640×360 | 100% | 66,7% | 0% | 0 | 0 | 8/8 | 0,93 mm | 13 |

Lezen:
- Goede posities (boven/zij/onder, plafond): 0 stil fout, geen dubbele meldingen, uittrekken altijd gezien.
- **Vraagt te vaak** (33–54%): de onzekerheid σ is bewust ruim gekozen tot er echte meetdata zijn. Afstellen op een
  echte opname (logboek-export uit `autoscore.html`) is de eerstvolgende stap; doel: minder vragen, stil fout ≈ 0.
- Frontaal en weinig licht geven stille fouten. De meetlat waarschuwt bij beide ('bijna recht voor het bord',
  'te donker').
- Twee pijlen die in één analyse vlak naast/over elkaar landen, kunnen als één worden gezien (gemist → 'mis?').
- Met grondwaarheid-kalibratie (`--truth`, boven 45°): ook 100%; de automatische kalibratie is niet meer de
  beperkende factor.

## C. Gesimuleerd — kalibratie
| Test | Uitkomst |
|---|---|
| 10 lichtsituaties × 3 camerastanden (`calibration` + synthetische renderer) | 27/30 gelukt, fout ±0,9–1,3 px; 3× 'zeer donker' → terecht melding *Te donker* |
| Bord deels buiten beeld (bovenkant afgesneden) | ±1,1 px (was 8–11 px; opgelost met ringranden als meetpunten en spaken koppelen op hoek) |
| Vaste kalibratie: zelfde camera / pijlen in het bord / donkerder / warmer licht | 'ok' (geen nieuwe kalibratie) |
| Vaste kalibratie: camera verschoven | automatisch 'bijgesteld' of 'nieuw', ±1 px |

## D. Gesimuleerd — hele keten (Playwright, Chromium)
| Test | Uitkomst |
|---|---|
| `tests/e2e/autoscore-keten.spec.js`: nep-webcam (Y4M, 640×360, 10 fps) → camera in de app → automatische kalibratie → worker → scoretraining | 6/6 pijlen goed in de stand en opgeslagen; 3 gevraagd, het juiste antwoord stond er telkens bij (2× voorop); 0 stil fout; tijdens bewegen geen pijlen geteld |
| `tests/e2e/autoscore-app.spec.js` (nepsessie, iPhone-, Android- en desktopformaat) | zekere pijl direct, twijfel → 1 tik, *Wijzig* → 2 tikken, uittrekken met 2 pijlen → *mis* in 1 tik, 501 volgt de regels, drie gelijke pijlen direct na elkaar tellen alle drie, uit = geen paneel en geen AutoScore-code geladen, schuifje alleen na de diagnosepagina |
| IP-keten: nep-RTSP-camera → camerabrug → Chromium (WebCodecs) → herkenning | 6/6 codes; 2 met lage betrouwbaarheid; uittrekken 2/2; verbinding weg → automatisch opnieuw verbonden (handmatig gecontroleerd in de sessie, niet in CI) |
| `tests/unit/camerabrug.test.js` | 7/7 (RTSP-sessie, stroomopbouw, toegangscode, privé-adressen, CORS) |

Gevonden en opgelost door deze tests: dubbele camerabeelden lieten een snelle hand 'stil' lijken; een stilstaande
hand werd als pijl geteld; de nepcamera splitste beelden met meerdere slices; **twee gelijke camera-pijlen direct na
elkaar werden door het filter tegen dubbele tikken als één gezien**.

## D2. Praktijkproef, netwerkuitval en analyse (20 december 2026; gesimuleerd)
Besluit eigenaar: geen verdere optimalisatie op synthetische beelden. Deze tests controleren het **meetinstrument**
en de **robuustheid**, niet de herkenning op echte beelden.
| Test | Uitkomst |
|---|---|
| `tests/e2e/autoscore-proef.spec.js`: camera instellen → proef → per beurt bevestigen/verbeteren → uitkomst → ZIP → herladen | geslaagd; werkelijke scores = waarheid, uittrekken 2/2 vanzelf, tijden en betrouwbaarheid per pijl vastgelegd, ZIP met JSON/CSV/beelden zonder adres of code, proef blijft bewaard na herladen |
| `tests/unit/autoscore-proef.test.js` (8) | uitkomsten, doelen, Wilson-interval, CSV, ZIP (CRC volgens norm), export zonder adres/code, analysetool opnieuw herkennen 3/3 op bewaarde beelden + drempeladvies |
| `tests/unit/camerabrug.test.js` (10, was 7) | nieuw: camera valt weg en komt terug → client verbindt vanzelf opnieuw en levert weer beelden (nep-camera → brug → client); wifi hapert zonder dat de verbinding sluit → client breekt na 6 s zelf af; geen eerste beeld → geen verbindingslus op de achtergrond |
| `tests/e2e/autoscore-app.spec.js` (nieuw geval, 3 formaten) | camera onbereikbaar bij de start → app probeert het na 3 s vanzelf opnieuw (handmatig tikken slaat de wachttijd niet over) en gaat daarna gewoon verder met herkennen |
| `node tools/autoscore/proef-analyse.mjs <e2e-export> --opnieuw` (handmatig) | rapport tegen de doelen, betrouwbaarheid per klasse, drempeltabel; opnieuw herkennen op de JPEG-uitsneden 5/6 goed, 1 gevraagd verkeerd (JPEG en stilstaande beelden: een beperking van nagespeelde beelden, geen stille fout) |

Gevonden en opgelost: `session.js` riep `clearTimeout` aan met een `requestAnimationFrame`-nummer. Daardoor kon bij
het stoppen een willekeurige andere timer vervallen, zoals het bewaren van de proef of het opnieuw proberen in de app.
De browserclient bleef na een mislukte eerste verbinding op de achtergrond opnieuw verbinden. En als de wifi wegviel
zonder dat de verbinding sloot, merkte hij dat niet: hij wachtte eindeloos.

## E. Regressie
- Unit: 234/234 (`npm test`).
- Playwright volledig: 312 geslaagd, 57 bewust overgeslagen (platformspecifiek), 0 mislukt (`npx playwright test`,
  lokaal Chromium).

## Nog te doen voor publicatie
1. Praktijkproef van 100 pijlen met de LSC-camera op een tijdelijke plek (`PRAKTIJKPROEF.md`, VRAGEN V5).
2. Op die echte beelden: σ, vraagdrempel en motor verbeteren (`proef-analyse.mjs --opnieuw` als meetlat).
3. Acceptatieproef van 300–400 pijlen tegen de doelen in `PROJECT.md`.
4. Pas daarna: beugel ontwerpen, iPhone-route (`IPHONE.md`) op een echt toestel, en beslissen over publicatie.
