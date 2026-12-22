#!/bin/bash
# Startet die gebaute App im iPhone- und iPad-Simulator und bedient sie (braucht Xcode und Maestro).
set -euo pipefail
app=ios/App/build/Build/Products/Debug-iphonesimulator/App.app id=app.elbgleis fail=0
mkdir -p shots
for kind in iPhone iPad; do
  dev=$(xcrun simctl list devices available | grep -E "^ +$kind" | head -1 | grep -oE '[0-9A-F-]{36}')
  xcrun simctl boot "$dev"
  xcrun simctl bootstatus "$dev" > /dev/null
  xcrun simctl spawn "$dev" defaults write 'Apple Global Domain' AppleLanguages -array de
  xcrun simctl spawn "$dev" defaults write 'Apple Global Domain' AppleLocale de_DE
  xcrun simctl install "$dev" "$app"
  xcrun simctl privacy "$dev" grant location "$id"
  xcrun simctl location "$dev" set 51.05084,13.73352
  maestro --device "$dev" test --test-output-dir "shots/$kind" test/ios.yaml || fail=1
  xcrun simctl io "$dev" screenshot "shots/$kind-ende.png"
  xcrun simctl spawn "$dev" log show --last 5m --style compact --predicate 'process == "App"' > "shots/$kind.log" || true
  xcrun simctl shutdown "$dev"
done
exit $fail
