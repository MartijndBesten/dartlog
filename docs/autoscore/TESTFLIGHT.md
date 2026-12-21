# OKKIE. AutoScore — interne TestFlight-build

Alleen voor de interne testgroep. Niet ingediend voor de App Store, niet samengevoegd met `main`.
Toestemming eigenaar: 21 december 2026 (VRAGEN V6).

## Buildgegevens
| | |
|---|---|
| Versie / build | 1.13.0 (83) |
| Branch / commit | `release/autoscore-1.13.0` @ `2e07c98` (gelijk aan `claude/autoscore-dartherkenning` op dat moment) |
| Workflow | Actions → *OKKIE iPhone-app* → run 50734883170 (handmatig: TestFlight aan, App Store uit, versie 1.13.0, updatetest aan) |
| Doelgroep | `testFlightInternalTestingOnly`: alleen interne test, kan niet aan een App Store-versie worden gekoppeld |
| Status in TestFlight | **nog niet geüpload** (21 december 2026): simulatortests en update 1.8.0 → 1.13.0 groen, maar Apple weigerde een nieuw distributiecertificaat (409, limiet bereikt). Zie VRAGEN V7. |

Wat anders is dan de App Store-versie 1.12.0:
- de IP-camera rechtstreeks in de app (plugin `OkkieCamera`), zie `IPHONE.md`;
- in een TestFlight-build staat het schuifje *Automatisch scoren met camera (proef)* meteen bij Instellingen.
  AutoScore zelf staat **uit** tot je het aanzet. In een App Store-build blijft het schuifje verborgen;
- iOS vraagt één keer toestemming voor het *lokale netwerk*, pas wanneer je een camera zoekt of start;
- onder Meer toont de app zelf "Versie 1.12.0" (vast in de code); TestFlight en iOS tonen 1.13.0 (83). Bewust zo
  gelaten: geen wijziging van het versienummer op de ontwikkelbranch.
- *Logboek bewaren* en *Momentopname bewaren* werken in de app via het deelmenu; het logboek bevat geen camera-adres.

Een eerste run (50734457728, build 81) is vóór de upload afgebroken om die laatste twee punten nog mee te nemen.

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
