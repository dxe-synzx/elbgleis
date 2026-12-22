# Elbgleis

Unabhängige Mobilitäts-App für Dresden und Sachsen. „Elbgleis“ ist ein Arbeitstitel; vor einer Veröffentlichung Markenrecherche nötig.

```
npm ci
npm test            # Logik, Server, Übersetzungen
npm run build       # Web-App nach dist/
npm start           # http://localhost:8787 (App und Server)
npm run e2e         # echte Abläufe in Edge gegen die echte Auskunft
npm run dist        # Desktop-Installer für das aktuelle Betriebssystem
npm run mobile      # Android/iOS abgleichen, danach Android Studio bzw. Xcode
node test/android.mjs  # installierte Android-App auf Gerät oder Emulator (ADB=Pfad zu adb)
npm run stops       # Haltestellenverzeichnis erneuern (nach jedem Fahrplanwechsel)
```

| Variable | Wirkung |
|---|---|
| `VAPID_SUBJECT` | `mailto:`-Adresse des Betreibers; ohne sie ist Web-Push aus |
| `DB_FILE`, `PORT` | Speicherort der SQLite-Datei, Port |
| `VITE_API` (beim Build) | öffentliche Serveradresse, nötig für Android, iOS und Desktop |

Der Server muss hinter HTTPS stehen, sonst gibt es im Browser weder Standort noch Push.

## Aufbau

- `src/provider.ts`: Schnittstelle eines Verkehrsverbunds. `src/vvo.ts` ist die erste Umsetzung, weitere Verbünde kommen daneben.
- `src/applemap.tsx`, `ios/App/App/AppleMap.swift`: Apple Maps auf iPhone und iPad, überall sonst zeichnet MapLibre (`src/map.tsx`).
- `android/.../LiveService.java`: Live-Anzeige auf dem Android-Sperrbildschirm. Inhalt aus `src/livetrip.tsx`.
- `src/rank.ts`, `src/live.ts`, `src/assistant.ts`: Bewertung, Live-Fahrt, Sprachverständnis. Reine Funktionen, ohne Netz testbar.
- `src/plan.ts`, `src/extras.ts`: Zwischenhalt, Rad, Treffpunkt, Wetter, Offline-Karte.
- `src/cloud.ts`, `server/server.mjs`: Ende-zu-Ende-verschlüsselte Räume für Sync, Kreis und Freigabe; Push.
- `desktop/`, `android/`, `ios/`: Hüllen um dieselbe Web-App.

Unter Windows darf der Projektpfad nicht sehr lang sein, sonst bricht der Installer-Bau (NSIS) ab.

Android bauen: JDK 21 und Android-SDK 37 nötig, `JAVA_HOME` und `ANDROID_HOME` setzen, dann `npm run mobile` und in `android/` `gradlew assembleDebug`. Für den Play Store braucht es einen eigenen Signaturschlüssel.

Weiteres: [Analyse, Datenquellen und Plan](docs/analyse.md)
