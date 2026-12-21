# OKKIE. AutoScore — architectuur

Status: **proef, niet gepubliceerd**. Branch `claude/autoscore-dartherkenning`. Standaard uit en onzichtbaar.

## Uitgangspunten
- Alles lokaal: beelden blijven op het toestel (of in het thuisnetwerk). Geen cloud, geen abonnement, geen model
  dat gedownload moet worden. Er worden geen beelden bewaard of verstuurd.
- Klassieke beeldverwerking (geen neuraal netwerk): voorspelbaar, licht genoeg voor een telefoon, en uit te leggen.
- Eén invoerpunt in de app: een herkende pijl gaat door dezelfde `addDart(code)` als een tik op het toetsenbord.
  Spelregels, statistieken, hitmap, records, badges en de stem werken daardoor ongewijzigd in elke spelvorm met
  losse pijlen (scoretraining, Around the Clock, 301/501, 121, Klok dubbel/triple). Niet bij Bob's 27 en niet bij
  een wedstrijd met invoer per beurt (totaal).

## Lagen
| Bestand | Doel |
|---|---|
| `js/autoscore/geometry.js` | Bordmaten (mm), vak/ring per punt, afstand tot de draad, betrouwbaarheid + alternatieven |
| `js/autoscore/homography.js` | Homografie (DLT + RANSAC), camerastand uit de homografie |
| `js/autoscore/calibration.js` | Automatische kalibratie, lichtcorrectie, lens (k1), vaste kalibratie controleren/bijstellen |
| `js/autoscore/detector.js` | Pijlen vinden: verschilbeeld, schaduwregel, punt van de pijl, afdekking, hand, uittrekken |
| `js/autoscore/positioning.js` | Meetlat camerapositie: dekking, perspectief, resolutie triplering, scherpte, licht, kleur, ruis |
| `js/autoscore/worker.js` / `engine.js` | Rekenwerk in een Web Worker (scherm blijft vloeiend), met terugval op de hoofdthread |
| `js/autoscore/sources.js` | Camera van het toestel (getUserMedia), teller per nieuw camerabeeld |
| `js/autoscore/bridge-client.js` | IP-camera via de camerabrug: H.264-stroom, decoderen met WebCodecs, opnieuw verbinden |
| `js/autoscore/session.js` | Eén speelsessie zonder scherm: camera → kalibratie controleren → herkennen → gebeurtenissen |
| `js/autoscore/in-app.js` | Paneel op het speelscherm, keuzevenster bij twijfel, 'Wijzig', 'mis?' na uittrekken |
| `js/autoscore/settings.js` | Instellingen en kalibraties (localStorage `okkie.autoscore`, apart van de spelersgegevens) |
| `autoscore.html` + `js/autoscore/lab.js` | Camera instellen en diagnose: bron, live beeld, meetlat, kalibreren, inslagpunten, logboek |
| `tools/camerabrug/` | Lokale brug RTSP → browser (Node, geen dependencies); RTSP-sessie overgenomen uit Thuis. |

## In de app
- `js/app.js` leest bij elke render alleen `okkie.autoscore.enabled`. Staat AutoScore uit, dan wordt er geen enkele
  AutoScore-module geladen (getest: `tests/e2e/autoscore-app.spec.js`).
- Het schuifje *Automatisch scoren met camera (proef)* in Meer → Instellingen verschijnt pas nadat iemand
  `autoscore.html` heeft geopend (`unlocked`). Gewone spelers zien niets.
- Zekere pijl (≥ `askBelow`, standaard 0,8) → direct ingevoerd, met *Wijzig* in het paneel (2 tikken: Wijzig →
  juiste vak). Twijfel → keuzevenster met de beste gok voorop, de alternatieven, *Mis* en *Zelf intikken* (1 tik).
- Uitgetrokken terwijl de beurt nog geen 3 pijlen heeft → *Waren de andere mis?* (1 tik), nooit stil aangevuld.
- Camera-pijlen omzeilen het filter tegen dubbele tikken (twee gelijke pijlen kunnen in één beeld zitten).
- De camera staat alleen aan op een speelscherm; daarbuiten wordt hij gestopt.

## Vaste (permanente) kalibratie — onderzoek en keuze
Vraag: hoeft er bij elke training opnieuw gekalibreerd te worden? **Nee.**
- De kalibratie wordt per camera en bord bewaard (`okkie.autoscore.calibrations`).
- Bij de start van een sessie en na elk uittrekken (leeg bord) controleert `verifyCalibration` in enkele
  milliseconden of de rood/groen-overgangen van de spaken nog liggen waar het model ze verwacht (±1,5 px).
- Afwijking → `ensureCalibration` kalibreert automatisch opnieuw en slaat op: *bijgesteld* (kleine verschuiving,
  bv. de beugel zakt iets) of *nieuw*. Alleen als het bord niet te herkennen is (te donker, camera weggedraaid)
  vraagt OKKIE om *Camera instellen*.
- Getest (synthetisch): ongewijzigd → ok; pijlen in het bord, donkerder en warmer licht → ok; camera verschoven →
  bijgesteld/nieuw met ±1 px; geen bord → mislukt met melding. Echt: nog niet met de vaste camera (zie VRAGEN).
- Aanname: het bord hangt met de 20 boven. Een scheef gehangen bord (20 niet boven) wordt verkeerd gedraaid.

## Waar draait de herkenning? (verwerkingsplek)
| Route | Werkt nu | Opmerking |
|---|---|---|
| Camera van de telefoon/tablet/laptop in de PWA | ja | getUserMedia via https; alles op het toestel |
| IP-camera → camerabrug → OKKIE. op dezelfde computer (`http://localhost:8787` of app.okkiedarts.nl) | ja (getest met nepcamera) | localhost is een beveiligde context; WebCodecs werkt |
| IP-camera → brug op pc → **telefoon** via `http://<ip>` | **nee** | WebCodecs (decoderen) vraagt https; een https-pagina mag ook geen `http://<ip>` ophalen |
| IP-camera → brug met https (eigen certificaat) → telefoon | nog niet gebouwd | open vraag V3 in `VRAGEN.md` |

Mixed content en Private Network Access: app.okkiedarts.nl (https) mag `http://localhost` wel aanspreken, maar geen
`http://192.168…`. De brug staat CORS alleen toe voor app.okkiedarts.nl, de Capacitor-app en localhost, en stuurt
`Access-Control-Allow-Private-Network`.

## Privacy
- Geen beelden opgeslagen; diagnose-export (JSON-logboek, PNG) alleen op verzoek en lokaal.
- Cameraadres en toegangscode alleen in `localStorage` (app) en `~/.okkie-camerabrug.json` (brug, modus 600), nooit
  in de broncode, back-ups, overzetcodes, de community of analytics.
- De brug praat alleen met privé-adressen (10/8, 172.16/12, 192.168/16), maximaal twee stromen.
