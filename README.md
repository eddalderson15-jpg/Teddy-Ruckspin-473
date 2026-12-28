# Engine & iron

A training planner and journal that installs on a phone's Home Screen and works offline. It grew out of the "Engine and iron" Claude artifact.

| Tab | Purpose |
|---|---|
| Today | The day's sessions, effort and session notes, a check-in (sleep, energy, soreness, mood) and a journal entry |
| Week | Free time in, balanced swim, bike, run and strength week out; calendar export |
| Journal | Every entry, with search and trends |
| Bench | Estimated 1RM, training max, projection and plate loader |
| Setup | Start date, targets, return-to-training check, backup and restore |

## Layout

The app is static and has no build step or dependencies. Everything served is in `docs/`.

- `model.js`: dates, phases, session generation, prescriptions and data clean-up (no DOM; covered by tests)
- `app.js`: screens, storage and backup
- `sw.js`: offline cache. Add any new file to its `FILES` list

`npm start` serves it at http://localhost:8080 and `npm test` runs the tests.

## Hosting

Any static HTTPS host works. For GitHub Pages: Settings > Pages > Deploy from a branch > `/docs`. Pages needs a public repository on a free GitHub plan.

## Data

The installed app keeps the journal in that phone's browser storage and sends it nowhere. Use Setup > Save a backup regularly. Opened as a Claude artifact, the same code syncs to the owner's Claude account instead.
