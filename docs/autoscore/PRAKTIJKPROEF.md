# OKKIE. AutoScore — praktijkproef met de echte camera

Stand: 20 december 2026. Besluit eigenaar (20 december 2026): **stoppen met optimaliseren op synthetische beelden**.
De volgende ontwikkelronde is gebaseerd op echte beelden van de LSC-camera en het eigen bord. Deze proef levert die
beelden en de meting tegen de ontwikkeldoelen.

## Wat de proef vastlegt (automatisch)
Per pijl:
- wat de camera herkende (vak, ring), de betrouwbaarheid, de alternatieven en de opmerkingen van de motor;
- de werkelijke score (door de speler na elke beurt bevestigd of verbeterd);
- of OKKIE in de app om bevestiging zou vragen (betrouwbaarheid onder de vraagdrempel), en of het juiste antwoord
  dan tussen de keuzes stond;
- de uitkomst: goed, fout, niet gezien (zelf toegevoegd) of gezien terwijl er geen pijl was;
- de tijden: van de eerste beweging tot de score (wat de speler merkt), de rekentijd per beeld en de leeftijd van
  het camerabeeld;
- een uitsnede van het bord na de pijl (JPEG, alleen het werkgebied rond het bord).

Per beurt: of het uittrekken vanzelf gezien werd (`auto`), pas na de knop *Beurt klaar* (`na-knop`) of niet
(`gemist`), vals alarm ("pijlen zitten er nog in"), het lege bord en beelden van veranderingen zonder pijl.
Per proef: elke onderbreking van de verbinding met de camera (weg/terug), lichtwisselingen en de kalibratie.

Tijdens de proef vraagt OKKIE **niets tussendoor**. Gooien blijft ongestoord en elke pijl wordt op dezelfde manier
bevestigd, ook de zekere. Daardoor zijn ook stille fouten (zeker, maar fout) te tellen.

## Doelen (eigenaar, 20 december 2026)
| Doel | Hoe gemeten |
|---|---|
| ≥ 98 % correct automatisch herkend | herkende code = werkelijke score, gedeeld door alle gegooide pijlen |
| < 5 % handmatige bevestigingen | pijlen waar de speler iets moet doen: OKKIE zou vragen, of de camera zag hem niet |
| < 1 % onopgemerkt fout | ingevoerd zonder te vragen en fout (verkeerde score of een pijl die er niet was) |
| Betrouwbaar uittrekken | ≥ 98 % van de beurten vanzelf gezien, geen vals alarm |
| Hervatten na netwerkuitval | elke onderbreking vanzelf hersteld (`netwerk` in het bestand) |
| Geen merkbare vertraging | eerste beweging → score: mediaan < 1 s, 95 % < 2 s |

**Eerlijk over aantallen.** 100 pijlen geven een eerste beeld, geen bewijs. Bij 98 van 100 goed ligt de werkelijke
score met 95 % zekerheid tussen 93 % en 99,5 %. Om ≥ 98 % aan te tonen zijn ongeveer 190 foutloze pijlen nodig; om
< 1 % stille fouten aan te tonen ongeveer 400 pijlen zonder stille fout. De uitkomst toont dit interval steeds mee.
Daarom: eerst 100 pijlen om te leren en af te stellen, daarna een acceptatieproef van 300–400 pijlen.

## Opzet A: vanaf de iPhone (OKKIE.-app, interne TestFlight-build) — zonder laptop
1. Camera tijdelijk ophangen op de plek die de positiehulp het beste vindt, aan USB-stroom (zie hieronder, stap 1).
2. iPhone (iOS 16.4 of nieuwer) op hetzelfde wifi-netwerk als de camera. Open de interne TestFlight-build van OKKIE.
3. Meer → vijf keer op "Versie" tikken → bij Instellingen verschijnt *Automatisch scoren met camera* →
   *Camera instellen*.
4. Bron *IP-camera (rechtstreeks)* → *Zoek camera* (de eerste keer vraagt iOS toestemming voor het lokale netwerk:
   *Sta toe*) of typ het adres → *Camera starten* → positie beoordelen → *Bord automatisch herkennen* → *Opslaan*.
5. Onderaan *Praktijkproef openen* → *Proef starten*. Na afloop gaat het ZIP-bestand via het iOS-deelmenu
   (*Bewaar in Bestanden* of rechtstreeks delen).

## Opzet B: met de laptop als brug
1. Camera tijdelijk ophangen op de plek die de positiehulp (`autoscore.html` → Camerapositie) het beste vindt, aan
   USB-stroom. Geen definitieve beugel: die volgt pas als deze plek bewezen goed is (`BEUGEL.md`).
2. Laptop met Node 18+ in hetzelfde netwerk. De ontwikkelbranch staat niet op app.okkiedarts.nl (niets
   gepubliceerd); de brug serveert de pagina's zelf:
   ```sh
   git clone https://github.com/MartijndBesten/dartlog.git && cd dartlog
   git checkout claude/autoscore-dartherkenning
   node tools/camerabrug/brug.mjs --camera <adres-van-de-camera>
   ```
   Open op die laptop `http://localhost:8787/autoscore.html`: bron *IP-camera via camerabrug*, adres
   `http://localhost:8787`, de getoonde code. Camera starten → positie beoordelen → *Bord automatisch herkennen* →
   *Opslaan*.
3. Open `http://localhost:8787/autoscore-proef.html` → *Proef starten*.

## Proef (± 25 minuten voor 100 pijlen)
- Gooi steeds drie pijlen, zoals in een normale training. Voor een eerlijke dekking ongeveer: de helft op de 20,
  een kwart op dubbels naar keuze, de rest op bull en willekeurige vakken. Missers en bounce-outs horen erbij.
- Trek de pijlen eruit. Het scherm toont de beurt met het laatste beeld en de gevonden inslagen. Klopt alles: *Klopt*.
  Anders: tik *Wijzig* bij de pijl, *+ Pijl die de camera niet zag*, of *Geen pijl*. Een bounce-out of een pijl naast
  het bord is *Mis*.
- Zag de camera het uittrekken niet, tik dan *Beurt klaar* en daarna *Bord is leeg*.
- Gebeurt er iets bijzonders (lamp aan/uit, iemand loopt voor het bord), gewoon doorgaan: het staat in het bestand.
- Herladen of de laptop dicht? De voortgang en de beelden blijven bewaard; *Verder met de proef*.
- Na de laatste pijl: *Resultaat bewaren (ZIP met beelden)*.

## Na de proef
Het ZIP-bestand bevat `proef.json`, `proef.csv` (één regel per pijl) en `beelden/`. Geen camera-adres of code. De
beelden tonen alleen het werkgebied rond het bord. Deel het bestand rechtstreeks (chat of eigen opslag), **niet in
GitHub**: deze repository is openbaar.

Analyse (ontwikkelaar):
```sh
node tools/autoscore/proef-analyse.mjs okkie-proef-….zip            # uitkomst, fouten, betrouwbaarheid, drempeladvies
node tools/autoscore/proef-analyse.mjs okkie-proef-….zip --opnieuw  # huidige motor opnieuw op de echte beelden (ffmpeg)
```
`--opnieuw` is de meetlat voor de volgende ronde: elke wijziging aan de motor wordt tegen dezelfde echte beelden
gelegd. Beperking: het zijn stilstaande JPEG-uitsneden (één per pijl), dus bewegende handen en het uittrekken worden
zo niet nagespeeld; daarvoor blijft een live proef nodig.

## Gecontroleerd (gesimuleerd, 20 december 2026)
- Hele proef in de browser met een nep-webcam (synthetische video, 2 beurten): camera instellen, proef, bevestigen
  en verbeteren, uitkomst, ZIP-export, herladen (`tests/e2e/autoscore-proef.spec.js`).
- Rekenregels, CSV, ZIP en export zonder adressen (`tests/unit/autoscore-proef.test.js`).
- Analysetool met opnieuw herkennen op bewaarde beelden (zelfde test, synthetisch; en handmatig op de e2e-export).
- Niet gecontroleerd: een proef met de echte camera. Dat is precies het doel van deze proef.
