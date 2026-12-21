# OKKIE. AutoScore — project

## Doel
Optioneel automatisch scoren met een camera in OKKIE.: herkende pijlen komen vanzelf in de beurt, in elke spelvorm,
zonder extra hardware, abonnement of cloud. Wie geen camera gebruikt, merkt er niets van.

## Scope
- Drie invoerwijzen: handmatig (zoals nu), camera van het toestel, externe IP-camera (eerst: LSC Smart Connect Solar
  Camera 2K met RTSP-firmware) via de camerabrug. Modulair: een ander cameramerk is een extra bron.
- Instellen: camera kiezen → live beeld → positie beoordelen (meetlat) → bord automatisch kalibreren (handmatig als
  terugval) → testpijlen → aanzetten. Kalibratie per camera en bord bewaard en bij elke start gecontroleerd.
- Herkennen: elke pijl apart (S/D/T, 25, bull, mis), geen dubbele meldingen, uittrekken, hand/schaduw/licht,
  gedeeltelijke afdekking; betrouwbaarheid per pijl; bij twijfel vragen; correctie in 1–2 tikken.
- Beugel: pas ontwerpen na het vaststellen van de echte positie (`BEUGEL.md`).

## Vaste besluiten (eigenaar)
- Beelden blijven lokaal; cameragegevens en IP-adressen niet in publieke configuratie of analytics.
- Geen verplichte cloudverwerking, geen extra abonnementen, geen onnodige hardware.
- **Niets naar productie** voordat de herkenning met de echte camera voldoende betrouwbaar is bevonden.
- Rustige OKKIE.-huisstijl; standaard uit.
- Gesimuleerde en echte tests strikt gescheiden rapporteren (`TESTRESULTATEN.md`).

## Ontwikkeldoelen (eigenaar, 20 december 2026; vervangen de eerdere acceptatie)
Gemeten met de echte LSC-camera en het eigen bord, via de praktijkproef (`PRAKTIJKPROEF.md`):
- minimaal 98 % correct automatisch herkende pijlen;
- minder dan 5 % handmatige bevestigingen (OKKIE vraagt, of de camera zag de pijl niet);
- minder dan 1 % onopgemerkte foutieve scores;
- betrouwbare detectie van het verwijderen van de darts;
- automatische hervatting na netwerkuitval;
- geen merkbare vertraging tijdens het darten (meetlat: mediaan < 1 s, 95 % < 2 s van eerste beweging tot score).
Statistisch: 100 pijlen is een eerste meting; aantonen vraagt ± 190 (98 %) tot ± 400 pijlen (< 1 % stil fout).
Correctie blijft altijd 1–2 tikken. Volledige regressie groen (`npm test`, `npm run test:e2e`).

## Besluiten 20 december 2026 (eigenaar)
- Stoppen met optimaliseren op synthetische beelden; de volgende ronde is gebaseerd op echte beelden (praktijkproef).
- Uiteindelijk vanaf de iPhone darten met de externe camera, zonder verplichte cloud en zonder laptop die steeds aan
  staat. Onderzoek en advies: `IPHONE.md` (route: camera rechtstreeks in de iOS-app).
- Niets publiceren; de ontwikkelbranch blijft beschikbaar. Definitieve beugel pas na het vaststellen van de optimale
  camerapositie.

## Besluiten 20 december 2026, tweede opdracht (eigenaar)
- De rechtstreekse RTSP-integratie bouwen in de native iPhone-app. Randvoorwaarden:
  - geen laptop, Raspberry Pi, cloudverwerking of extra abonnement;
  - camerabeelden direct en lokaal op de iPhone verwerken, met de bestaande herkenningsmotor;
  - eenvoudige camera-installatie en automatisch opnieuw verbinden;
  - accu, warmte en geheugen beperken;
  - alle bestaande functies en gebruikersgegevens behouden;
  - ook testen op oudere ondersteunde iPhones;
  - AutoScore volledig optioneel.
  Uitvoering: `IPHONE.md` → *Gebouwd*.
- Een TestFlight-versie voorbereiden, maar nog niets algemeen publiceren. De motor niet verder optimaliseren op
  synthetische beelden: dat gebeurt met de praktijkproef van 100 echte pijlen. Het beugelontwerp volgt na de
  praktijktest.
- Einddoel van de eigenaar: één betaalbare camera, één iPhone en één verstelbare 3D-geprinte beugel, zonder
  abonnement, volledig automatisch scoren.

## Documenten
`ARCHITECTUUR.md` · `ONDERZOEK.md` · `PRAKTIJKPROEF.md` · `IPHONE.md` · `TESTRESULTATEN.md` · `VRAGEN.md` · `BEUGEL.md` · `tools/camerabrug/README.md`.
Status en volgende stap: `HANDOFF.md` in de hoofdmap (sectie AutoScore).
