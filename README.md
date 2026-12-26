<p align="center">
  <img src="docs/img/hero.webp" alt="Elbgleis: know when to leave, not just when it leaves. Open-source transit app for Dresden and Saxony." width="100%">
</p>

<p align="center">
  <a href="https://github.com/lxap-dev/elbgleis/actions/workflows/build.yml"><img src="https://github.com/lxap-dev/elbgleis/actions/workflows/build.yml/badge.svg?branch=main" alt="Tests"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-ffd21f?labelColor=14130c" alt="License: MIT"></a>
  <a href="https://lxap-dev.github.io/preopen/#lxap-dev/elbgleis"><img src="https://lxap-dev.github.io/preopen/site/badge.svg" alt="preopen: see what this repo runs"></a>
  <img src="https://img.shields.io/badge/ads-none-ffd21f?labelColor=14130c" alt="No ads">
  <img src="https://img.shields.io/badge/account-not_needed-ffd21f?labelColor=14130c" alt="No account needed">
</p>

<p align="center"><b>English</b> · <a href="README.de.md">Deutsch</a></p>

Most transit apps tell you when the tram leaves. **Elbgleis tells you when *you* have to leave**, walking time and delays included. Then it stays with you until you get off.

One TypeScript codebase for web, Android, iPhone, iPad and desktop. No ads, no tracking, no account.

<table>
  <tr>
    <td width="25%"><img src="docs/img/home.webp" alt="Home screen: leave in 2 minutes to get home"></td>
    <td width="25%"><img src="docs/img/stop.webp" alt="Live departures at Postplatz with delays and occupancy"></td>
    <td width="25%"><img src="docs/img/trip.webp" alt="Trip search with a recommended connection"></td>
    <td width="25%"><img src="docs/img/live.webp" alt="Live trip with map and countdown"></td>
  </tr>
  <tr>
    <td align="center"><b>When to leave</b></td>
    <td align="center"><b>Live departures</b></td>
    <td align="center"><b>Trips that suit you</b></td>
    <td align="center"><b>Guided to the end</b></td>
  </tr>
</table>

## What it does

- **Understands sentences.** Type `Morgen um 8 zum Hauptbahnhof` ("tomorrow at 8 to the main station"). English works too: `From Pirna to Meißen via Postplatz tomorrow by 10 am`. It is parsed on your device, no AI service involved.
- **Ranks trips your way.** Fast, reliable, few changes, step-free, or your own mix.
- **Has a plan B.** Every change shows how likely you are to make it, and what comes next if you don't.
- **"Which vehicle am I on?"** Finds your tram when you jumped on the first one that came.
- **Fair meeting point.** Finds a stop that works for two people.
- **Android lock screen.** Countdown and exit alarm, even while the phone is locked.
- **Private sharing.** Live location, sync and family circle are end-to-end encrypted. The server never sees plain text.
- **For everyone.** Large and simple mode, step-free routes, light and dark, 7 languages: German, English, Czech, Polish, Turkish, Ukrainian and Arabic (right to left).

**It never makes things up.** If there is no live data, the app says so. Vehicle positions are calculated from reported times and labelled that way.

## Try it

**Just want the app?** [Download the test version](https://github.com/lxap-dev/elbgleis/releases/tag/v0.3.0) for Android or Windows.

**Want to run the code?** You need [Node.js 24](https://nodejs.org).

```sh
git clone https://github.com/lxap-dev/elbgleis.git
cd elbgleis
npm ci
npm run build
npm start
```

Open http://localhost:8787 and you are looking at real departures.

| Platform | Status | Build it |
|---|---|---|
| Web | works | `npm run build && npm start` |
| Web without a server | works | `npm run web` (put your legal notice in `.env.web.local`, output in `release/web`) |
| Private web app for friends | tested locally | `npm run web:privat`, upload `release/privat` to Cloudflare Pages and set the secret `ZUGANGSCODES` (`name code` pairs separated by commas, codes of 20+ characters); in the project settings let Functions **fail closed**, otherwise the site opens without a code once the daily request limit is reached |
| Windows | works | `npm run dist` |
| Android | tested in the emulator (Android 16) | `npm run mobile`, then `./gradlew assembleDebug` in `android/` (JDK 21, SDK 37) |
| iPhone, iPad | runs on an iPhone 13 (iOS 27) | `npm run mobile`, then Xcode. Native Apple Maps included |
| macOS, Linux | not tested yet, **testers wanted** | `npm run dist` |

## Bring it to your city

Everything specific to Dresden sits behind one interface: [`Provider`](src/provider.ts), six methods and a name. [`src/vvo.ts`](src/vvo.ts) is the first one. Write a second one for your transit network and the interface, ranking, live trips and maps work with it.

```mermaid
flowchart LR
  VVO[VVO: Dresden and Saxony] --> P[Provider]
  You[Your city] -.-> P
  P --> Core[Ranking, live trip, sentence parser]
  Core --> UI[Preact interface]
  UI --> Web & Android & iOS & Desktop
```

[Tell us which city you want](https://github.com/lxap-dev/elbgleis/issues/new?template=city.yml), or read [CONTRIBUTING.md](CONTRIBUTING.md) and start.

## Run your own server

Departures and trips come straight from the transit network. The small server in [`server/`](server/server.mjs) is only needed for sync, sharing and push. It must be behind HTTPS.

| Variable | Effect |
|---|---|
| `VAPID_SUBJECT` | `mailto:` address of the operator. Without it, web push is off |
| `TRUST_PROXY=1` | Required behind your own reverse proxy, otherwise all users share one rate limit. Never set it without one: the limit uses the last `X-Forwarded-For` address |
| `DB_FILE`, `PORT` | Location of the SQLite file, port |
| `VITE_API` (at build time) | Public server address, needed for Android, iOS and desktop |

## What is next

- iPhone Live Activities and Apple Watch
- macOS and Linux tested on real machines
- A second city

Bug found or idea? [Open an issue](https://github.com/lxap-dev/elbgleis/issues/new/choose). If Elbgleis got you to your tram on time, a ⭐ helps others find it.

## Good to know

Elbgleis is an **unofficial** hobby project and not connected to VVO or DVB. The name is a working title.

The code is under the [MIT license](LICENSE). **The data is not**; each source has its own terms, so check them before you publish or sell something built on this:

[VVO](https://www.vvo-online.de) (timetable, stops, live data; no published terms for the API found) · [OpenStreetMap](https://www.openstreetmap.org/copyright), [OpenMapTiles](https://openmaptiles.org) and [OpenFreeMap](https://openfreemap.org) (map) · [nextbike](https://www.nextbike.de) (bikes, CC0) · [Valhalla by FOSSGIS](https://valhalla.openstreetmap.de) (bike routes, fair use) · [Open-Meteo](https://open-meteo.com) (weather, CC BY 4.0, non-commercial)
