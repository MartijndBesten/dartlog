# OKKIE. AutoScore — beugel (nog niet ontworpen)

Afspraak: de definitieve 3D-printbare beugel wordt pas ontworpen als met de echte LSC-camera de beste positie is
vastgesteld. Er staan daarom nog **geen** printbestanden in deze repository.

## Werkwijze
1. Camera tijdelijk (klem/tape) op de voorgestelde plek, aan USB-stroom.
2. `autoscore.html` openen (OKKIE. op de computer van de camerabrug), meetlat bekijken en de camera schuiven tot
   dekking, perspectief (35–45° van boven), triplering (≥ 8 px), scherpte en licht 'goed' zijn.
3. Positie vastleggen: hoogte en afstand van het bevestigingspunt t.o.v. de bull, hoek, en wat er boven het bord zit
   (plafond, balk, kast).
4. Pas dan de beugel parametrisch ontwerpen (OpenSCAD): plaat voor plafond of balk, arm met de gemeten lengte, vaste
   kantelhoek (instelbaar ±10° voor het fijnafstellen), opname voor de standaard camerasteun van de LSC-camera.

## Te meten maten (parameters)
| Parameter | Waarom |
|---|---|
| Hoogte plafond/balkonderkant boven het midden van de bull, op ±80 cm voor het bord | lengte en hoek van de arm |
| Afstand bevestigingspunt tot de muur | idem |
| Breedte en dikte van de balk (als het een balk wordt) | klem of schroefplaat |
| Bevestiging van de camera zelf (schroefdraad of eigen voet: maten) | opname op de arm |
| Kabelroute voor de USB-stroom | kabelgoot in de arm |

