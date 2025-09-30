// create_players_picks.js
const { Client } = require("pg");

(async () => {
  const c = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
  });
  try {
    await c.connect();
    await c.query("CREATE EXTENSION IF NOT EXISTS pgcrypto;");

    await c.query(`
      CREATE TABLE IF NOT EXISTS public.players (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        team_id INT REFERENCES teams(id) ON DELETE SET NULL,
        first_name TEXT NOT NULL,
        last_name  TEXT NOT NULL,
        position   TEXT,
        number     INT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    await c.query(`
      CREATE TABLE IF NOT EXISTS public.picks (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        game_id   UUID NOT NULL REFERENCES games(id) ON DELETE CASCADE,
        player_id UUID REFERENCES players(id) ON DELETE SET NULL,
        market    TEXT NOT NULL,
        value     NUMERIC NOT NULL,
        direction TEXT NOT NULL CHECK (direction IN ('over','under')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (user_id, game_id, market)
      );
    `);

    const r = await c.query(`
      SELECT to_regclass('public.players') AS players,
             to_regclass('public.picks')   AS picks
    `);
    console.log(r.rows[0]);
  } catch (e) {
    console.error("ERROR:", e.message);
    process.exitCode = 1;
  } finally {
    await c.end();
  }
})();
