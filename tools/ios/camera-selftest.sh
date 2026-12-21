#!/usr/bin/env bash
# Zelftest van de IP-camera RECHTSTREEKS in de echte iPhone-app (Debug-build) in de iOS-simulator. SIMULATIE:
# nep-camera (tools/camerabrug/nepcamera.cjs) met een GERENDERDE testvideo, geen echte camera of echte beelden.
#   camera-selftest.sh <App.app (Debug, simulator)> <uitvoermap> [nieuw|oud|beide]
# Per simulator: app starten met -OKKIECameraSelftest → echte plugin OkkieCamera (RTSP + server op 127.0.0.1) →
# WebCodecs → herkenning. Halverwege valt de camera 7 s weg en komt terug: de app moet zelf herstellen.
# Meet daarnaast geheugen en processortijd van de app en haar webproces (indicatie: een simulator is geen iPhone).
#   nieuw = nieuwste "iPhone NN Pro" (pick-simulator.sh)
#   oud   = oudste beschikbare iOS (minimaal 16.4) met het kleinste/oudste ondersteunde toestel (bijv. iPhone SE)
set -euo pipefail
APP_PATH="$1"; OUT="${2:-camera-selftest}"; WHICH="${3:-beide}"; BUNDLE=nl.denckh.okkie
mkdir -p "$OUT"
VIDEO=tests/fixtures/autoscore/zelftest.h264
TRUTH=tests/fixtures/autoscore/zelftest.json
PORT=18554
SECONDS_RUN=75

CAM_PID=""
cam_start() { node tools/camerabrug/nepcamera.cjs "$VIDEO" "$PORT" 10 > "$OUT/nepcamera.log" 2>&1 & CAM_PID=$!; sleep 1; }
cam_stop() { [ -n "$CAM_PID" ] && kill "$CAM_PID" 2>/dev/null || true; wait "$CAM_PID" 2>/dev/null || true; CAM_PID=""; }
trap 'cam_stop' EXIT

old_sim() { # oudste runtime ≥ 16.4 en daarbinnen het oudste iPhone-type; maakt zo nodig een simulator aan
  xcrun simctl list -j | node -e '
    const j = JSON.parse(require("fs").readFileSync(0, "utf8"));
    const ver = v => v.split(".").map(Number);
    const ge = (a, b) => { for (let i = 0; i < 3; i++) { if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0); } return true; };
    const rts = j.runtimes.filter(r => r.isAvailable && r.platform === "iOS" && ge(ver(r.version), [16, 4])).sort((a, b) => a.version.localeCompare(b.version, undefined, { numeric: true }));
    if (!rts.length) { console.error("geen iOS-runtime >= 16.4"); process.exit(1); }
    const rt = rts[0];
    const order = ["iPhone SE (2nd generation)", "iPhone 8", "iPhone XS", "iPhone XR", "iPhone 11", "iPhone SE (3rd generation)", "iPhone 12 mini", "iPhone 12", "iPhone 13 mini", "iPhone 13"];
    const types = (rt.supportedDeviceTypes || []).filter(t => t.productFamily === "iPhone");
    const type = order.map(n => types.find(t => t.name === n)).find(Boolean) || types[0];
    const existing = (j.devices[rt.identifier] || []).find(d => d.isAvailable && d.deviceTypeIdentifier === type.identifier);
    console.log([existing ? existing.udid : "", type.identifier, rt.identifier, type.name, rt.version].join("|"));'
}

run_on() { # $1 = naam, $2 = UDID
  local name="$1" dev="$2" log="$OUT/$1.log" samples="$OUT/$1-meting.txt"
  echo "== $name"
  xcrun simctl boot "$dev" 2>/dev/null || true
  xcrun simctl bootstatus "$dev" -b
  xcrun simctl install "$dev" "$APP_PATH"
  cam_stop; cam_start
  local lpid t poging
  # Een vers aangemaakte simulator start de app de eerste keer soms niet binnen 90 s (zelfde als de rooktest):
  # dan één keer opnieuw starten. Staat in de log ("tweede start").
  for poging in 1 2; do
    xcrun simctl launch --console-pty --terminate-running-process "$dev" "$BUNDLE" -OKKIECameraSelftest "127.0.0.1:$PORT" -OKKIECameraSelftestSec "$SECONDS_RUN" > "$log" 2>&1 &
    lpid=$!
    t=0
    until grep -aq 'OKKIE-CAMERA-SELFTEST-STAP.*"soort":"sessie"' "$log" || grep -aq 'OKKIE-CAMERA-SELFTEST {' "$log" || [ $t -ge 90 ]; do sleep 1; t=$((t+1)); done
    if grep -aq 'OKKIE-CAMERA-SELFTEST' "$log" || [ $poging = 2 ]; then break; fi
    echo "$name: app kwam niet op gang, tweede start"
    xcrun simctl terminate "$dev" "$BUNDLE" 2>/dev/null || true; kill "$lpid" 2>/dev/null || true; sleep 2
    cam_stop; cam_start
  done
  grep -aq '"soort":"sessie"' "$log" || { echo "::error::$name: zelftest kwam niet op gang"; grep -a "⚡️\|OKKIE-CAMERA" "$log" | tail -40; xcrun simctl io "$dev" screenshot "$OUT/$name.png" >/dev/null || true; return 1; }
  # Geheugen (RSS, MB) en processortijd van de app en het webproces, elke 3 s.
  ( while kill -0 "$lpid" 2>/dev/null; do
      # Eén ps-aanroep; de app herkend aan UDID + App.app, het webproces (WebKit.WebContent: geen UDID in het pad)
      # als het grootste lopende webproces. Uitvoer: pid MB cpu App|WebContent.
      ps -axo pid=,rss=,%cpu=,command= | awk -v dev="$dev" '
        index($0, dev) && $0 ~ /\/App\.app\/App( |$)/ { printf "%s %d %.1f App\n", $1, $2/1024, $3 }
        $0 ~ /WebKit\.WebContent/ && $2 > wr { wr = $2; w = sprintf("%s %d %.1f WebContent", $1, $2/1024, $3) }
        END { if (w) print w }'
      echo "--"; sleep 3
    done ) > "$samples" 2>/dev/null &
  # Na de eerste pijlen: camera 7 s weg (stroomstoring, wifi) en terug.
  t=0; until [ "$(grep -ac '"soort":"dart"' "$log" || true)" -ge 3 ] || [ $t -ge 45 ]; do sleep 1; t=$((t+1)); done
  echo "camera uit"; cam_stop; sleep 7; echo "camera aan"; cam_start
  t=0; until grep -aq 'OKKIE-CAMERA-SELFTEST {' "$log" || [ $t -ge $((SECONDS_RUN + 60)) ]; do sleep 1; t=$((t+1)); done
  xcrun simctl io "$dev" screenshot "$OUT/$name.png" >/dev/null || true
  xcrun simctl terminate "$dev" "$BUNDLE" || true; sleep 1; kill "$lpid" 2>/dev/null || true
  echo "::group::Console $name"; grep -a "⚡️\|OKKIE-CAMERA" "$log" | cut -c1-400 || true; echo "::endgroup::"
  echo "::group::Meting $name (pid MB cpu proces, elke 3 s)"; head -40 "$samples" || true; echo "::endgroup::"
  node tools/ios/camera-selftest-check.mjs "$log" "$TRUTH" "$samples" "$name"
}
FAIL=0

if [ "$WHICH" = nieuw ] || [ "$WHICH" = beide ]; then
  run_on nieuw "$(tools/ios/pick-simulator.sh)" || FAIL=1
fi
if [ "$WHICH" = oud ] || [ "$WHICH" = beide ]; then
  IFS='|' read -r udid type rt tname rver < <(old_sim)
  if [ -z "$udid" ]; then udid=$(xcrun simctl create "OKKIE oud $tname" "$type" "$rt"); fi
  echo "Oud toestel: $tname met iOS $rver ($udid)"
  run_on "oud" "$udid" || FAIL=1
fi
[ "$FAIL" = 0 ] || { echo "::error::Camera-zelftest mislukt (zie hierboven)"; exit 1; }
echo "Camera-zelftest geslaagd (gesimuleerd: nep-camera en gerenderde video)."
