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

## Acceptatie (voor publicatie)
- Echte camera, goede omstandigheden: ≥ 98% per pijl goed (na vragen), verwerking < 2 s per pijl.
- Stil fout (ingevoerd zonder te vragen én fout): zo dicht mogelijk bij 0, doel < 1%.
- Vragen: hooguit een minderheid van de pijlen; correctie altijd in 1–2 tikken.
- Volledige regressie groen (`npm test`, `npm run test:e2e`).

## Documenten
`ARCHITECTUUR.md` · `ONDERZOEK.md` · `TESTRESULTATEN.md` · `VRAGEN.md` · `BEUGEL.md` · `tools/camerabrug/README.md`.
Status en volgende stap: `HANDOFF.md` in de hoofdmap (sectie AutoScore).
