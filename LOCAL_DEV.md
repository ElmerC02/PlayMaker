# Local Development

This branch restores a local-first setup for PlayMaker while keeping the original Azure deployment code available.

## What Runs Locally

- Frontend: VS Code Live Server from the `public/` folder
- Main app API: `http://localhost:5000`
- Sports data proxy: `http://localhost:8080`

The frontend reads these values from `public/js/config.js`.

## Requirements

- Node.js 20 or newer
- VS Code Live Server extension
- PostgreSQL for the main API
- SportsDataIO API key for live NBA data
- The Odds API key for live player prop odds

## 1. Configure Environment Variables

Create local env files from the examples:

```bash
cp server/.env.example server/.env
cp backend/.env.example backend/.env
```

Fill in:

- `server/.env`: `DATABASE_URL`, `ADMIN_KEY`, and optionally `SPORTSDATA_API_KEY`
- `backend/.env`: `SPORTSDATA_API_KEY` and `ODDS_API_KEY`

`server/server.js` and the card seeding script both load `server/.env` automatically for local development.

## 2. Create the Local Database

Create a PostgreSQL database, then apply the local schema:

```bash
createdb playmaker
psql "postgres://localhost:5432/playmaker" -f server/local_schema.sql
```

Update `server/.env` so `DATABASE_URL` points at that database. Example:

```env
DATABASE_URL=postgres://localhost:5432/playmaker
ADMIN_KEY=local-dev-admin
```

Optional but recommended for shop/locker testing: seed card metadata from the CSV in `cards/`.

```bash
cd server
npm install
npm run db:seed-cards
```

## 3. Start the Local Services

Start the main API:

```bash
cd server
npm run dev
```

In a second terminal:

```bash
cd backend
npm install
npm start
```

## 4. Start the Frontend

In VS Code:

1. Open the project folder.
2. Right-click `public/home.html`.
3. Select `Open with Live Server`.

Live Server normally opens on `http://localhost:5500`. The API CORS allowlists include the common Live Server ports `5500`, `5501`, and `5502`.

## 5. Expected Local URLs

- Frontend: `http://localhost:5500/home.html`
- Main API health: `http://localhost:5000/api/health`
- Proxy health: `http://localhost:8080/api/health`
- Games proxy: `http://localhost:8080/games/today`

## Notes

- The production Azure URLs are still preserved for historical reference and deployment workflows.
- The Azure-hosted version is no longer running.
- Live sports data still depends on valid third-party API keys.
- Database-backed features such as login, picks, wallet balance, packs, and locker require the local PostgreSQL schema above.
