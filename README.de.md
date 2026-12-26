<p align="center">
  <img src="docs/img/hero.webp" alt="Elbgleis: Wissen, wann du los musst. Quelloffene Nahverkehrs-App für Dresden und Sachsen." width="100%">
</p>

<p align="center"><a href="README.md">English</a> · <b>Deutsch</b></p>

Die meisten Apps sagen dir, wann die Bahn fährt. **Elbgleis sagt dir, wann *du* los musst**, mit Fußweg und Verspätung. Danach begleitet es dich bis zum Aussteigen.

Eine App für Web, Android, iPhone, iPad und Computer. Ohne Werbung, ohne Tracking, ohne Konto.

## Das kann Elbgleis

- **Versteht ganze Sätze.** „Morgen um 8 zum Hauptbahnhof“ genügt. Auch auf Englisch und mit Zwischenhalt: „Von Pirna über Postplatz nach Meißen“. Ausgewertet wird auf deinem Gerät, ohne KI-Dienst.
- **Sortiert nach deinem Geschmack.** Schnell, zuverlässig, wenig Umstiege, barrierefrei oder deine eigene Mischung.
- **Hat einen Plan B.** Bei jedem Umstieg siehst du, wie wahrscheinlich er klappt und was danach fährt.
- **„In welcher Bahn sitze ich?“** Findet deine Bahn, wenn du einfach eingestiegen bist.
- **Fairer Treffpunkt.** Sucht eine Haltestelle, die für zwei Personen passt.
- **Android-Sperrbildschirm.** Countdown und Ausstiegsalarm, auch bei gesperrtem Handy.
- **Privat teilen.** Standort, Sync und Familienkreis sind Ende-zu-Ende verschlüsselt.
- **Für alle.** „Einfach & Groß“, barrierefreie Wege, hell und dunkel, 7 Sprachen.

**Nichts wird erfunden.** Fehlen Echtzeitdaten, sagt die App das. Fahrzeugpositionen sind aus gemeldeten Zeiten berechnet und so gekennzeichnet.

## Ausprobieren

**Nur die App?** [Testversion für Android oder Windows laden](https://github.com/lxap-dev/elbgleis/releases/tag/v0.3.0).

**Den Code starten?** Du brauchst [Node.js 24](https://nodejs.org).

```sh
git clone https://github.com/lxap-dev/elbgleis.git
cd elbgleis
npm ci
npm run build
npm start
```

Dann http://localhost:8787 öffnen. Plattformen, Server und Aufbau stehen in der [englischen README](README.md), Hintergründe in der [Analyse](docs/analyse.md).

## Mitmachen

Fehler gefunden oder eine Idee? [Schreib ein Issue](https://github.com/lxap-dev/elbgleis/issues/new/choose), gern auf Deutsch. Wie du mitprogrammierst, steht in [CONTRIBUTING.md](CONTRIBUTING.md).

## Gut zu wissen

Elbgleis ist ein **inoffizielles** Hobbyprojekt und gehört nicht zu VVO oder DVB. Der Name ist ein Arbeitstitel. Der Code steht unter der [MIT-Lizenz](LICENSE), die Daten nicht: Für sie gelten die Bedingungen der jeweiligen Quelle.
