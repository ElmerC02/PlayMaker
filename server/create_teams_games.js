// create_teams_games.js
const { Client } = require("pg");
(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  try {
    await c.connect();
    await c.query("CREATE EXTENSION IF NOT EXISTS pgcrypto;");
    await c.query(`
      CREATE TABLE IF NOT EXISTS public.teams (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        abbreviation TEXT NOT NULL UNIQUE
      );
    `);
    await c.query(`
      CREATE TABLE IF NOT EXISTS public.games (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        external_id TEXT,
        home_team_id INT REFERENCES teams(id) ON DELETE SET NULL,
        away_team_id INT REFERENCES teams(id) ON DELETE SET NULL,
        game_time TIMESTAMPTZ NOT NULL,
        status TEXT DEFAULT 'scheduled',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    const r = await c.query(`SELECT to_regclass('public.teams') AS teams, to_regclass('public.games') AS games`);
    console.log(r.rows[0]);
  } catch (e) { console.error("ERROR:", e.message); process.exitCode = 1; }
  finally { await c.end(); }
})();
