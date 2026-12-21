# Overdracht OKKIE.

## AutoScore: automatisch scoren met een camera (proef; bijgewerkt 20 december 2026, opdracht eigenaar)
- **Status:**
  - in ontwikkeling op branch `claude/autoscore-dartherkenning` (draft-PR #35);
  - **niet gepubliceerd** en niet naar `main` (besluit eigenaar: eerst bewezen betrouwbaar met de echte camera);
  - de branch blijft beschikbaar.
- **Besluiten eigenaar 20 december:**
  - geen optimalisatie meer op synthetische beelden;
  - praktijkproef van 100 echte pijlen;
  - darten vanaf de iPhone met de externe camera, zonder cloud en zonder laptop;
  - bouw de rechtstreekse RTSP-integratie in de iPhone-app;
  - bereid een TestFlight-versie voor, maar publiceer niets algemeen;
  - de beugel pas na de praktijktest.
  Details: `docs/autoscore/PROJECT.md`.
- **Gebouwd (tweede ronde 20 december): de IP-camera rechtstreeks in de iPhone-app** (`docs/autoscore/IPHONE.md` →
  *Gebouwd*):
  - plugin `ios/App/App/OkkieCamera.swift`: RTSP over TCP, een server op 127.0.0.1 met het protocol van de brug, en
    camera zoeken in het wifi-netwerk;
  - de bestaande WebCodecs-client en herkenning, ongewijzigd hergebruikt (`js/autoscore/app-camera.js`, bron `app`);
  - alleen het thuisnetwerk, een code per start, de stroom dicht op de achtergrond, beelden overslaan bij achterstand;
  - zuiniger uitlezen (alleen het bordgebied);
  - opnieuw verbinden, ook met een nieuw adres na de achtergrond;
  - SPS/PPS uit de SDP;
  - verborgen tot vijf tikken op "Versie"; AutoScore blijft daarna uit tot de gebruiker het aanzet;
  - de proef-ZIP gaat in de app via het deelmenu;
  - de proef kan nu ook vanaf de iPhone (`PRAKTIJKPROEF.md`, opzet A).
- **Getest (alles gesimuleerd, `docs/autoscore/TESTRESULTATEN.md` D3):**
  - unit 251/251; Playwright volledig 325 geslaagd, 62 bewust overgeslagen, 0 mislukt;
  - e2e: instelpagina, zelftest-keten met camera-uitval en herstel, ontgrendelen; plus de bestaande AutoScore- en
    iOS-tests (34 geslaagd lokaal, CI-browsertests groen);
  - iOS-CI (run 50693516376): compileert, rooktest, UI-tests, Release zonder zelftest, en de camera-zelftest in de
    simulator groen op iPhone 17 Pro (iOS 26.5) en iPhone SE 2e generatie (iOS 26.2): eerste 6/6 pijlen goed,
    herstel na camera-uitval, app ±250 MB / ±4 % cpu. iOS 16.4–18 niet getest (niet op de runner);
  - de simulator ving twee fouten die Chromium niet zag (WebKit en `drawImage` met bronrechthoek; import in het
    zelftestscript), beide opgelost.
  - **Nog geen test met de echte camera of een echte iPhone.**
- **TestFlight (21 december 2026, V6 en V7 akkoord): 1.13.0 (95) staat in TestFlight voor de interne groep**
  (*OKKIE intern*; `INTERNAL_ONLY`, `IN_BETA_TESTING`, gecontroleerd met `asc=status`). Branch
  `release/autoscore-1.13.0` @ `031aad9`, run 50762341580. Geen App Store-versie, niet naar `main`. Buildgegevens,
  het hele traject en de instructie voor de LSC-camera: `docs/autoscore/TESTFLIGHT.md`.
  - Onderweg opgelost: certificaatlimiet (eenmalig `retire` bij die melding), p12 onleesbaar door OpenSSL 4.1.1 op de
    runner (nu vast 3DES/SHA1), camera-zelftest robuust op een vers oud simulatortoestel.
  - In een TestFlight-build staat het AutoScore-schuifje meteen bij Instellingen (uit); App Store-build ongewijzigd.
  - Logboek en momentopname op de instelpagina gaan in de app via het deelmenu; het logboek zonder camera-adres.
- **Ontwikkeling gestopt** (opdracht eigenaar, 21 december 2026) tot na de praktijktest met echte darts.
- **CI (21 december 2026):** `main` (PR #37) samengevoegd in deze branch; de eigen push-trigger `claude/autoscore-**`
  is vervallen. iOS-build en camera-zelftest voortaan via de pull request of handmatig (`workflow_dispatch`).
- **Open:** `docs/autoscore/VRAGEN.md`:
  - V5 (fysiek: camera tijdelijk ophangen aan USB-stroom);
  - V4 (stroom);
  - V1 (alleen voor de beugel).
- **Volgende stap:**
  1. eigenaar: TestFlight 1.13.0 installeren, camera koppelen (`TESTFLIGHT.md`), positie bepalen en de proef van 100
     pijlen vanaf de iPhone (V5);
  2. de ZIP analyseren (`tools/autoscore/proef-analyse.mjs --opnieuw`) en de motor verbeteren op echte beelden;
  3. een acceptatieproef van 300–400 pijlen;
  4. het beugelontwerp na de bewezen positie.
- **Bouwstenenbibliotheek (workbench):** beoordeeld. De camerabrug en de iOS-plugin (RTSP naar WebCodecs zonder
  dependencies) worden pas een kaart als ze met de echte camera bewezen zijn.
- **Volgende actor:** eigenaar (TestFlight installeren, camera koppelen volgens `TESTFLIGHT.md`, praktijktest), daarna
  AI (analyse van de proef-ZIP).

## Bezoekersteller in de webapp (16 november 2026, opdracht Martijn)
- `tools/build-app-site.mjs` zet `<script defer src="https://dashboard.denckh.nl/s.js" data-brand="okkie">` in de head
  van `dist-app/index.html` (alleen live-build). iPhone-/Android-build, bronpagina's en subpagina's blijven zonder.
- Privacy (okkiedarts.nl/privacy): *In het kort* + alinea `#bezoekersteller-app`. Moet live staan zodra de webapp telt.
- Volgorde: privacytekst via okkiedarts-site, webapp via okkie-app (PR met dezelfde index.html), marketing-dashboard
  PR #78 mergen en deployen (daarvoor worden tellingen van app.okkiedarts.nl stil geweigerd).
- Headers app.okkiedarts.nl (GitHub Pages, 16-11): geen CSP en geen Referrer-Policy (browserstandaard
  strict-origin-when-cross-origin), dus geen aanpassing nodig. Komt er ooit een CSP of `no-referrer`: zie
  marketing-dashboard (Origin wordt dan `null` in Safari/Firefox en de telling wordt geweigerd).

## 1.12.0: eigen clubtrainingen voorop (13 november 2026, opdracht Martijn)
- **Besluit:** de club bepaalt zelf wat er getraind wordt. Eigen clubtrainingen staan voorop; de vaste weekoefening
  blijft als optie die de beheerder zelf aanzet (standaard geen). Zie CHANGELOG 1.12.0 en `cloud/CLUB.md`.
- **Gewijzigd:** `club/club.js` (tabblad Trainingen eerst, startknop per clubtraining, Beheer → Vaste weekoefening
  (optioneel)), `cloud/src/club-extras.js` + `clubs.js` (automatisch meetellen ook bij eigen clubtrainingen),
  `js/app.js` (`#start=pijlenN`), teksten app/website/privacy/App Store, nieuwe schermafbeeldingen op /club.
- **Ook hersteld:** het clubrecord bij de weekoefening toonde bij scoretrainingen altijd 3,00 (rekende met punten als
  pijlen); nu het echte gemiddelde.
- **Getest (13 november):** unit 216, Worker 111, Playwright volledig 296 geslaagd (55 bewust overgeslagen), waaronder
  de nieuwe route *eigen clubtraining zonder weekoefening* op iPhone-, Android- en desktopformaat.
- **Uitgerold 13 november:** dartlog PR #28 (CI 6/6 groen) → `main`; webapp via okkie-app PR #1; website via
  okkiedarts-site PR #10 (`4b3d374`, terug: `57d719c`). Livecontrole op app.okkiedarts.nl met een tijdelijke testclub
  (11 punten: Trainingen eerst, geen tabblad Weekoefening, eigen training van 12 pijlen, scannen, *Gooi de clubtraining*,
  automatisch in de ranglijst met 60,00, geen scriptfouten); testclub en twee testaccounts daarna verwijderd (200).
- **iOS 1.12.0 (build 72)** uit `main` `85b2967` (run 72: build, rooktest, XCUITests, TestFlight), voorbereid en
  **ingediend bij App Review op 13 november 08:36 UTC** (inzending `6cc4213b`, `WAITING_FOR_REVIEW`), vrijgave
  automatisch na goedkeuring. Teksten: `appstore/release-1.12.0.json` (PR #29).
- **Worker niet uitgerold:** in de cloudomgeving OKKIE staat geen Cloudflare-token (Martijn kon er op 13 november geen
  geven). De app stuurt het resultaat daarom zelf in bij passende clubtrainingen zolang de server geen `exercises`
  teruggeeft (`js/club-auto.js`, `shareWithExercises`). Uitrollen zodra er toegang is:
  `cd cloud && npm run deploy:production` (geen migratie nodig). Tot dan telt automatisch meetellen bij eigen
  clubtrainingen niet voor wie nog iOS 1.11.0 gebruikt; zelf insturen werkt wel.

## Actuele stand (13 november 2026: 1.12.0 eigen clubtrainingen voorop live op web, iOS in review)
| Onderdeel | Live | Terugzetten |
|---|---|---|
| Webapp app.okkiedarts.nl | **1.12.0** (eigen clubtrainingen voorop), sinds 13 november 2026 (okkie-app PR #1 `9d618bb`, uit dartlog `85b2967`) | okkie-app `5387179` (1.11.0) terugzetten |
| Oude adres martijndbesten.github.io/dartlog | `main` van dartlog (1.12.0, via GitHub Pages) | tag `live-1.9.0` in dartlog (`d1f1ca0`) of `main` vóór `2d3878e` |
| Website okkiedarts.nl | /club, /club/uitnodiging (doel van de QR-code) en privacy 6a voor Club bij het bord, sinds 7 november 2026 (okkiedarts-site PR #9, `0047f33`) | okkiedarts-site `db71ae6` (vorige stand) |
| API (Worker `okkie-api`) | versie **`314fe827`** (7 november), D1-migraties t/m **0012** (`club_codes`) | `wrangler rollback ac052b34-92a9-4dd0-833c-cd79aaf0857d --env production`; `club_codes` mag blijven staan |
| iOS App Store | **1.11.0 (build 66)** openbaar sinds 8 november 2026 (nachtelijke goedkeuring; vastgesteld 05:13 UTC via de App Store Connect-API, `READY_FOR_SALE`), 4+: Club bij het bord. Daarvoor 1.10.0 (build 53, 7-11 19:54 UTC, eerste versie met Club) | — |
| iOS 1.11.0 | build **66** uit `main` `299b9d7`, ingediend 7-11 21:10 UTC (inzending `55473e0d`, `COMPLETE`), **live**. Getest: simulator + XCUITests + Release zonder testmodus (run 42410639230), update 1.8.0 → 1.11.0 met gegevens (run 42410640708) | Nieuwe versie met hogere build |
| Android-app | **voorbereid, niet gepubliceerd** (PR #24): CI bouwt APK/AAB en test in de emulator; Google Play-account, uploadsleutel en doelgroepkeuze liggen bij Martijn (`ANDROID-APP.md`) | — |

## Club bij het bord (1.11.0) live, 7 november 2026 (akkoord Martijn)
- **Wat:** QR-poster bij het bord (A4/A5), bordcode met *eerst goedkeuren* (standaard) of *direct toelaten*, persoonlijke
  uitnodiging (eenmalig, 14 dagen), scannen zonder profiel, startknop naar de weekoefening, **automatisch meetellen
  standaard UIT** (aparte keuze), waarschuwing in de browser dat browser en app geen spelers delen. Details:
  `cloud/CLUB.md` (*Club bij het bord*), CHANGELOG 1.11.0.
- **Volgorde:** PR #22 (6/6 checks groen) gemerged → productieback-up → migratie 0012 → Worker → webapp → website.
- **Back-up vóór 0012:** export `okkie-community-production-2026-11-07-voor-0012.sql` (24.748 bytes, sha256
  `428acea4…752ec1ff3`), in een lege SQLite volledig hersteld: 24 tabellen, aantallen gelijk aan live, integrity_check
  ok; migratie 0012 eerst op die herstelde kopie geproefd (bestaande club krijgt zijn hoofdcode, foreign_key_check leeg).
  De export stond alleen in de tijdelijke sessieomgeving (niet in Git: bevat gebruikersgegevens); het blijvende
  herstelpunt is de Time Travel-bookmark vooraf: `00000149-00000000-0000511c-68f10c1ff5c96063cd037733515300e4`
  (`wrangler d1 time-travel restore okkie-community --bookmark=… --env production`, alleen in nood).
- **Na de migratie:** inhoud-hash van clubs, club_members, members en stats identiek aan de back-up; de bestaande club
  (1 lid) heeft zijn eigen code als hoofd-bordcode met goedkeuring en is via die code bereikbaar.
- **Getest op staging (eerst) en productie:** `tools/club-bord-live-test.mjs` 25/25 (beide), `tools/ios/club-prod-test.mjs`
  (origin capacitor://localhost, iOS 1.10.0) 23/23, live browsertest webapp + website op iPhone- en Android-formaat
  16/16 (QR via okkiedarts.nl → Speel mee → naam → meedoen → training telt mee; bestaande speler, geen tweede profiel;
  zonder keuze niets automatisch; oude QR ongeldig na vernieuwen). Alle testaccounts en testclubs verwijderd;
  productie daarna: clubs 1, club_members 1, members 6, club_codes 1, stats 15 (= vóór de tests).
- **Lokaal/CI:** unit 210, Worker 108, Playwright volledig 288 geslaagd (51 bewust overgeslagen), CI PR #22 groen.
- **Bekend:** de staging-webapp (Workers static assets) kan vanuit de cloudsessie niet worden uitgerold (proxy vervangt
  het uploadtoken); productie gaat via GitHub Pages en is daar niet door geraakt.
- **iOS:** 1.10.0 goedgekeurd en live (7-11 19:54 UTC); 1.11.0 build 66 ingediend (21:10 UTC, akkoord Martijn) en **live sinds 8-11** (Apple keurde in de nacht goed).
- **Open:** nu 1.11.0 live is: `node tools/ios/asc-signing.mjs retire` (de workflow heeft hier geen knop voor; lokaal of via een aparte stap) (oude CI-certificaten `88RRWW9U5S` e.a.; het nieuwste, `YQXC3KY5SF` van build 66, blijft). Android: zie `ANDROID-APP.md`.

## iOS 1.10.0 ingediend (7 november 2026, akkoord Martijn)
- **Eerste inzending (build 33) afgekeurd door Apple: ITMS-90035 Invalid Signature.** Oorzaak (fout in onze
  workflow, sinds de eerste TestFlight-opzet): het tijdelijke distributiecertificaat werd direct na de upload
  ingetrokken; Apple controleert de handtekening opnieuw bij het indienen. Opgelost in `tools/ios/asc-signing.mjs`:
  na de upload wordt niets meer ingetrokken; oude CI-certificaten ruimt `node tools/ios/asc-signing.mjs retire` op
  (weigert zolang een versie bij Apple ligt of klaarstaat met een build; bewaart altijd het nieuwste). Nieuwe build
  **53** uit `release/ios-1.10.0` `e5b2a25` (appcode gelijk aan build 33), opnieuw ingediend: `WAITING_FOR_REVIEW`
  (inzending `29c6b0fb`; de oude inzending `e48126e2` is afgesloten). Certificaat `88RRWW9U5S` blijft geldig tot na
  vrijgave; daarna `retire`.
- **Build:** eerst 33 (uit `main` `a00288a`), na ITMS-90035 vervangen door **53** (zelfde appcode; de webbuild is
  byte-gelijk aan live app.okkiedarts.nl). 1.9.0 (build 31) is overgeslagen.
- **Ingediend via de API** (`tools/ios/asc-release.mjs`, workflow *OKKIE iPhone-app*, veld *asc*): versie 1.10.0
  aangemaakt, build gekoppeld (eerst 33, daarna 53), NL/EN-teksten (beschrijving met Club, *Wat is nieuw*, promotietekst, trefwoorden met
  "club"), 4 × 6 nieuwe screenshots uit de simulator (`appstore/screenshots/1.10.0/`), reviewnotities met Club-testroute,
  leeftijd: berichten/plaatsen **ja**, sociale media **nee**, gebruikersinhoud ja → **4+**. Onderbouwing: IOS-APP.md.
- **Getest vóór indienen:**
  - Echte update 1.8.0 → 1.10.0 in de simulator (`tools/ios/upgrade-test.sh`, input *updatetest*): Release-build
    van de bron van build 29 met 3 spelers, 5 trainingen, wedstrijd, instellingen, online profiel; daaroverheen 1.10.0.
    Bewijs uit de webviewopslag zelf (kopie telkens gewist): alles ongewijzigd, ook na herstart.
  - Club in productie vanuit de app-origin (`tools/ios/club-prod-test.mjs`): 23/23, testaccounts en club opgeruimd
    (gecontroleerd in D1: 0 restanten).
  - iOS-suite (build, rooktest, 10 XCUITests, Release zonder testmodus) groen; unit 203, Worker 98, web-e2e 255.
- **Website** (okkiedarts-site PR #8): App Store-badge aan, iPhone-installatie via de App Store, privacy 6a/7 aangevuld.
- **Open (Martijn):** EU-handelaarsstatus staat op "geen handelaar" terwijl OKKIE. een product is van de eenmanszaak
  Denckh. (KvK); dat is een juridische keuze in App Store Connect → App-informatie. App Privacy-labels kloppen al
  (gecontroleerd op de App Store-pagina).

## 1.10.0 — Gericht oefenen, Vandaag oefenen, website (live sinds 2 november 2026)
Wat er is gebouwd (details in CHANGELOG.md):
- **Gericht oefenen** onder Trainen (`js/drills.js`, `js/drill-views.js`): Bob's 27, 121 Checkout, Rond de klok
  alles/dubbels/triples. Opslag in `data.drills` met het doel per beurt of pijl; `data.trainings` blijft ongewijzigd,
  zodat oudere versies (web 1.9.0, iOS 1.8.0/1.9.0) een back-up of overzetcode uit 1.10.0 niet afkeuren
  (getest met de 1.9.0-code in `tests/fixtures/v1.9.0/`). Overzetcode: oefeningen hebben een eigen vingerafdruk
  (`drillsFingerprint`), de bestaande vingerafdruk is ongewijzigd.
- **Vandaag oefenen** (`js/coach.js`): vaste regels met drempels, altijd een *Waarom?*; **weekdoel** (standaard 3)
  vervangt de dagteller op het startscherm. Reeks-badges blijven, geen meldingen, geen confetti. `motivation.js` bijgewerkt.
- **Snelle fixes:** eerdere beurt aanpassen (training en wedstrijd); beurttotaal in X01-wedstrijden (`logic.totalToDarts`).
- **Club:** Bob's 27 en 121 Checkout als weekoefening, resultaat uit de oefening (alleen de eindscore), clubrecord per
  oefening (`record` in de weekoefening-respons). Migratie **0011** bouwt `club_challenges`, `club_results` en
  `club_feed` opnieuw op met de nieuwe soorten (zonder cascadeverlies; `cloud/tests/migratie-0011.test.js`).
  De clubweek liep al van maandag t/m zondag (sluit zondag 22:00); dat is zo gebleven.
- **Website:** "Gratis. Geen reclame. Geen abonnement." bovenaan, Club direct onder de hero, pagina **Over OKKIE.**
  (`ontdek/over/`), blok *Gericht oefenen / Vandaag oefenen* en de officiële App Store-badge achter schakelaars in
  `ontdek/site-config.json` (`release110`, `appStoreApproved`, beide `false`).
- **iOS:** alleen `MARKETING_VERSION` naar 1.10.0 (de releasetest eist gelijk aan package.json). Build 31 en versie
  1.9.0 in App Store Connect zijn niet aangeraakt; niets ingediend. De code van build 31 staat op `main` `fe86a8b`.

Staging (alleen proef, niet vindbaar):
- App: https://okkie-app-staging.zaalverhuur-sion.workers.dev (praat met de staging-API)
- Website-voorbeeld (alle schakelaars aan): https://okkie-site-staging.zaalverhuur-sion.workers.dev
- API: `okkie-api-staging` versie `6d5887d9` (terug: `96725587`); staging-D1 migratie 0011, back-up vooraf
  `C:\Users\matty\okkie-backups\okkie-community-staging-2026-11-01-voor-0011.sql`.

Getest (werkelijk gedraaid, 1-2 november 2026):
| Suite | Waar | Resultaat |
|---|---|---|
| Unit-tests app (`npm test`, o.a. drills 12, coach 9, compatibiliteit 7, website 3) | lokaal Windows, Node 24 | 198 geslaagd, 0 mislukt |
| Cloud/Worker-tests (`cloud: npm run check`, o.a. migratie 0011 en Club-oefeningen) | lokaal | 98 geslaagd, 0 mislukt |
| Browsertests (Playwright, iPhone/Android/desktop, incl. `gericht.spec.js`) | CI op PR #16 | 282 geslaagd, 0 mislukt, 51 bewust overgeslagen |
| Browsertests lokaal: gericht, club, regressie, statistieken, weggooien, site (3 profielen) | lokaal Windows | 125 geslaagd, 0 mislukt, 7 overgeslagen |
| Staging-app doorloop (23 controles: oefeningen, beurt aanpassen, beurttotaal, coach, weekdoel) | mobiel en desktop | alles OK, geen JS-fouten |
| Staging-API Club (tijdelijke club en accounts, daarna verwijderd) | okkie-api-staging | OK; ranglijst/clubrecord live niet te zien omdat de week zondag 22:00 dicht ging (wel in de cloudtests) |
| Websitevoorbeeld staging (noindex, volgorde, badge, Over OKKIE., footer) | mobiel en desktop | OK |

Bouwstenen: gebruikt B45, B47, B49, B50, B51, B52, B55, B57, B59, B97; bijgewerkt B45, B50, B51, B57 (workbench PR #104,
gemerged en op `main` gecontroleerd); nieuw: geen kaart.

### Livegang 2 november 2026 (akkoord Martijn)
1. PR #16 volledig groen (6/6 checks, ook na de laatste commit `acc21bd` met de nieuwe tekst Over OKKIE.).
2. **Productieback-up vóór 0011:** `C:Usersmattyokkie-backupsokkie-community-production-2026-11-02-voor-0011.sql`
   (21.450 bytes, sha256 `01b629e7…e55e8c3`), lokaal volledig ingelezen: 24 tabellen, aantallen gelijk, integrity_check ok.
   Time Travel-bookmark vooraf: `00000116-00000000-00005117-532360620414f194af837586cdb5ff44`.
3. **Aantallen vóór → na migratie → na live Club-test (opgeruimd):** clubs 0/0/0, club_members 0/0/0,
   club_challenges 0/0/0, club_results 0/0/0, club_feed 0/0/0, members 4/4/4, stats (gedeelde trainingscijfers)
   13/13/13, usage_days 19/19/19, public_consents 1/1/1, admin_audit 4/4/4, app_flags 9/9/9; alle overige tabellen 0;
   d1_migrations 10 → 11. Inhoud-hash van clubs, club_members, club_challenges, club_results, club_feed, members en
   stats ongewijzigd; foreign_key_check leeg, quick_check ok. Er stonden op productie nog geen clubs.
4. **Productie-API** `ac052b34` (vorige `2c08abdf`). Live Club-test met tijdelijke accounts en club (24/24 OK):
   Bob's 27 als weekoefening, foute invoer geweigerd, ranglijst en clubrecord (412) live, 121 Checkout in de feed,
   buiten 121-130 geweigerd, 121 voor volgende week, niet-leden 404, daarna alles verwijderd.
5. **Webapp** gepubliceerd; live gecontroleerd (27 controles, mobiel met bestaand profiel uit 1.9.0 en desktop):
   update opgehaald, bestaande gegevens byte-gelijk (eerste run), Vandaag oefenen met *Waarom?*, weekdoel, Bob's 27
   helemaal gespeeld en opgeslagen, 121 Checkout met uitgooi-advies, klok dubbels, scoretraining met beurt aanpassen,
   clubpagina, geen JS-fouten.
6. **Website:** `release110` aan (dartlog PR #17) na de live controle van app en API; `appStoreApproved` uit, want
   de app staat nog niet openbaar in de App Store (iTunes-lookup 0 resultaten, App Store-pagina 404). Live
   gecontroleerd op mobiel en desktop (Over OKKIE., footer, privacy-link, geen badge, geen JS-fouten).
7. **Nog open:** `appStoreApproved` aanzetten zodra de app openbaar staat; iOS 1.10.0 indienen na 1.8.0 (1.9.0 overgeslagen);
   maildienst voor nieuwe clubs; besluit dagteller.

## iOS 1.10.0 naar de App Store (akkoord Martijn, 2 november 2026)
- **Volgorde:** 1.8.0 (build 29) wacht op review en gaat na goedkeuring automatisch live. Daarna: openbare downloadlink
  controleren (iTunes-lookup `id=6829301399&country=nl` geeft een resultaat, App Store-pagina 200), dan pas
  `appStoreApproved` aan op okkiedarts.nl; daarna versie 1.10.0 aanmaken met build 33, teksten uit
  `appstore/APPSTORE-TEKSTEN.md`, reviewgegevens van 1.8.0, en direct indienen. **1.9.0 wordt overgeslagen** (build 31
  nooit ingediend; er bestaat geen 1.9.0-versie in App Store Connect).
- **Tests build 33:** simulatorbuild + rooktest + 10/10 XCUITests, waaronder `test09_GegevensBehoudenNaUpdate`
  (runs 41401573215 en 41415754166); productie-API staat `capacitor://localhost` toe.
- **App Privacy:** gecontroleerd in App Store Connect (2-11-2026), al correct gepubliceerd. Gekoppeld: naam, foto's of
  video's (clublogo), gameplay-inhoud, overige gebruikersinhoud (clubtrainingen), gebruikers-ID — alle voor
  appfunctionaliteit. Niet gekoppeld: e-mailadres, klantenservice, overige diagnose (appfunctionaliteit),
  productinteractie (analyse). Geen tracking.
- **EU-handelaarsstatus:** geen melding over een ontbrekende status in de beschikbaarheid (ook Frankrijk niet);
  rechtstreeks via de API niet uit te lezen.

### Leeftijdsclassificatie: nieuwe vragen over social media (besluit Martijn, 2-11-2026)
Antwoorden: **social media Nee**, **door gebruikers gemaakte inhoud Ja**, **leeftijdscontrole Nee**, classificatie blijft
**4+**, officiële **Kids-categorie niet** activeren (4+ is iets anders dan de Kids-categorie).

Redenering (gecontroleerd in `cloud/src/clubs.js`, `cloud/src/club-extras.js` en `club/club.js`):
- OKKIE. Club is een besloten clubomgeving: alleen leden die een beheerder heeft goedgekeurd zien de club. Geen openbare
  profielen, geen volgen, geen chat of berichten.
- De Clubfeed bevat alleen gestructureerde trainingssamenvattingen (soort, darts, punten, hoogste). Er is geen tekstveld,
  geen reactie- of like-functie en geen doorstuur- of deelknop bij feedberichten. Een lid kan alleen een eigen training
  delen, een eigen bericht verwijderen of een ander lid verbergen; de beheerder kan elk bericht verwijderen. Feedberichten
  worden na 60 dagen gewist.
- Vrije tekst bestaat alleen als bijnaam, club- en teamnaam, en clubtrainingen en het clublogo — die laatste twee alleen
  door beheerder of teamcaptain. Dat valt onder *door gebruikers gemaakte inhoud: Ja* (stond al zo).
- De 16+-regel van Club is een zelfverklaring, geen leeftijdscontrole; daarom *leeftijdscontrole Nee*.
- **Opnieuw voorleggen** aan Martijn als Club ooit reacties, berichten of vrij posten krijgt.

## Historie: iOS-testfase 1.8.0

Stand: 1 november 2026 · gemerged in `main` (PR #9) · TestFlight build 20 intern, handmatig getest · zie ook IOS-APP.md (*Automatische UI-tests*).

## Wat er is gedaan
- **XCUITests** van de echte iPhone-app (target `OKKIEUITests`, gedeeld scheme `App`): tien scenario's — eerste
  installatie, onboarding, training invoeren en afronden, gemiddelden/statistieken/badges, instellingen bewaren,
  lopende training hervatten, annuleren zonder opslaan, offline trainen, gegevens na een update, uitleg/Darters openen.
- **Testmodus alleen in Debug** (`-OKKIEUITest`): schone opslag in de simulator, vaste verzonnen testdata
  (`tools/ios/uitest-fixture.mjs` → `ios/App/OKKIEUITests/Fixture.swift`), geen netwerk buiten de app (nooit de
  productie-API), JavaScript-fouten laten de test falen.
- **CI** (`.github/workflows/ios.yml`): UI-tests na de rooktest; `tools/ios/check-tests.sh` faalt bij gefaalde of
  overgeslagen tests, minder dan `UITEST_MIN` (10) en ontbrekende scenario's (`UITEST_REQUIRED`);
  `tools/ios/check-release.sh` bouwt Release en controleert dat de testmodus er niet in zit (tegenproef op Debug).
  Artefact *ios-simulator-rooktest*: `uitests.xcresult` (schermafbeelding per test), logs, rooktest.
- **App-fout gevonden en opgelost:** uitleg en Darters openden in de iPhone-app als wit scherm (Capacitor-router).
  `OKKIERouter` in `SceneDelegate.swift`. Niet in TestFlight-build 11; zit in de volgende build.

## Testresultaten (werkelijk gedraaid)
| Suite | Waar | Geslaagd | Mislukt | Overgeslagen |
|---|---|---|---|---|
| XCUITests (10 scenario's, verplichte namen 10/10) | CI run 41293721810, `macos-26`, commit `8de97a3` | 10 | 0 | 0 |
| Rooktest simulator (4 scenario's) | idem | ✔ **alleen na herpoging** (zie hieronder) | — | — |
| Release zonder testmodus (`check-release.sh`) | idem | ✔ Release: 0 markeringen · tegenproef Debug-dylib: 4 | — | — |
| Unit-tests app (`npm test`) | lokaal Windows, Node 24 | 156 | 0 | 0 |
| Cloud/Worker-tests | lokaal | 66 | 0 | 0 |
| Browsertests (Playwright, 3 profielen) | lokaal + CI op PR #9 | 255 | 0 | 51 (bewust per profiel via `test.skip`) |
| **Handmatig op echte iPhone** (Martijn) | TestFlight intern, build 20 (1.8.0), 1 november 2026 | ✔ "de app werkt goed" | — | geen details over specifieke schermen bekend |

Eerdere runs (41286432077, 41287820322, 41290961555, 41292351632) faalden op testfouten die zijn hersteld
(selectors, verwachte teksten) en op de echte app-fout (wit scherm uitleg/Darters).

## TestFlight build 20 (1 november 2026)
Gebouwd en geüpload vanaf `main` `183a360` (run 41299410715; simulatortests en UI-tests in dezelfde run groen,
rooktest zonder herpoging). Door Apple verwerkt (VALID), interne test (IN_BETA_TESTING) voor groep *OKKIE intern*;
geen externe testers, geen App Store-review. Exportnaleving zoals build 11 (`ITSAppUsesNonExemptEncryption = false`).
Martijn heeft build 20 op zijn iPhone geïnstalleerd en meldt: **de app werkt goed**. Welke schermen zijn bekeken en
of het een update over build 11 was, is niet bekend.

## Open punten
- **Rooktest-herpoging** (hieronder): instabiliteit niet opgelost, alleen gemaskeerd.
- **Echte app-update niet aantoonbaar getest:** niet automatisch (XCUITest) en ook niet bevestigd bij de handmatige
  test van build 20.
- ~~Webversie 1.8.0 wacht op akkoord~~ — opgelost: web 1.8.0 en daarna 1.9.0 zijn live (zie *Actuele stand*).

## Bekende instabiliteit (niet opgelost)
- **Rooktest, eerste start na het opstarten van de simulator:** in run 41287820322 (poging 1) startte de app niet op
  de voorgrond en laadde daarna de webview niet; dezelfde commit slaagde bij een herhaling. `tools/ios/smoke.sh`
  probeert een hangende start nu één keer opnieuw en geeft dan een `::warning::`. De oorzaak is onbekend (vermoedelijk
  een trage simulator); de herpoging maskeert die. **In de laatste groene run (41293721810) slaagde de rooktest alleen dankzij deze herpoging**
(`::warning::0-nieuw: webview niet geladen bij de eerste start, nieuwe poging`). In run 41290961555 en 41292351632
was geen herpoging nodig. Vervolg: oorzaak onderzoeken (bijv. simulator vooraf opwarmen of `bootstatus` + wachten op
SpringBoard) en de herpoging daarna weer verwijderen.

## Niet automatisch gedekt
- Een echte update van build 11 naar een nieuwere build (XCUITest kan geen oudere build installeren); getest is
  dezelfde container met eerdere gegevens en een gewiste webviewopslag met herstel uit de duurzame kopie.
- Trillen, geluid, spraak, delen, back-up via Bestanden, Darters online (bewust geen productie-API), echte toestellen.
  Korte handmatige lijst: IOS-APP.md, *Met de hand op de iPhone*.

## Niet gedaan (bewust)
(Destijds:) geen webrelease 1.8.0 — inmiddels live, zie *Actuele stand*. Geen externe TestFlight-test of App Store-review (wel build 20
intern, op verzoek van Martijn), niets aan productie-API,
stagingworker of PR #7, geen betaalde diensten.

## Bouwstenen
Gebruikt: patroon `scripts/check-tests.sh` (modus xcode) uit tijd-gezinsapp, overgenomen en uitgebreid in
`tools/ios/check-tests.sh` (zelfde eigenaar; geen bibliotheekkaart). Gewijzigd: geen. Toegevoegd: geen kaart.
Kandidaat voor de bibliotheek (eigen `bibliotheek/*`-PR, nog niet gedaan): "XCUITest voor Capacitor-apps" —
Debug-only testmodus met netwerkblokkade en JS-foutmelder, controle op aantal + verplichte scenario's, Release-check
met tegenproef, en de Capacitor-router voor map-pagina's.

## OKKIE. Club: LIVE sinds 1 november 2026 (1.9.0); hieronder eerst de geschiedenis van de proef

Stand 1 november 2026. Concept: Claude Doc *OKKIE. Club – onderzoek en concept*. Technisch: `cloud/CLUB.md`.

- **Gebouwd:**
  - backend `cloud/src/clubs.js` met migratie `0009_clubs.sql`;
  - clubscherm `club/` en `js/club-share.js`;
  - QR-code lokaal (`js/vendor/qrcode.mjs`, MIT).
- **Uit:**
  - server: `CLUBS_ENABLED` alleen exact `"true"`; productie `"false"`, en migratie 0009 is in productie niet uitgevoerd;
  - app: `CLUB_OPEN = false` buiten localhost;
  - een club aanmaken kan alleen met een eenmalige proefclubcode (secret `CLUB_PILOT_CODES`).
- **Staging:**
  - Worker `okkie-api-staging` aangemaakt en gedeployd (versie `1cb563ac`), migratie 0009 op `okkie-community-staging`;
  - `/v1/health` meldt `clubs: true`;
  - **nog niet gezet:** het secret `CLUB_PILOT_CODES` op staging (het veiligheidsfilter weigerde dat), dus op staging kan
    nog niemand een club aanmaken.
- **Tests (lokaal):**
  - cloud 85/85, waarvan 18 voor Club: clubscheiding op alle routes, rollen, verwijderen, functievlag, 16+, tijd;
  - app-unit 163/163;
  - browser 261 geslaagd, 0 mislukt, 51 bewust overgeslagen (inclusief 6 Club-tests);
  - mutatietest: zonder de clubfilters falen de tests.
- **Uitbreiding (1 november 2026):**
  - clubprofiel: naam en logo (in de app verkleind tot 256 × 256, opslag in D1, alleen voor leden, standaardlogo
    met initialen, te melden);
  - eigen clubtrainingen: score met eigen aantal pijlen, rond de klok, doel-oefening en checkout-reeks, met een
    periode, voor de hele club of een team en met een eigen ranglijst;
  - migratie 0010 (nog niet op staging uitgevoerd).
- **Nog open vóór een proefclub:**
  1. privacyverklaring: paragraaf over OKKIE. Club;
  2. de app synchroniseert de weekcijfers voor de vorm alleen als het profiel bestaat, dus checkout-percentages
     ontbreken in het captain-overzicht;
  3. de proefclubcodes uitdelen;
  4. publiceren van API, app en web alleen na akkoord van Martijn.
- **Bouwstenen:**
  - gebruikt: B55 (besloten groepen: 404 voor niet-leden, rollen, opruimen bij verlaten), B57 (Worker, D1-testshim,
    vlaggen) en B84 (QR met `qrcode-generator`);
  - gewijzigd: geen kaart;
  - kandidaat-kaart (nog niet ingediend): "besloten clubs met rollen, goedkeuring en weekranglijst in Amsterdamse tijd".

## Fout in de UI-testmodus (gevonden en opgelost op 1 november 2026)

- **Wat er mis was:** de netwerkblokkade, de offline-stand en de JS-foutmelder van de UI-testmodus zijn **nooit
  actief geweest**. Capacitor vervangt na `webViewConfiguration(for:)` de `userContentController`
  (`CAPBridgeViewController.prepareWebView`); het daar toegevoegde script ging daardoor verloren.
- **Gevolg:**
  - alle UI-testruns sinds de invoering bereikten de productie-API;
  - tot de Worker-deploy van 1 november (`capacitor://localhost` toegestaan) weigerde de API de app via CORS: er
    kwam alleen leesverkeer aan, en schrijfverzoeken werden al bij de preflight geweigerd;
  - na de deploy hebben de UI-testruns 24 en 25 dagtellerseintjes in productie geteld: op 1 november staan bij
    versie 1.8.0 30 keer geopend en 30 nieuwe toestellen, het grootste deel uit de simulator;
  - niet gecorrigeerd: dat wacht op een besluit van Martijn.
- **Hersteld:**
  - het script wordt nu toegevoegd in `webView(with:configuration:)`;
  - het zet een onzichtbaar tekstelement `okkie-uitest-actief`, en elke test faalt zonder dat element;
  - test10 faalt als Darters echte gegevens toont;
  - `check-release.sh` controleert ook op het nieuwe kenmerk.
- **Bewijs:** run 41323444069 had 10/10 tests geslaagd, met de testmodus per test aangetoond. De dagteller liep
  tijdens die run niet op met testtoestellen (+3 in een uur, passend bij echte gebruikers van de 1.8.0-webversie).

## OKKIE. Club live (1 november 2026)

- **API:**
  - productie-Worker `2c08abdf`, `CLUBS_ENABLED="true"`, migraties 0009 en 0010;
  - vooraf een export en een Time Travel-bookmark (zie `cloud/CLUB.md`, Terugzetten);
  - live getest met tijdelijke accounts en een tijdelijke club, daarna opgeruimd; tellingen gelijk aan vooraf.
- **Webapp 1.9.0** op app.okkiedarts.nl (okkie-app `a97eb29`, terug: tag `live-1.8.0`):
  - kaart Club op het startscherm en verwijzing bij Darters;
  - bestaande gegevens blijven bewaard (live gecontroleerd).
- **Website:**
  - privacyverklaring 6a, Club in de navigatie, beginpagina, /club/ live, /club/uitnodiging/;
  - terugzet-tags `live-voor-club-privacy` en `live-voor-club-live`.
- **iOS 1.9.0:** App Store-geschikte TestFlight-build gemaakt. Indienen pas na goedkeuring van 1.8.0 (die wachtte
  op 1 november nog op review). Teksten en App Privacy-wijzigingen staan in `appstore/APPSTORE-TEKSTEN.md`.
- **Blokkade:** een e-mail bij elke nieuwe club kan pas met een maildienst. Nu: sectie Clubs in de besloten inbox.
