# OKKIE. AutoScore — interne TestFlight-build

Alleen voor de interne testgroep. Niet ingediend voor de App Store, niet samengevoegd met `main`.
Toestemming eigenaar: 21 december 2026 (VRAGEN V6).

## Buildgegevens
| | |
|---|---|
| Versie / build | **1.13.0 (95)** |
| Branch / commit | `release/autoscore-1.13.0` @ `031aad9` (gelijk aan `claude/autoscore-dartherkenning` op dat moment) |
| Workflow | Actions → *OKKIE iPhone-app* → run 50762341580 (handmatig: TestFlight aan, App Store uit, versie 1.13.0); geüpload 21 december 2026 09:24 UTC |
| Doelgroep | `testFlightInternalTestingOnly`: alleen interne test, kan niet aan een App Store-versie worden gekoppeld |
| Status in TestFlight | **beschikbaar voor interne test** — gecontroleerd 21 december 2026 met `asc=status` (run 50771118958, alleen lezen): verwerking `VALID`, doelgroep `INTERNAL_ONLY`, `internalBuildState` `IN_BETA_TESTING`. Groep *OKKIE intern*: intern, toegang tot alle builds. Geen App Store-versie 1.13.0 aangemaakt; 1.12.0 blijft `READY_FOR_SALE`. |
| Tests in de uploadrun | compileren, rooktest (4 scenario's), XCUITests 10/10, Release zonder testmodus, camera-zelftest nieuw + oud toestel; update 1.8.0 → 1.13.0 met gegevens in run 50734883170 (zelfde app-code) |

Wat anders is dan de App Store-versie 1.12.0:
- de IP-camera rechtstreeks in de app (plugin `OkkieCamera`), zie `IPHONE.md`;
- in een TestFlight-build staat het schuifje *Automatisch scoren met camera (proef)* meteen bij Instellingen.
  AutoScore zelf staat **uit** tot je het aanzet. In een App Store-build blijft het schuifje verborgen;
- iOS vraagt één keer toestemming voor het *lokale netwerk*, pas wanneer je een camera zoekt of start;
- onder Meer toont de app zelf "Versie 1.12.0" (vast in de code); TestFlight en iOS tonen 1.13.0 (83). Bewust zo
  gelaten: geen wijziging van het versienummer op de ontwikkelbranch.
- *Logboek bewaren* en *Momentopname bewaren* werken in de app via het deelmenu; het logboek bevat geen camera-adres.

Weg naar de upload (21 december 2026):
- run 50734457728 (build 81): bewust afgebroken om de laatste twee punten nog mee te nemen;
- run 50734883170 (build 83): tests en update-test groen; Apple weigerde een nieuw distributiecertificaat (limiet).
  Na toestemming (V7) ruimt `asc-signing.mjs prepare` bij die melding eenmalig oude CI-certificaten op (`retire`);
- run 50742401954 (build 86): het verse oude simulatortoestel startte de app niet; na herstart van de job:
  opruimen gelukt (2 CI-certificaten), maar macOS kon de p12 niet lezen (runner nu OpenSSL 4.1.1) → p12 vast in
  3DES/SHA1;
- run 50751663864 (89) en 50756663013 (92): camera-zelftest op het verse oude toestel: eerste RTSP-controle zonder
  antwoord terwijl de sessie wel werkte → app-start en controle herhalen; beelden via de sessie tellen als bewijs;
- run 50762341580 (build 95): alles groen, geüpload (opruimen: 1 CI-certificaat).

Bestaande gegevens: de app wordt over de bestaande installatie heen gezet. Spelers, trainingen en instellingen blijven
staan. De update van 1.8.0 met gegevens naar deze build is in dezelfde run in de simulator getest (job *Update 1.8.0 →
deze versie*).

## De LSC-camera koppelen (kort)
Vooraf: de camera draait de RTSP-firmware die je ook voor Thuis. gebruikt (`main_ch` op poort 8554).
1. Hang de camera tijdelijk bij het bord en zet hem aan USB-stroom. Wacht tot hij op je wifi zit.
2. Zet de iPhone op hetzelfde wifi-netwerk. Installeer OKKIE. 1.13.0 via de TestFlight-app.
3. Open OKKIE. → **Meer** → bij Instellingen: **Camera instellen**.
4. Kies bij Bron **IP-camera (rechtstreeks)** en tik op **Zoek camera**. Vraagt iOS om het lokale netwerk: **Sta toe**.
   Vindt hij niets, typ dan het IP-adres van de camera (uit je router of Thuis.). Beeld: **scherp (hoofdbeeld)**.
5. **Camera starten** → kijk of het hele bord in beeld is → **Bord automatisch herkennen** → **Opslaan**.
6. Terug met **‹**, en zet **Automatisch scoren met camera** aan.
7. Praktijkproef: in *Camera instellen* onderaan **Praktijkproef openen** → **Proef starten**. Na afloop gaat de ZIP
   via het deelmenu (Bewaar in Bestanden). Stuur die ZIP voor de analyse.

Lukt het niet? Bewaar via *Logboek bewaren* (onderaan in Camera instellen) een logboek en stuur dat mee. Daar staat
geen camera-adres in.
