# Contributing

German or English, both are fine. Code comments are in German.

```sh
npm ci
npm test         # logic, server, translations; no network needed
npm run build    # type check and web app
npm run e2e      # real flows in Microsoft Edge against the live transit data
npm run dev      # development server
```

## Where things are

| Path | What |
|---|---|
| `src/provider.ts`, `src/vvo.ts` | Interface of a transit network and its first implementation |
| `src/rank.ts`, `src/live.ts`, `src/assistant.ts` | Ranking, live trip, sentence parser. Pure functions, tested without network |
| `src/plan.ts`, `src/extras.ts` | Stopovers, bike, meeting point, weather, offline map |
| `src/map.tsx`, `src/applemap.tsx` | MapLibre everywhere, Apple Maps on iPhone and iPad |
| `src/cloud.ts`, `server/server.mjs` | End-to-end encrypted rooms, push |
| `android/`, `ios/`, `desktop/` | Shells around the same web app |

## Rules

- **No invented data.** No simulated departures, delays or positions. Say what is missing.
- **Translations:** the German text is the key: `t('Losgehen in')`. Every new text needs an entry in all six languages in `src/i18n.json`; `npm test` checks this.
- **No tracking, no required account, no paid API** for basic functions.
- Keep changes small and say in the pull request how you tested them.

## Adding a city

Implement `Provider` from `src/provider.ts`. Save real responses as fixtures in `test/fixtures` and test the parser against them, as `test/core.test.ts` does for VVO. Check the terms of the data source and link them in the pull request.

## Windows

The project path must not be very long, otherwise building the installer (NSIS) fails.

## Security

Please don't report vulnerabilities in public issues. Use **Security → Report a vulnerability** on GitHub.
