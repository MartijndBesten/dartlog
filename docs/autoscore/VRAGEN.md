# OKKIE. AutoScore — vragen

Genummerd; nooit verwijderen. Status: `open` → `beantwoord` → `verwerkt`. Fysieke handelingen één tegelijk.

## V1 — Hoogte boven het bord (fysiek) · open · 20 december 2026
**Vraag:** meet de hoogte van de onderkant van het plafond (of de balk) boven het midden van de bull, op ongeveer
80 cm voor het bord.
**Waarom:** bepaalt of de camera op 35–45° van boven kan hangen op ±0,8–1 m van de bull, en daarmee de armlengte van
de beugel.
**Stand 20 december 2026:** niet meer nodig vóór de proef: de positiehulp meet de plek live (V5). Blijft nuttig voor
het beugelontwerp; dan meten we de gekozen plek in één keer op.

## V2 — Welke computer draait de camerabrug? · verwerkt · 20 december 2026
**Vraag:** staat er bij het bord een laptop, mini-pc of ander apparaat dat tijdens het darten aan kan staan (met
scherm, of in het netwerk)?
**Waarom:** de IP-camera werkt nu alleen als OKKIE. op dezelfde computer draait als de brug (WebCodecs vraagt https of
localhost). Wordt pas relevant na V1; niet tegelijk uitvoeren.
**Antwoord (eigenaar, 20 december 2026):** uiteindelijk géén laptop die steeds aan staat; darten vanaf de iPhone.
**Verwerkt:** voor de praktijkproef tijdelijk de laptop als brug (`PRAKTIJKPROEF.md`); daarna de camera rechtstreeks
in de iOS-app (`IPHONE.md`).

## V3 — IP-camera met de telefoon als scherm (productkeuze) · verwerkt · 20 december 2026
**Vraag:** moet de LSC-camera ook samenwerken met OKKIE. op de telefoon (zonder computer met scherm bij het bord)?
**Waarom:** dan is een brug met https nodig: een eigen adres met certificaat dat in het thuisnetwerk naar de brug
wijst (geen kosten, wel extra inrichting en een eigen domeinnaam volgens de domeinafspraak). Alternatief: laptop bij
het bord (werkt nu), of alleen de camera van de telefoon. Keuze eigenaar.
**Antwoord (eigenaar, 20 december 2026):** ja: vanaf de iPhone met de externe camera, zonder verplichte cloud en
zonder voortdurend ingeschakelde laptop; onderzoek bestaande hardware en lokale verwerking in de iOS-app.
**Verwerkt:** `IPHONE.md`. Advies: camera rechtstreeks in de iOS-app (eigen plugin, geen extra hardware, geen
domein/certificaat nodig). Een https-brug op een kastje blijft alleen terugvaloptie.

## V4 — Stroom voor de camera (fysiek, later) · open · 20 december 2026
**Vraag:** kan de camera tijdens het darten aan USB-stroom (stopcontact of usb-lader in de buurt van de
bevestigingsplek)?
**Waarom:** continu streamen leegt de accu van een zonnecamera (aanname). Pas vragen na V1.

## V5 — Camera tijdelijk ophangen voor de praktijkproef (fysiek) · open · 20 december 2026
**Vraag:** hang de LSC-camera tijdelijk op (klem, tape of tijdelijke schroef) aan het plafond of de balk, ongeveer
80 cm vóór het bord en iets boven het bord, gericht op de bull, aangesloten op USB-stroom.
**Waarom:** de praktijkproef (`PRAKTIJKPROEF.md`) en het vaststellen van de optimale positie vragen de echte camera
op een realistische plek. De positiehulp in `autoscore.html` geeft daarna live aan of de plek goed is (scherpte,
dekking, hoek, licht, resolutie van de triplering); verschuiven kan dan zonder nieuwe vraag. Dit is de enige
handeling die nu gevraagd wordt.

## V6 — Interne TestFlight-build met AutoScore (toestemming) · beantwoord · 20 december 2026
**Vraag:** mag ik vanaf de AutoScore-branch een branch `release/autoscore-1.13.0` aanmaken en daarvandaan één
interne TestFlight-build uploaden (versie 1.13.0, alleen groep *OKKIE intern*, niet ingediend voor de App Store)?
**Waarom:** de secrets voor TestFlight staan in de GitHub-omgeving `testflight`. Die laat alleen `claude/ios-app`,
`main` en `release/*` toe, niet `claude/autoscore-dartherkenning`. Versie 1.12.0 staat in de App Store
(READY_FOR_SALE, gecontroleerd op 20 december 2026), dus die versielijn is gesloten. Een testbuild moet daarom een
hoger nummer hebben. De workflow neemt dat nummer via het veld `versie` over zonder `package.json` te wijzigen. Een
nieuwe branch pushen en een build naar Apple sturen gebeurt alleen met uitdrukkelijke toestemming. Alternatief:
zelf `claude/autoscore-*` toevoegen aan de toegestane branches van de omgeving `testflight`.
**Wat het oplevert:** de proef kan dan vanaf de iPhone, zonder laptop (`PRAKTIJKPROEF.md`, opzet A). De app blijft
voor iedereen gelijk: AutoScore is verborgen en staat uit.
**Antwoord (eigenaar, 21 december 2026):** akkoord: branch `release/autoscore-1.13.0`, versie 1.13.0 alleen voor de
interne testgroep. Geen App Store, geen merge naar `main`, geen verruiming van rechten of secrets, gegevens behouden,
AutoScore standaard uit, beschikbaarheid in TestFlight controleren. Verwerkt in `TESTFLIGHT.md`; upload geblokkeerd,
zie V7.

## V7 — Oude CI-distributiecertificaten intrekken (toestemming) · verwerkt · 21 december 2026
**Vraag:** mag de workflow de oude, tijdelijke CI-certificaten bij Apple intrekken, zodat er een nieuw certificaat voor
build 1.13.0 kan worden gemaakt?
**Waarom:** elke TestFlight-run maakt een tijdelijk distributiecertificaat. Die blijven bewust geldig (ITMS-90035 bij
build 33) en zijn sindsdien niet opgeruimd (stond al open in `HANDOFF.md`). Apple weigert nu een nieuw certificaat:
*"You already have a current Distribution certificate or a pending certificate request"* (run 50734883170, stap
*Tijdelijk certificaat en profiel*). Intrekken is niet terug te draaien; daarom vraag ik het.
**Wat er dan gebeurt:** `tools/ios/asc-signing.mjs retire`: alleen certificaten van profielen "OKKIE App Store CI …",
nooit het nieuwste, en weigert zolang er een versie bij Apple ligt. Eigen certificaten en profielen van de eigenaar
blijven staan. De live App Store-versie (1.12.0) blijft werken: Apple ondertekent apps in de App Store zelf opnieuw.
Voorbereid (nog niet gepusht): bij precies deze melding één keer `retire`, daarna opnieuw proberen.
**Alternatief:** zelf in developer.apple.com → Certificates de oude certificaten "Apple Distribution" van de CI
intrekken; daarna start ik de build opnieuw.
**Antwoord (eigenaar, 21 december 2026):** toestemming voor het pushen en starten van de run met het eenmalig
opruimen. **Verwerkt:** ingetrokken CI-certificaten `88RRWW9U5S`, `YQXC3KY5SF` (run 50742401954) en `3NS2U8UTM5`
(run 50762341580); daarna 1.13.0 (95) geüpload. Live 1.12.0 en de oudere TestFlight-builds staan nog op
`READY_FOR_SALE` / `IN_BETA_TESTING` (status gecontroleerd). Zie `TESTFLIGHT.md`.

