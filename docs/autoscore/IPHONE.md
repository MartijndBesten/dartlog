# OKKIE. AutoScore — iPhone met de externe camera, zonder laptop en zonder cloud

Stand: 20 december 2026. Doel (eigenaar): darten vanaf de iPhone met de LSC-camera, zonder verplichte cloud en
zonder laptop die steeds aan moet staan. Hieronder: wat er nu in de weg zit, de onderzochte routes en het advies.
**Bewezen** = met bron of eigen test vastgesteld; **aanname** = nog te controleren op een echt toestel.

## Gebouwd: route A (20 december 2026)
Status: **gebouwd en gesimuleerd getest**, nog niet op een echte iPhone met de echte camera.

| Onderdeel | Bestand |
|---|---|
| Native plugin `OkkieCamera` (RTSP-client + server op 127.0.0.1 + camera zoeken) | `ios/App/App/OkkieCamera.swift` |
| Registratie in de app | `OKKIEBridgeViewController.capacitorDidLoad()` in `SceneDelegate.swift` |
| Toestemmingen | `Info.plist`: `NSLocalNetworkUsageDescription`, ATS `NSAllowsLocalNetworking` (geen vrijbrief voor internet) |
| JavaScript-bron `app` | `js/autoscore/app-camera.js` → `bridge-client.js` (ongewijzigd protocol) → `session.js` |
| Instellen in de app | `autoscore.html` → bron "IP-camera (rechtstreeks)", adres of **Zoek camera** |
| Zichtbaar maken | Meer → vijf keer op "Versie" tikken: alleen het schuifje verschijnt, AutoScore blijft uit |
| Zelftest in de simulator | `tools/ios/camera-selftest.sh` (alleen Debug-build, startargument `-OKKIECameraSelftest`) |

Werking, kort:
- **Lokaal:** de telefoon verbindt zelf met de camera (RTSP over TCP). Geen laptop, kastje of cloud. Beelden gaan
  niet over de Capacitor-bridge en worden nergens bewaard.
- **Veilig:** alleen adressen in het thuisnetwerk (10/8, 172.16/12, 192.168/16). De server luistert alleen op
  127.0.0.1, vraagt per start een willekeurige code en staat alleen `capacitor://localhost` toe. 127.0.0.1 als
  camera mag alleen in een Debug-build (zelftest). `tools/ios/check-release.sh` controleert dat de zelftest niet in
  Release zit.
- **Zuinig:**
  - er loopt alleen een camerastroom zolang AutoScore kijkt;
  - naar de achtergrond gaan alle stromen dicht en stopt de server;
  - loopt de webview achter (meer dan 2 MB), dan worden beelden overgeslagen tot het volgende sleutelbeeld;
  - de herkenning tekent en leest alleen het bordgebied uit, niet het hele 2K-beeld.
- **Herstel:**
  - de client verbindt zelf opnieuw (1, 2, 4… tot 10 s);
  - terug uit de achtergrond luistert de server weer op dezelfde poort, of op een nieuwe: de client vraagt het
    adres opnieuw op (`refresh`);
  - lukt de start niet, dan probeert het speelscherm het zelf opnieuw (3–30 s).
- **Camera's zonder SPS/PPS in de stroom:** die worden uit de SDP (`sprop-parameter-sets`) vóór elk sleutelbeeld
  gezet, in de app én in de brug.
- **Vereist:** iOS 16.4 of nieuwer (WebCodecs). Op oudere iOS toont de instelpagina de bron niet. De rest van de app
  blijft vanaf iOS 15 werken.

Getest (alles **gesimuleerd**, met een nep-camera en een gerenderde video; zie `TESTRESULTATEN.md` D3):
- In Chromium (telefoonformaat), met de brug als stand-in voor de Swift-server:
  - instelpagina, zoeken, starten;
  - de hele keten tot herkende pijlen;
  - camera 6 s weg en vanzelf terug.
- In de iOS-simulator (CI, run 50693516376): de echte plugin in de echte app, alle controles groen op een iPhone 17
  Pro (iOS 26.5) en een iPhone SE 2e generatie (iOS 26.2): 9–10 bps, eerste 6/6 pijlen goed, herstel na 7 s
  camera-uitval, app ±230–250 MB en ±4 % cpu, webproces ±185–225 MB en ±9 % (indicatie).
- iOS 16.4–18 niet getest: de runner heeft geen oudere iOS dan 26.2.

Nog niet bewezen, en alleen op een echte iPhone vast te stellen:
- de toestemmingsvraag *Lokaal netwerk*;
- warmte en accu bij 2K;
- het gedrag van de echte camera (slaap, aantal kijkers).

## Waarom het eerst niet kon (onderzoek)
- De browser kan geen RTSP afspelen. Daarom is er de camerabrug op een computer die de H.264-beelden doorgeeft. De
  browser decodeert ze met WebCodecs.
- WebCodecs werkt alleen in een beveiligde context (https of localhost). Een https-pagina (app.okkiedarts.nl) mag
  geen `http://192.168.x.y` ophalen (gemengde inhoud). **Bewezen** (eigen test; WebKit-bron `MixedContentChecker.cpp`
  controleert alleen bij https-pagina's).
- In Safari is de uitzondering voor het thuisnetwerk (`LocalNetworkAccessEnabled`) standaard uit. De PWA in Safari
  kan de camera of een http-brug dus niet bereiken. **Bewezen** (WebKit-bron).

## Onderzochte routes
| Route | Laptop nodig | Extra hardware | Cloud | Oordeel |
|---|---|---|---|---|
| **A. Camera rechtstreeks in de iOS-app (native plugin)** | nee | nee | nee | **advies** |
| B. Brug met https op een kastje dat altijd aanstaat (Pi, NAS, Home Assistant + go2rtc) | nee | ja (± € 50–80, of bestaande NAS) | nee | terugvaloptie |
| C. Safari/PWA rechtstreeks naar de camera | — | — | — | kan niet (zie boven) |
| D. Firmware van de camera zelf (https/WebRTC) | nee | nee | nee | onzeker, niet aanbevolen |
| E. Cloud-relay | nee | nee | ja | valt af (eis eigenaar) |

### A. In de iOS-app (advies)
De OKKIE.-app is een Capacitor-app (WKWebView, herkomst `capacitor://localhost`). Daar gelden andere regels:
- `capacitor://` is geen https-pagina, dus de controle op gemengde inhoud geldt niet. **Bewezen** (WebKit-bron:
  alleen https-herkomsten worden gecontroleerd). Een schema met eigen handler telt in WebKit als beveiligde context,
  dus WebCodecs mag. **Bewezen** voor de huidige WebKit-code. Voor iOS 15–16.3 is dit een **aanname**.
- WebCodecs (video) zit in Safari/WebKit sinds 16.4 en staat in WKWebView standaard aan, behalve in de
  Lockdown-modus. **Bewezen** (release notes Safari 16.4, `UnifiedWebPreferences.yaml`). De cameramodus vraagt dus
  iOS 16.4+. Op oudere iOS verbergt de app de optie (de code controleert al op `VideoDecoder`).
- Een native verbinding naar de camera vraagt de iOS-toestemming *Lokaal netwerk* (`NSLocalNetworkUsageDescription`).
  Verkeer uit de webview zelf is daarvan vrijgesteld. Sinds iOS 17 heeft ATS voor IP-adressen
  `NSAllowsLocalNetworking` nodig. **Bewezen** (Apple TN3179, ATS-documentatie).
- `CapacitorHttp` kan niet streamen en waarschuwt voor grote datastromen over de bridge. Dat is dus geen route.
  **Bewezen** (Capacitor-documentatie).

**Ontwerp.** Een kleine eigen plugin `OkkieCamera` in Swift, zonder externe bibliotheken, met twee delen:
1. **RTSP-client** (Network.framework, RTP over TCP): een rechtstreekse vertaling van `tools/camerabrug/rtsp.cjs`,
   dat al werkt met deze camera (`main_ch`/`sub_ch`, poort 8554). Geschat 300–500 regels. **Aanname** voor de omvang.
2. **Mini-webserver op 127.0.0.1** in de app, met precies het protocol van de camerabrug (`/brug/status`,
   `/brug/stroom`, eenmalige code per start).

De JavaScript-kant gebruikt dan dezelfde `bridge-client.js` met adres `http://127.0.0.1:<poort>`. Decoderen
(WebCodecs), herkennen (worker), opnieuw verbinden en de praktijkproef blijven ongewijzigd. Beelden gaan niet via de
Capacitor-bridge (geen base64, geen JSON per beeld). De telefoon praat rechtstreeks met de camera: geen laptop, geen
kastje, geen cloud.

**Waarom geen bestaande bibliotheek.**
- IPCamKit (Swift, MIT) is inhoudelijk geschikt, maar vraagt Swift 6.4 / Xcode 27. Onze bouwstraat (`macos-26`) en
  het minimum (iOS 15) passen daar nu niet bij. **Bewezen** (README IPCamKit).
- VLCKit en ffmpeg zijn LGPL/GPL; in de App Store is dat omstreden. Zelfbouw is klein, want de Node-versie bestaat
  al en is getest.

**Risico's en open punten.**
- Op het toestel nog te bewijzen:
  - `isSecureContext` en `VideoDecoder.isConfigSupported('avc1…')` in de app;
  - de toestemmingsvraag *Lokaal netwerk*;
  - doorvoer en accu bij 2304×1296 (zo nodig de substroom).
- Op de achtergrond schort iOS de verbindingen op. Bij terugkeer verbindt de client vanzelf opnieuw; dat is al
  gebouwd en getest (`tests/unit/camerabrug.test.js`).
- Een ongeverifieerde melding: in een iOS 26.4-bèta zouden WebSockets naar lokale adressen haperen. De brug gebruikt
  gewone fetch-stromen, geen WebSockets. **Aanname.**
- Alleen de app, niet de PWA in Safari. Android kan later op dezelfde manier (Kotlin-plugin); dat valt nu buiten de
  scope.

**Testen zonder de echte camera.** De bestaande iOS-bouwstraat (GitHub Actions `macos-26`, gratis voor deze
openbare repository) bouwt de app voor de simulator. De nep-camera (`tools/camerabrug/nepcamera.cjs`) draait op
dezelfde runner, en de simulator bereikt 127.0.0.1 van de runner. Zo is de hele keten te testen: plugin → stroom →
WebCodecs → herkenning. Op een echte iPhone testen blijft één fysieke handeling van de eigenaar, en pas als de
herkenning bewezen is. Er gaat niets naar TestFlight of de App Store zonder opdracht.

### B. Kastje met https-brug (terugval)
Zelfde brug of go2rtc (MIT, met ingebouwde https en CORS) op een Raspberry Pi, NAS of Home Assistant. Voor Safari
moet het certificaat vertrouwd zijn. Er zijn twee manieren, allebei met nadelen:
- Let's Encrypt via DNS-01 met een eigen (sub)domein dat naar een privé-adres wijst. Werkt, maar de naam komt in
  openbare certificaatlogs. Routers met DNS-rebind-beveiliging (zoals de FRITZ!Box) blokkeren zo'n antwoord tot je
  per naam een uitzondering zet. Het certificaat moet steeds vernieuwd worden.
- mkcert met een profiel op de iPhone en daarna handmatig "volledig vertrouwen" aanzetten. Dat is per toestel en
  niet geschikt voor andere gebruikers.

**Bewezen** (Let's Encrypt-forum, AVM, Apple support 102390). Dit vraagt extra hardware en beheer, en botst met
"geen onnodige hardware". Alleen als A op het toestel niet blijkt te werken.

### D. Firmware van de camera
thingino ondersteunt sommige LSC-modellen (T23N). Het biedt RTSP (`/ch0`), JPEG/MJPEG en go2rtc (WebRTC), maar geen
https. Exemplaren van Action sinds februari 2026 hebben soms een Anyka-chip, en die wordt niet ondersteund.
**Bewezen** (thingino-wiki). Onze camera gebruikt `main_ch`/`sub_ch` op poort 8554, de toolkit uit Thuis.
(lsc-solar-ip-camera), en geen thingino. Ook met WebRTC blijft de signalering van een https-pagina naar http in het
thuisnetwerk geblokkeerd. Niet aanbevolen.

## Stroom
Batterijcamera's bieden meestal geen continue stream, omdat dat de accu leegt (**bewezen** voor vergelijkbare
merken). Voor de LSC-camera tijdens het darten: vaste USB-stroom (VRAGEN V4). De app verbindt na een slaap of
uitval vanzelf opnieuw.

## Volgorde
1. ~~Plugin `OkkieCamera` bouwen en in de simulator testen met de nep-camera (route A).~~ Gedaan op 20 december 2026.
2. Interne TestFlight-build (alleen het eigen team, niet openbaar), op opdracht van de eigenaar van 20 december 2026.
3. Praktijkproef met 100 echte pijlen (`PRAKTIJKPROEF.md`), vanaf de iPhone-app of de laptop als brug. Dit levert
   de echte beelden; pas daarna wordt de herkenning verbeterd.
4. Beugelontwerp na de proef. Openbaar publiceren (App Store) alleen op uitdrukkelijke opdracht.

## Bronnen
- Safari 16.4 release notes (WebCodecs video): https://developer.apple.com/documentation/safari-release-notes/safari-16_4-release-notes
- WebKit `MixedContentChecker.cpp`, `SecurityOrigin.cpp`, `UnifiedWebPreferences.yaml` (github.com/WebKit/WebKit, main)
- Apple TN3179 Local network privacy: https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy
- ATS `NSAllowsLocalNetworking`: https://developer.apple.com/documentation/bundleresources/information-property-list/nsapptransportsecurity/nsallowslocalnetworking
- Capacitor HTTP: https://github.com/ionic-team/capacitor/blob/main/core/http.md
- IPCamKit: https://github.com/steelbrain/IPCamKit (MIT; Swift 6.4+, iOS 16+)
- go2rtc: https://github.com/AlexxIT/go2rtc
- thingino LSC 3215672: https://github.com/themactep/thingino-firmware/wiki/Camera:-LSC-3215672
- FRITZ!Box DNS-rebind: https://en.fritz.com/service/knowledge-base/dok/FRITZ-Box-7590/3565_The-FRITZ-Box-reports-Your-DNS-rebind-protection-rejected-your-query-for-reasons-of-security
- Apple certificaatvertrouwen: https://support.apple.com/102390
