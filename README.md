# Consumable Tracker

A self-hosted tracker for household consumables (with optional auto-decrease
over time) and recurring tasks. Single Node process, SQLite storage, no
build step for the UI.

## Run with Docker

```bash
docker compose up -d --build
```

Open http://localhost:3000.

Data lives in the `tracker-data` named volume. Back it up by copying
`/app/data/tracker.db` out of the container, or bind-mount a host folder
instead of the volume in `docker-compose.yml`.

## Run without Docker

```bash
npm install
npm start
```

The DB file is written to `./data/tracker.db` (override with `DATA_DIR`).
Set `PORT` to change the listen port (default `3000`).

## Features

- **Consumables**: name, quantity, unit (count/lbs/oz/kg/g/ml/l/percent),
  optional automatic decrease rate per day/week/month, low-stock alert
  threshold, predicted "empty by" date.
- **Tasks**: due date, priority, optional recurrence (daily/weekly/monthly
  with custom interval). Completing a recurring task advances its due date
  in place — no duplicate records.
- **Categories**: custom names and colors, separate sets for consumables
  and tasks.
- **UI**: responsive (mobile sidebar), dark mode, sort options per view.

## How auto-decrease works

Each consumable has a `decrease_rate` and a `decrease_interval`
(`day`/`week`/`month`). The server tracks `last_auto_decreased_at` and on
each list-fetch (plus a background sweep every 15 minutes) subtracts the
exact fractional amount of time that has passed since the last sweep —
`(elapsed_ms / 86_400_000) * (rate / interval_days)`. Quantities never go
below zero. Refilling resets the timer.

## API (if you want to script it)

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/api/categories` | |
| `POST` | `/api/categories` | `{ name, type, color?, sort_order? }` |
| `PATCH` | `/api/categories/:id` | |
| `DELETE` | `/api/categories/:id` | cascades to items |
| `GET` | `/api/consumables` | runs auto-decrease before returning |
| `POST` | `/api/consumables` | |
| `PATCH` | `/api/consumables/:id` | |
| `DELETE` | `/api/consumables/:id` | |
| `POST` | `/api/consumables/:id/use` | `{ amount }` |
| `POST` | `/api/consumables/:id/refill` | `{ amount }` (sets quantity) |
| `GET` | `/api/tasks` | |
| `POST` | `/api/tasks` | |
| `PATCH` | `/api/tasks/:id` | |
| `DELETE` | `/api/tasks/:id` | |
| `POST` | `/api/tasks/:id/complete` | advances due date if recurring |
| `POST` | `/api/tasks/:id/uncomplete` | |
