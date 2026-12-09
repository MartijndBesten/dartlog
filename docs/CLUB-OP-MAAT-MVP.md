# OKKIE. Club op maat — uitvoerbaar MVP en marktintroductie

Status: product- en technische scope voor ontwikkeling, **nog niet live en nog niet te koop**.
Bron: productbesluit 9 december 2026, issue #32, de bestaande `cloud/CLUB.md`, `club/club.js`, `club/club.css` en de publieke `/club/`-pagina.

## Waarom dit product

Threant heeft op 3 december 2026 aangegeven geen externe bedrijfsreclame te plaatsen op de eigen bondssite. Respecteer die keuze; benader de bond niet opnieuw met verkapte reclame. We ontwikkelen in plaats daarvan een afzonderlijk dienstaanbod voor **individuele dartverenigingen**: een herkenbare clubomgeving met de bestaande OKKIE.-techniek.

**De klant koopt niet een competitiesysteem of een eigen App Store-app.** De klant koopt een extra herkenbare, beheerde omgeving rond haar leden, trainingen en ranglijsten. Geen officiële poulestanden, bondsuitslagen of competitie-integratie claimen.

## Positionering en prijs (voorstel, eerst toetsen)

| Product | Wat een club krijgt | Tariefvoorstel |
| --- | --- | --- |
| OKKIE. voor darters | Eigen trainingen, 301/501, persoonlijke statistieken | Gratis |
| OKKIE. Club | Eigen besloten club met logo/naam, clubtrainingen, teams, ranglijsten, QR bij het bord | Gratis (bestaande functionaliteit) |
| OKKIE. Club op maat | Alles van Club plus herkenbare eigen clubshell/startpagina, clubkleuren, eigen QR-poster-opmaak, korte inrichting | **€149 per seizoen + €99 eenmalig**, exclusief btw |

Een seizoen als licentietermijn concreet vastleggen (voorkeur: 12 maanden vanaf activatie, niet afhankelijk van competitieschema). Deze tarieven zijn **te testen voorstelprijzen**, geen verkoopgarantie. Volledige handmatige designs op maat, nieuwe features, eigen domeinen en bondsgegevens vallen buiten dit tarief; daarvoor offerte op maat. Bij 2–3 pilots meten of zelfbediening werkelijk weinig tijd kost. Pas daarna definitieve prijs en betaalroute kiezen.

## Bestaand en dus NIET opnieuw bouwen

- `cloud/src/clubs.js`: club, rollen, leden, scheiding van clubgegevens en goedkeuring.
- `cloud/src/club-extras.js`: eigen clubtrainingen, ranglijsten en clubprofiel.
- `club/club.js`: ledenervaring, clublogo, QR-poster, captainoverzicht en beheer.
- `cloud/CLUB.md`: huidige regels, migraties, staging, terugzetten en grenzen.
- `ontdek/club/`: publieke uitleg en aanmeld-/uitnodigingsroute.
- De hoofdapp, de App Store-app en de bestaande gratis Club blijven inhoudelijk werken zoals nu.

## MVP: wat een betalende vereniging concreet merkt

1. **Eigen uitstraling, automatisch gegenereerd.** Verenigingsnaam, logo en configureerbare hoofdkleur + accentkleur; lichte/donkere variant met voldoende contrast. Een thema is beperkt tot de geselecteerde club; alle andere clubs en de normale OKKIE.-app blijven ongewijzigd.
2. **Eigen clubstartpagina binnen het bestaande domein.** Een clubvriendelijke URL of vaste clubidentifier, eventueel besloten inhoud alleen na geautoriseerde toegang. Een herkenbare welkomstkop met clublogo en directe ingangen naar *Clubtrainingen*, *Ranglijst*, *Leden* en *Meedoen*. Geen extra algemene hoofdmenuknoppen.
3. **QR-poster in clubhuisstijl.** Hergebruik bestaande QR-code. Voeg clubkleur/logo toe zonder code- of aanmeldstroom te veranderen. De link naar de club blijft geldig bij themawissel.
4. **Zelfservice voor de beheerder.** Een compact paneel voor thema, voorbeeld bekijken en publiceren; invoervalidatie en veilige standaardkleuren. Geen supportticket nodig voor een kleurwijziging.
5. **Aan-/uit per club.** Serverzijdige `premium/branding`-status met activatie- en einddatum, geen vertrouwen op een lokale toggle. Bij afloop valt alleen de premiumhuisstijl weg; leden, uitslagen, logo, ranglijsten en lokale trainingen blijven intact. Veilig weer aanzetten zonder dataverlies.
6. **Transparante afzender.** In de clubcontext staat de vereniging centraal, maar een bescheiden footer vermeldt de technische dienstverlener en linkt naar privacy/support. Noem dit 'in eigen clubstijl', niet 'volledig eigen software'.

## Veilige technische uitvoering

- **Geen repo-kopie per club, geen tweede database, geen losse iOS/Android-app.** Eén gedeelde codebase; thema uitsluitend vanuit de geautoriseerde clubconfiguratie.
- **Database:** bestaande clubrecords uitbreiden via een kleine, additieve migratie voor premium/licentie/thema. Geen bestaande logo- of toegangsgegevens wijzigen. Eerst staging en migratietest met bestaande clubs.
- **Rechten:** alleen clubbeheerders mogen thema/licentiegegevens bekijken of wijzigen waar passend; prijs/licentie alleen via operator-/beheeracties. De server blijft gezaghebbend.
- **Tenantisolatie:** thema van club A mag niet zichtbaar zijn bij club B; geen ongeautoriseerde clubinformatie via publieke URL, QR of preview.
- **Branding en privacy:** minimaliseer persoonsgegevens, behoud bestaande toegang en toestemming. De QR-code mag niet ineens besloten gegevens openbaar maken.
- **Web/Native:** bruikbaar vanuit de bestaande webapp en native iOS-shell. Controleer safe areas, grootte van logo, kleurcontrast en donkere modus.
- **Uitrol:** geen wijziging aan nameservers, DNSSEC, bestaande betaalproducten of appidentiteit. Staging eerst. Production via bestaande deployscripts met herstelpunt.

## Uitvoerfasen

**Fase A — Staging-demo, zonder betalingen (nu bouwen)**
- Inventariseer bestaande logo-/beheerschermen en datamodel; maak minimale backenduitbreiding voor themeconfig.
- Voeg themeprovider en CSS-variabelen toe die uitsluitend in de clubinterface actief worden.
- Voeg eenvoudige beheerinstellingen en clubstartpagina toe, plus opgemaakte QR-poster.
- Maak één fictieve demo-vereniging in staging. Show de verschillen gratis vs op maat zonder bestaande clubs te veranderen.
- Gericht testen: club A/B-isolatie, geautoriseerde themabewerking, contrast, verliesvrij uitschakelen, links/QR op mobiel, behoud bestaande clubdata.

**Fase B — Commerciële validatie (na bruikbare demo)**
- Benader 2–3 verenigingen via eigen, directe contacten; **niet via Threants website**.
- Toon werkende demo en vraag wat clubbestuurders daadwerkelijk nodig vinden, of €149/seizoen + €99 inrichting acceptabel is en wie beslist over budget.
- Leg de uitkomst vast. Geen branded logo van echte club gebruiken zonder toestemming.

**Fase C — Betaalde uitrol (alleen na pilot en expliciete betaalkeuze)**
- Maak verkooptekst, voorwaarden/licentietermijn, btw-/facturatiegegevens en klantondersteuning helder.
- Kies een passende betaal-/factuurstroom en borg activatie/afloop. Geen automatische incasso of betaling zonder afzonderlijke toestemming.
- Pas na succesvolle betaal- en activeringsflow de betaalde CTA op `okkiedarts.nl/club/` publiceren.

## Definition of done van fase A

Een fictieve club kan met de bestaande OKKIE.-app zelfstandig clubtrainingen en ranglijsten gebruiken; de clubbeheerder kan naam/logo en een veilig kleurthema kiezen; de clubstartpagina en QR-poster tonen die stijl; de gratis club, andere clubs en bestaande gebruikersdata blijven ongewijzigd; uitschakelen van premium wijzigt geen trainingen of lidmaatschappen. Alleen staging is gewijzigd.

## Afhankelijkheden en expliciete niet-doelen

- Geen volledige rewrite of algemene redesign van OKKIE.
- Geen aparte app of eigen domein per vereniging in MVP.
- Geen Threant-logo of Threant-competitiedata zonder toestemming/overeenkomst.
- Geen betaalpagina totdat facturatie en licentiegedrag betrouwbaar zijn.
- Geen uitgebreide nieuwe testsuites: alleen gerichte tests voor wijzigingen en bestaande CI.

Verwijzingen: issue #32 en `cloud/CLUB.md`. Dit document is de scope voor de implementatie, niet het bewijs dat de functie al werkt.

## Feitelijk gebouwd op branch `product/club-op-maat-mvp` (9 december 2026)

Dit is **broncode + PR**, nog **niet uitgerold** naar staging of productie.

- D1-migratie `0013_club_branding.sql`: optionele, per-club thema-instellingen en door operator te activeren licentiedatum. Bestaande clubs/leden/trainingen ongemoeid.
- API `cloud/src/club-branding.js`: `GET/PATCH /v1/clubs/:id/branding`; de bestaande actieve-lid-authenticatie en clubisolatie blijven gelden, wijzigen alleen voor admin en bij actief premiumrecht. De club-GET-response bevat `club.branding`.
- Staging heeft uitsluitend daar `BRANDING_ENV = "staging"` en `CLUB_BRANDING_DEMO = "true"`. Productie heeft deze vlaggen niet. De licentiedatum is **niet** via de club-API te wijzigen.
- `club/branding.js` + `club/branding.css`: scoped thema in de clubinterface, geen algemene OKKIE.-kleuren wijzigen.
- `club/club.js`: eenvoudige kleurkeuze, preview en opslaan voor clubbeheerder; QR-poster krijgt dezelfde kleuren via de bestaande hash-link.
- `club/maatwerk-demo.html`: interactieve fictieve club met kleur-/logovoorbeeld en nepstatistieken, noindex; geen echte accounts, geen database, geen betaling. Op staging toegankelijk als `/club/maatwerk-demo.html` **na** staging-webappdeploy.
- Tests: `cloud/tests/branding.test.js`, `tests/unit/club-branding.test.js`. De GitHub-CI bepaalt of deze slagen.

### Uitrollen naar testomgeving (niet uitgevoerd door dit document)

1. Maak altijd eerst een staging D1-back-up; noteer huidig Worker-versienummer. **Gebruik niet `--env production`.**
2. `cd cloud && npm run migrate:staging` en daarna `npm run deploy:staging`.
3. Vanaf projectroot: `OKKIE_APP_STAGE=test node tools/build-app-site.mjs`, daarna `npx wrangler deploy --config tools/staging-app/wrangler.toml`.
4. Test via `https://okkie-app-staging.zaalverhuur-sion.workers.dev/club/maatwerk-demo.html` (fictieve preview). Maak daarnaast in staging een fictieve club via de bestaande clubaanmaakflow, wijzig de kleuren onder Beheer en controleer QR-poster, leden en ranglijsten.
5. Bij blokkade door ontbrekende Cloudflare-credentials: geen productie als alternatief gebruiken; melden dat staging-deploy niet is uitgevoerd.

**Let op:** echte betaalactivering, seizoensbeheer, orderflow en commerciële CTA zijn **nog niet** gebouwd. Geen betaling aannemen totdat dat wel zo is.
