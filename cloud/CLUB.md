# OKKIE. Club (proef)

Besloten clubruimte per dartvereniging: **eigen clubtrainingen** die de club zelf maakt (naam, oefening, aantal pijlen,
looptijd), elk met een eigen ranglijst; vormranglijst (gemiddelde laatste 4 weken), teams met captain-overzicht en een
clubfeed. De vaste weekoefening (ranglijst sluit zondag 22:00) is sinds 1.12.0 een optie die de beheerder zelf aanzet;
OKKIE. schrijft geen weekopzet voor (besluit Martijn, 13 november 2026). Automatisch meetellen telt mee bij elke open
clubtraining waar de training bij past (`autoExerciseResults`, scoretraining met hetzelfde aantal pijlen of rond de klok). Concept: Claude Doc
*OKKIE. Club – onderzoek en concept* (1 november 2026). Code: `src/clubs.js`, migratie `migrations/0009_clubs.sql`,
tests `tests/clubs.test.js`.

**Bewust niet:** competitiescores, openbare ranglijsten, chat. **MVP alleen 16+.**

## Aan/uit en proefclubs

| Instelling | Staging | Productie |
|---|---|---|
| `CLUBS_ENABLED` (var, alleen exact `"true"` opent) | `"true"` | `"true"` sinds 1 november 2026; migraties 0009 en 0010 uitgevoerd |
| Oprichten | iedereen van 16+ | iedereen van 16+ (geen proefclubcode meer) |

- Vlag uit: `/v1/clubs*` geeft 404, registreren met een club- of proefclubcode geeft 403, `/v1/health` meldt `clubs: false`.
- Een club aanmaken kan alleen met een proefclubcode, en elke code werkt één keer (`app_flags`: `clubpilot:<sha256>`).
  Martijn geeft per proefclub één code aan de contactpersoon.
- `CLUB_TEST_NOW` bestaat alleen voor tests (vaste tijd) en staat nooit in `wrangler.toml` (dat bewaakt `tests/omgevingen.test.js`).

## Staging om te proberen

- **Webapp:** https://okkie-app-staging.zaalverhuur-sion.workers.dev, een statische Worker (`tools/staging-app/wrangler.toml`,
  bouwen met `OKKIE_APP_STAGE=test`). Hij praat alleen met `okkie-api-staging` en de staging-D1; op dat adres staat
  `CLUB_OPEN` aan. Gegevens op dit adres staan los van app.okkiedarts.nl.
- **API:** `okkie-api-staging` (Club-branch), migraties tot en met 0010; secret `CLUB_PILOT_CODES` gezet (codes lokaal bij
  Martijn, niet in git).
- **Back-up vóór 0010:** `okkie-backups/okkie-community-staging-2026-11-01-voor-0010.sql`.

## Datamodel (D1)

| Tabel | Inhoud |
|---|---|
| `clubs` | naam, uitnodigingscode (8 tekens, zonder 0/O/1/I/L, ook als QR), max. 150 leden |
| `club_members` | rol `admin`/`captain`/`member`, status `pending`/`active`, team |
| `club_teams` | naam, captain |
| `club_challenges` | één weekoefening per club per week (maandag, Europe/Amsterdam): `score30`, `score60`, `score99`, `clock` |
| `club_results` | beste resultaat per lid per weekoefening: punten, of pijlen bij rond de klok |
| `club_feed` | alleen trainingen die het lid per training zelf deelt; 60 dagen bewaard |

Per training gaan alleen de soort, het aantal pijlen, de punten en de hoogste beurt naar de server. Nooit losse
pijlen. De vormranglijst gebruikt de weekcijfers die de app al synchroniseert (`stats`, `week:*`).

## Toegang (afgedwongen in `clubs.js`, getest)

- Een club bestaat alleen voor haar **actieve** leden. Voor alle anderen (wachtende aanvrager, verwijderd lid, lid van
  een andere club, verzonnen ID) geven alle routes 404 zonder gegevens.
- Elke query op clubgegevens filtert op `club_id` én op een actief lidmaatschap van de vrager in die club. De tests
  controleren dit op alle 16 routes van een andere club. Een mutatietest (filters tijdelijk weghalen) laat de tests falen.
- Beheerder: leden goedkeuren, afwijzen en verwijderen, rollen en teams, code vernieuwen, weekoefening kiezen,
  resultaten en feedberichten verwijderen, club opheffen. De laatste beheerder kan zichzelf niet degraderen.
- Captain: het overzicht van zijn eigen team (vorm over 4 weken, trainingen, resultaat van de weekoefening).
- Lid: club, ranglijsten en feed bekijken, eigen trainingen delen, eigen resultaat of bericht verwijderen.

## Clubprofiel en eigen clubtrainingen (`src/club-extras.js`, migratie 0010)

- **Clubnaam:** alleen de beheerder wijzigt hem (`PATCH /v1/clubs/:id`), met dezelfde naamcontrole.
- **Clublogo:**
  - de app accepteert alleen JPG of PNG tot 1 MB, snijdt vierkant bij, verkleint naar 256 × 256 en slaat op als
    JPEG (dat haalt EXIF en GPS weg, zoals B71);
  - de server accepteert alleen echte JPEG/PNG (gecontroleerd op de eerste bytes en de opgegeven soort), hoogstens
    200 kB, PNG hoogstens 512 px;
  - opslag in D1 (`club_logos`): geen extra Cloudflare-dienst nodig; R2 kan later achter dezelfde routes;
  - `GET /v1/clubs/:id/logo` werkt alleen met het token van een actief lid (`Cache-Control: private`);
  - zonder logo toont de app de initialen van de club;
  - clubnaam en logo zijn te melden via "Meld de clubnaam of het logo" (Leden).
- **Clubtrainingen** (`/v1/clubs/:id/exercises`):
  - aanmaken: de beheerder voor de hele club of een team; een captain alleen voor zijn eigen team;
  - velden: naam, uitleg (hoogstens 200 tekens), type, instellingen, start- en einddatum (hoogstens 56 dagen,
    sluit op de einddatum om 22:00 Amsterdam), en hele club of team; hoogstens 10 lopende per club;
  - typen:
    - `score`: eigen aantal pijlen, 9 tot 300;
    - `clock`: rond de klok;
    - `target`: N pijlen op één vak, bijv. D16;
    - `checkout`: 1 tot 10 uitgooibare waarden;
  - score en klok stuurt de speler in vanuit een echte training op de telefoon; doel en checkout voert hij zelf in
    als aantal treffers, en de ranglijst toont dat dat handmatig is;
  - zichtbaarheid: een clubbrede training ziet elk lid; een teamtraining alleen dat team, zijn captain en de
    beheerders; andere clubs zien niets (404);
  - per training een eigen ranglijst met het beste resultaat per lid;
  - club verlaten wist ook deze resultaten.

## Verlaten en verwijderen

- **Club verlaten** (`DELETE /v1/clubs/:id/me`): lidmaatschap, weekresultaten en feedberichten in die club worden
  gewist. Andere clubs en de trainingen op de telefoon blijven.
- Vertrekt de laatste beheerder, dan wordt een captain beheerder, anders het langst zittende lid. Is er niemand meer,
  dan verdwijnt de club met alles.
- **Account verwijderen** (`DELETE /v1/me`, ook door beheer of de opschoning): uit alle clubs, met alle clubgegevens.
- **Club opheffen** door een beheerder: alle leden, teams, oefeningen, resultaten en feed weg; accounts blijven bestaan.
- Melden en verbergen werkt in de app zoals bij Darters (verbergen op het toestel, melden per e-mail). Daarnaast kan
  de beheerder een resultaat, een bericht of een lid verwijderen.

## API

Alle routes behalve `preview` vereisen een bearer-token. Schrijven kan alleen vanaf `ALLOWED_ORIGINS`.

| Methode en pad | Wie |
|---|---|
| `POST /v1/clubs/preview` `{code}` → naam en aantal leden | iedereen (met rate limit) |
| `GET /v1/clubs` → mijn clubs (ook openstaande aanvragen) | ingelogd |
| `POST /v1/clubs` `{name, pilotCode, consent:true}` | 16+ met proefclubcode |
| `POST /v1/clubs/join` `{code, consent:true}` → aanvraag | 16+ |
| `GET /v1/clubs/:id` → club, leden, teams, weekoefening met ranglijst (code alleen voor beheerders) | lid |
| `PATCH` / `DELETE /v1/clubs/:id`, `POST /v1/clubs/:id/code` (vernieuwt de hoofd-bordcode) | beheerder |
| `GET /v1/clubs/:id/codes`; `POST …/codes` `{kind:'board'\|'personal', label?, direct?, teamId?}` | beheerder |
| `PATCH …/codes/:code` `{label?, direct?, teamId?}`, `POST …/codes/:code/renew`, `DELETE …/codes/:code` | beheerder |
| `GET /v1/clubs/:id/requests`, `POST /v1/clubs/:id/requests/:handle` `{approve}` | beheerder |
| `PATCH /v1/clubs/:id/members/:handle` `{role?, teamId?}`, `DELETE …` | beheerder |
| `POST /v1/clubs/:id/teams`, `PATCH` / `DELETE …/teams/:teamId` `{name?, captain?}` | beheerder |
| `GET /v1/clubs/:id/teams/:teamId` → captain-overzicht | captain van dat team, beheerder |
| `PUT /v1/clubs/:id/challenge` `{kind, week?:'next'}`; `GET …/challenge?week=previous\|next` | beheerder; lid |
| `POST /v1/clubs/:id/trainings` `{training:{trainingId,kind,darts,points,high}, feed, challenge: true\|false\|'auto'}` | lid |
| `DELETE /v1/clubs/:id/results/:handle` (lopende week) | eigen resultaat, of beheerder |
| `GET /v1/clubs/:id/feed`, `DELETE …/feed/:itemId` | lid; eigen bericht, of beheerder |
| `GET /v1/clubs/:id/form` → vormranglijst (min. 30 pijlen in 4 weken) | lid |
| `DELETE /v1/clubs/:id/me` → club verlaten of aanvraag intrekken, met wissen | lid of aanvrager |

`preview` geeft sinds Club bij het bord ook `code: {kind, direct, label}`; `join` geeft `status: 'active'` bij een
directe bordcode of persoonlijke uitnodiging.

Registreren voor Club: `POST /v1/register` `{nickname, age:'adult', clubCode}` of `{…, pilotCode}`. Dit geeft altijd
een niet-openbaar profiel.

## Club bij het bord (kantine, clubhuis): codes en QR-codes (migratie 0012)

Doel: club aanmaken → QR-poster bij het dartbord → leden scannen → hun scores tellen automatisch mee.

- **`club_codes`**: meerdere toegangscodes per club. `board` = clubcode bij het bord (8 tekens, onbeperkt bruikbaar,
  `auto_approve` 0 = eerst goedkeuren (standaard, gedrag van 1.10.0), 1 = direct meedoen). `personal` = persoonlijke
  uitnodiging (10 tekens, `max_uses` 1, verloopt na 14 dagen, altijd direct lid). Grenzen: `CODE_LIMITS` (10 bordcodes,
  25 open uitnodigingen per club).
- **Vernieuwen** = nieuwe rij met dezelfde instellingen, oude rij weg: de oude QR-code en geprinte posters werken direct
  niet meer. Ongeldig maken = rij weg. De hoofd-bordcode kan niet weg, alleen vernieuwd worden.
- **Compatibel:** `clubs.invite_code` blijft gelijk aan de hoofd-bordcode, zodat iOS 1.10.0 (`inviteCode`, `POST /code`)
  blijft werken. Vangnet: een club met een `invite_code` zonder rij in `club_codes` (aangemaakt door de oude Worker
  tussen migratie en deploy) krijgt die rij bij het eerste gebruik alsnog, met goedkeuring.
- **Eenmalig gebruik** wordt vóór het lidmaatschap voorwaardelijk vastgelegd (`uses < max_uses`), zodat twee spelers met
  dezelfde uitnodiging niet allebei binnenkomen. De dagelijkse opschoning wist verlopen en gebruikte uitnodigingen.
- **Automatisch meetellen** (`js/club-auto.js`, per speler per club op het toestel, **standaard uit**; alleen na een aparte, expliciete keuze):
  na elke training `POST …/trainings` met `feed: true, challenge: 'auto'` (telt mee als hij bij de open weekoefening
  past, anders alleen feed, zonder fout). Alleen trainingen van ná het aanzetten, hoogstens 14 dagen terug; de
  weekoefening alleen met trainingen van de lopende week (anders zou een training van vorige week voor deze week
  tellen). Wachtend lid (404) of offline: blijft staan en gaat later mee (bij het openen van de app of de club).
- **Voorbereid, nog niet in de app:** `team_id` per code (wie via de jeugd-QR binnenkomt, komt in team Jeugd) en
  meerdere bordcodes met een label (bord 2, bovenzaal). De API en het beheerscherm ("Meer borden of groepen") kunnen het
  al; een teamkeuze per code zit nog niet in het scherm.
- **App:** `club/club.js` (QR-flow: club herkennen → speler kiezen of maken → meedoen → "Gooi de weekoefening",
  beheer met twee blokken: QR-code bij het bord en Persoonlijke uitnodiging), `club/poster.html` (A4/A5, printen of pdf;
  in de iPhone-app opent hij in Safari), startlink `../#start=score30&speler=<id>` in `js/app.js`.
- **Uitrol (na akkoord):** back-up + bookmark, `npm run migrate:production` (0012), direct daarna
  `npm run deploy:production`, dan webapp (okkie-app) en website (okkiedarts-site, privacy 6a en /club). Terug: Worker
  rollback; de tabel `club_codes` mag blijven staan (oude Worker gebruikt alleen `clubs.invite_code`). Let op: codes die
  na de uitrol zijn vernieuwd, staan ook in `clubs.invite_code`, dus ook na een rollback werkt de hoofdcode.

## Nog niet

- Checkout- en finishpercentages: de app synchroniseert die niet, dus het captain-overzicht toont ze niet.
- Jeugd (onder 16): pas later, met een ouderroute en DPIA. Zie B55 en `VRIENDEN.md` voor de bestaande ouderlink.
- Trainer wijst oefeningen toe, duels, clubrecords en club-tegen-club (zie het concept, onder "Later").
- QR-code die de iPhone-app direct opent (universal link); nu opent de QR de website en daarna de webapp. Gebruikers van
  de iPhone-app vullen de code in de app in (staat op de landingspagina en de poster).
- Team kiezen per bordcode in het beheerscherm (API kan het al), statistieken per bord/locatie.

## Live sinds 1 november 2026 (1.9.0)

- **Misbruiklimieten** (`CLUB_LIMITS` in `src/clubs.js`):
  - per speler hoogstens 2 nieuwe clubs per 30 dagen en hoogstens 3 clubs als beheerder;
  - hoogstens 100 nieuwe clubs per dag voor heel OKKIE.;
  - hoogstens 3 openstaande aanmeldingen per speler;
  - hoogstens 50 openstaande aanmeldingen per club;
  - IP-limiet (`RL_REGISTER`).
- **Melding van nieuwe clubs en moderatie:** de besloten inbox (`/v1/feedback/inbox#key=…`), sectie **Clubs**. Daar:
  logo verwijderen, naam wijzigen, een clubtraining verwijderen of de club opheffen.
- **E-mail bij een nieuwe club:** nog niet mogelijk. Er is geen maildienst gekoppeld (zie `FEEDBACK.md`).
- **Uitnodigingslinks:** `https://okkiedarts.nl/club/uitnodiging/#club=CODE`. De pagina toont de clubnaam (via
  `/v1/clubs/preview`) en heeft een knop naar `https://app.okkiedarts.nl/club/#club=CODE`.
- **Terugzetten:**
  - Worker: `wrangler rollback 5d1a2c58-e29c-402e-9f64-461018b4be93 --env production`, of `CLUBS_ENABLED="false"`
    en opnieuw deployen;
  - database: Time Travel-bookmark `00000110-00000000-00005116-fc0a04b5bb6c0bdacaa5319984e0fbab` of export
    `okkie-backups/okkie-community-2026-11-01-voor-club.sql`;
  - webapp: tag `live-1.8.0` in okkie-app (revert van `a97eb29`);
  - website: tags `live-voor-club-privacy` en `live-voor-club-live` in okkiedarts-site.

## 1.10.0: Bob's 27 en 121 Checkout als weekoefening (live sinds 2 november 2026)
- **Soorten:** `CHALLENGE_KINDS` kent nu ook `bobs27` (altijd 63 pijlen, punten = eindscore 0-1437, geen hoogste beurt) en
  `c121` (1-90 pijlen, punten = hoogste uitgegooide doel 121-130). Hoger is beter; geen gemiddelde. De app stuurt alleen
  die eindscore (`js/club-share.js` → `clubDrill`); rondes, pijlen en doelen blijven op de telefoon.
- **Clubrecord:** `GET /v1/clubs/:id/challenge` (en de clubweergave) geeft `record: { value, nickname, week }`: het beste
  weekresultaat ooit bij die soort, alleen van actieve leden van deze club. Wie vertrekt, telt niet meer mee.
- **Migratie 0011** (`migrations/0011_club_oefeningen.sql`): `club_challenges`, `club_results` en `club_feed` opnieuw
  opgebouwd met de nieuwe soorten in de CHECK. Volgorde: kopiëren → eerst kindtabel weg → oudertabel weg → hernoemen,
  zodat geen ON DELETE CASCADE afgaat. Getest met gegevens in `tests/migratie-0011.test.js`; op staging uitgevoerd
  (verwijzing `club_results.challenge_id → club_challenges` gecontroleerd).
- **Week:** ongewijzigd maandag 00:00 t/m zondag 22:00 (Europe/Amsterdam).
- **Productie (na akkoord):** back-up (`wrangler d1 export … --env production`) + Time Travel-bookmark, `npm run
  migrate:production`, `npm run deploy:production`, versie en terugzetversie noteren. Terug: `wrangler rollback <vorige>
  --env production`; de nieuwe tabellen zijn een superset, de oude Worker werkt erop door.
- **Uitgevoerd 2-11-2026:** export `okkie-community-production-2026-11-02-voor-0011.sql` (lokaal teruggelezen, aantallen
  gelijk), bookmark `00000116-00000000-00005117-532360620414f194af837586cdb5ff44`, migratie 0011, Worker `ac052b34`.
  Terug: `wrangler rollback 2c08abdf-966a-4486-8b0f-3209fd1a58a7 --env production`; data terug (alleen in nood):
  `wrangler d1 time-travel restore okkie-community --bookmark=<bookmark> --env production`. Aantallen en live test: HANDOFF.md.

## Aanvullende ontwikkelbranch: Club op maat (9 december 2026)

De afzonderlijke, nog **niet uitgerolde** branch `product/club-op-maat-mvp` voegt uitsluitend op staging een optionele betaalde clubhuisstijl toe. Het bestaande gratis Club blijft werken. Zie `docs/CLUB-OP-MAAT-MVP.md` en issue #32.

- Nieuwe additieve migratie: `migrations/0013_club_branding.sql`.
- Nieuwe API: alleen voor actieve clubleden leesbaar, alleen voor beheerder bewerkbaar; premiumrecht server-side.
- Staging mag demo's zonder licentie tonen; productie is zonder operator-activatie uitgeschakeld.
- Interactieve fictieve demo in `club/maatwerk-demo.html`, pas online na staging-deploy.
- **Niet als gratis clubuitbreiding op `main` mergen zonder migratie, testen en expliciete uitrolafspraak.**

