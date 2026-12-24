#!/bin/bash
# Startet die gebaute App im iPhone- und iPad-Simulator und bedient sie (braucht Xcode und Maestro).
set -uo pipefail
app=ios/App/build/Build/Products/Debug-iphonesimulator/App.app id=app.elbgleis fail=0
mkdir -p shots
codesign -dv "$app" 2>&1 | grep -E 'Signature|Identifier'
say() { echo "[$(date +%H:%M:%S)] $*"; }
# macOS hat kein `timeout`.
limit() { local s=$1; shift; perl -e 'alarm shift; exec @ARGV' "$s" "$@"; }
xcrun simctl list devices available > shots/geraete.txt
for kind in ${GERAET:-iPhone iPad}; do
  # Das normale iPad startet deutlich schneller als das 13-Zoll-Modell.
  dev=$( (grep -E "^ +$kind \(A" shots/geraete.txt; grep -E "^ +$kind" shots/geraete.txt) | head -1 | grep -oE '[0-9A-F-]{36}')
  boot() {
    say "$kind $dev: hochfahren"
    limit 60 xcrun simctl boot "$dev"
    limit 300 xcrun simctl bootstatus "$dev" | grep -v "Status=\|Waiting\|Reason\|Elapsed" || true
  }
  bedienen() { limit 840 maestro --device "$dev" test -e KIND="$kind" --test-output-dir "shots/$kind" test/ios.yaml 2>&1 | tee "shots/$kind-maestro.txt"; }
  boot
  # WebKit nimmt für Datumsfelder die Sprache des Geräts.
  limit 20 xcrun simctl spawn "$dev" defaults write -g AppleLanguages -array de
  limit 20 xcrun simctl spawn "$dev" defaults write -g AppleLocale de_DE
  say "$kind: App installieren"
  if ! limit 200 xcrun simctl install "$dev" "$app" && ! limit 120 xcrun simctl install "$dev" "$app"; then
    say "$kind: Installation fehlgeschlagen"; 
    uptime
    limit 40 xcrun simctl spawn "$dev" log show --last 4m --style compact --predicate 'process == "installd"' | tail -40
    exit 1 # das zweite Gerät würde genauso hängen
  fi
  limit 30 xcrun simctl privacy "$dev" grant location "$id"
  limit 30 xcrun simctl location "$dev" set 51.05084,13.73352
  say "$kind: App starten"
  # Nur zum Aufwärmen, auf dem frischen iPad dauert das oft länger. Ob die App wirklich startet, prüft gleich Maestro.
  limit 180 xcrun simctl launch "$dev" "$id" -AppleLanguages '(de)' -AppleLocale de_DE || say "$kind: erster Start dauert zu lange, weiter mit Maestro"
  sleep 15
  limit 30 xcrun simctl io "$dev" screenshot "shots/$kind-0-gestartet.png"
  say "$kind: bedienen"
  bedienen; ok=$?
  # Ein träger Simulator lässt Maestro manchmal gar nicht starten. Nur dann ein zweiter Versuch, echte Fehler bleiben Fehler.
  if [ $ok != 0 ] && grep -q "driver not ready" "shots/$kind-maestro.txt"; then
    say "$kind: Maestro startet nicht, Simulator neu starten"
    limit 60 xcrun simctl shutdown "$dev"
    boot
    limit 30 xcrun simctl location "$dev" set 51.05084,13.73352
    bedienen; ok=$?
  fi
  if [ $ok != 0 ]; then
    fail=1; say "$kind: sichtbare Texte"
    limit 90 maestro --device "$dev" hierarchy 2>/dev/null | grep -oE '"(text|accessibilityText|hintText)" *: *"[^"]+"' | sort -u | head -80
  else
    # Vom Home-Bildschirm startet die App in der Sprache des Geräts, im Simulator oft Englisch.
    sleep 20
    limit 400 maestro --device "$dev" hierarchy > "shots/$kind-schnellaktion.txt" 2>&1
    if grep -qE '"(Deine Orte|Your places)"' "shots/$kind-schnellaktion.txt"; then say "$kind: Schnellaktion öffnet die eigenen Orte"
    else fail=1; say "$kind: Schnellaktion öffnet die eigenen Orte nicht"; fi
  fi
  limit 30 xcrun simctl io "$dev" screenshot "shots/$kind-9-ende.png"
  limit 40 xcrun simctl spawn "$dev" log show --last 5m --style compact --predicate 'process == "App"' > "shots/$kind.log"
  say "$kind: fertig"
  # Ein Absturz zählt auch dann, wenn der Ablauf danach weiterlief.
  if ls -t ~/Library/Logs/DiagnosticReports/App-*.ips >/dev/null 2>&1; then
    say "$kind: App ist abgestürzt"; fail=1; mv ~/Library/Logs/DiagnosticReports/App-*.ips shots/
  fi
  limit 40 xcrun simctl shutdown "$dev"
done
exit $fail
