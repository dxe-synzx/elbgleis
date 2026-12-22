#!/bin/bash
# Startet die gebaute App im iPhone- und iPad-Simulator und bedient sie (braucht Xcode und Maestro).
set -uo pipefail
app=ios/App/build/Build/Products/Debug-iphonesimulator/App.app id=app.elbgleis fail=0
mkdir -p shots
say() { echo "[$(date +%H:%M:%S)] $*"; }
# macOS hat kein `timeout`.
limit() { local s=$1; shift; perl -e 'alarm shift; exec @ARGV' "$s" "$@"; }
xcrun simctl list devices available > shots/geraete.txt
for kind in iPhone iPad; do
  dev=$(grep -E "^ +$kind" shots/geraete.txt | head -1 | grep -oE '[0-9A-F-]{36}')
  say "$kind $dev: hochfahren"
  limit 60 xcrun simctl boot "$dev"
  limit 240 xcrun simctl bootstatus "$dev" || say "$kind: Start nicht bestätigt, versuche es trotzdem"
  say "$kind: App installieren"
  limit 90 xcrun simctl install "$dev" "$app" || { say "$kind: Installation fehlgeschlagen"; fail=1; continue; }
  limit 30 xcrun simctl privacy "$dev" grant location "$id"
  limit 30 xcrun simctl location "$dev" set 51.05084,13.73352
  say "$kind: App starten"
  limit 60 xcrun simctl launch "$dev" "$id" -AppleLanguages '(de)' -AppleLocale de_DE || fail=1
  sleep 15
  limit 30 xcrun simctl io "$dev" screenshot "shots/$kind-0-gestartet.png"
  say "$kind: bedienen"
  limit 240 maestro --device "$dev" test --test-output-dir "shots/$kind" test/ios.yaml || fail=1
  limit 30 xcrun simctl io "$dev" screenshot "shots/$kind-9-ende.png"
  limit 40 xcrun simctl spawn "$dev" log show --last 5m --style compact --predicate 'process == "App"' > "shots/$kind.log"
  say "$kind: fertig"
  limit 40 xcrun simctl shutdown "$dev"
done
exit $fail
