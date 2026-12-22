# Analyse, Datenquellen und Plan

Stand 22.12.2026. „Geprüft“ heißt: an diesem Tag selbst abgerufen.

## Abgleich mit der Referenz-App

Grundlage ist die Funktionsseite von takt. Die takt-Web-App selbst wurde nicht bedient, weil sie eine Einwilligung verlangt.

| takt | Elbgleis |
|---|---|
| Abfahrten, Verspätung, Steig, Auslastung, Favoriten | ja |
| Verbindungssuche, Früher/Später, Preis, Tarifzone, Zwischenhalt mit Aufenthalt | ja |
| Live-Fahrt mit Karte, Umstiegs- und Ausstiegsalarm, „Bahn verpasst“ | ja |
| Störungen, Push für gemerkte Linien | ja, Push braucht einen öffentlichen Server |
| Kreis: „Bin da“ (bei takt angekündigt) | ja, ohne Kinderkonten und SOS |
| Einfach & Groß, 7 Sprachen, RTL, Farbpalette, Gehtempo | ja |
| Konto per E-Mail-Code | ersetzt durch geheimen Code ohne personenbezogene Daten |
| Erfahrung aus wochenlanger Messung | nur eigene Beobachtungen auf dem Gerät |
| Zweiter Abgleich mit Daten der Deutschen Bahn | **fehlt**, braucht einen DB-API-Schlüssel |
| Automatische Übersetzung der Meldungen | **fehlt**, braucht einen Übersetzungsdienst |
| Android-Live-Anzeige auf dem Sperrbildschirm | ja, im Emulator geprüft (Android 16) |
| Live Activities, Dynamic Island, Apple Watch | **fehlt**, braucht nativen Code und Tests auf Mac und Geräten |

## Datenquellen

| Quelle | Inhalt | Zugang | Nutzung |
|---|---|---|---|
| VVO WebAPI (geprüft) | Abfahrten, Routing, Fahrtverlauf, Meldungen, Preise, ganz Sachsen | offen, ohne Schlüssel | **Keine veröffentlichten Bedingungen gefunden.** Die Bedingungen der VVO-Widgets verbieten kommerzielle Nutzung ohne Zustimmung. Vor Veröffentlichung schriftlich beim VVO anfragen. |
| VVO-Haltestellenliste (geprüft) | 3930 Haltestellen mit Linien | offen | Lizenztext nicht erreichbar (404), mit anfragen |
| OpenFreeMap (geprüft) | Vektorkarte | offen | auch kommerziell; Nennung; höchstens 3000 Kacheln je Offline-Gebiet |
| nextbike GBFS (geprüft) | MOBIbike-Stationen, freie Räder | offen | CC0 |
| Valhalla/FOSSGIS (geprüft) | Radrouten, Höhen | offen | faire Nutzung; bei Veröffentlichung anmelden oder selbst betreiben |
| Open-Meteo (geprüft) | Regen, Temperatur | offen | kostenlos nur nicht kommerziell, 10 000 Abrufe/Tag; CC BY 4.0 |
| Transitous (geprüft) | Routing für ganz Deutschland und darüber hinaus | offen | nur quelloffene, nicht kommerzielle Projekte, Kontaktangabe nötig: Kandidat für die Erweiterung |
| DB, DELFI | Zugdaten, bundesweiter Fahrplan | Konto nötig | nicht geprüft |
| Aufzugstatus | – | bei der DB nur mit Schlüssel | App sagt, dass der Status unbekannt ist |

Fahrzeugpositionen: Der VVO liefert keine GPS-Daten. Die App berechnet die Position aus gemeldeten Echtzeiten, sagt das dazu und zeigt ohne Echtzeit keine.

## Technikentscheidung

Web-Technik (TypeScript, Preact, MapLibre) mit Capacitor und Electron. Der Browser ist eine geforderte Plattform und soll klein und barrierefrei sein; dort ist Flutter schwächer. React Native deckt Web und Linux nur über Zusatzprojekte ab. Tauri wäre kleiner als Electron, braucht aber Rust auf jedem Baurechner; ein Wechsel beträfe nur `desktop/`. Preis der Entscheidung: Live Activities, Widgets und Watch brauchen eigenen Swift- bzw. Kotlin-Code.

## Zusatzfunktionen, bewertet

Nutzen, Machbarkeit und Daten von 1 bis 5 (5 = am besten), Aufwand in S/M/L.

| Funktion | Nutzen | Machbar | Daten | Aufwand | Stand |
|---|---|---|---|---|---|
| Ganze Sätze im Suchfeld, lokal ausgewertet (Deutsch) | 5 | 5 | 5 | M | fertig |
| Bewertung nach 9 Profilen plus eigener Gewichtung | 5 | 5 | 5 | M | fertig |
| Anschlusswahrscheinlichkeit (Schätzung) | 5 | 4 | 4 | M | fertig |
| Plan B je Umstieg (nächste Fahrten) | 5 | 5 | 5 | S | fertig |
| „In welcher Bahn sitze ich?“ | 4 | 4 | 4 | M | fertig |
| Hinweis, ob eine Abfahrt zu Fuß erreichbar ist | 5 | 5 | 5 | S | fertig |
| Fairer Treffpunkt für zwei Personen | 4 | 5 | 5 | M | fertig |
| Rad zur Haltestelle als kombinierte Route | 4 | 4 | 4 | M | fertig |
| Höhenprofil und steilste Stelle | 3 | 5 | 4 | S | fertig |
| Regen in der Bewertung | 3 | 5 | 5 | S | fertig |
| Verschlüsselte Standortfreigabe per Link | 4 | 5 | 5 | M | fertig |
| Sync ohne Konto | 4 | 5 | 5 | M | fertig |
| Eigene Pünktlichkeitsstatistik je Linie | 4 | 5 | 4 | S | fertig |
| Treppen in der barrierefreien Bewertung | 4 | 5 | 4 | S | fertig |
| Kalendereintrag mit Losgeh-Erinnerung | 3 | 5 | 5 | S | fertig |
| Ab wann sich die Tageskarte lohnt | 3 | 5 | 5 | S | fertig |
| Letzte Verbindung der Nacht | 4 | 5 | 5 | S | fertig, fest bis 01:30 Uhr |
| E-Scooter, Carsharing, Taxi | 3 | 3 | 2 | M | offen: Datenlage ungeklärt |
| Pünktlichkeit aller Linien aus Servermessung | 5 | 4 | 4 | L | offen |

## Plan

1. **Rechte klären:** VVO anfragen, Name und Marke prüfen, Impressum und Datenschutzerklärung.
2. **Server:** HTTPS-Domain, `VAPID_SUBJECT`, `VITE_API`.
3. **Geräte:** Android läuft im Emulator (Android 16); offen sind echte Geräte, Signatur und iOS auf einem Mac.
4. **Nativ:** Apple-Karte und iOS-Build auf einem Mac prüfen, iOS Live Activity, dann Watch.
5. **Daten:** DB als zweite Quelle für Züge, Servermessung der Pünktlichkeit.
6. **Deutschland:** zweiter `Provider`, z. B. auf Transitous.
