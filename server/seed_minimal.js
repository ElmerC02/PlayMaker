// seed_minimal.js
const { Client } = require("pg");
(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  try {
    await c.connect();
    // Teams
    await c.query(`INSERT INTO teams (name, abbreviation) VALUES
      ('Los Angeles Home','LAH'), ('San Diego Away','SDA')
      ON CONFLICT (abbreviation) DO NOTHING;`);
    // Player on LAH
    const home = await c.query(`SELECT id FROM teams WHERE abbreviation='LAH' LIMIT 1;`);
    const homeId = home.rows[0].id;
    const pl = await c.query(`
      INSERT INTO players (team_id, first_name, last_name, position, number)
      VALUES ($1,'Test','Player','G',1)
      ON CONFLICT DO NOTHING
      RETURNING id;`, [homeId]);
    const playerId = pl.rows[0]?.id ?? (await c.query(
      `SELECT id FROM players WHERE team_id=$1 AND first_name='Test' AND last_name='Player' LIMIT 1;`, [homeId]
    )).rows[0].id;
    // Game tomorrow
    const away = await c.query(`SELECT id FROM teams WHERE abbreviation='SDA' LIMIT 1;`);
    const game = await c.query(`
      INSERT INTO games (external_id, home_team_id, away_team_id, game_time, status)
      VALUES ('TESTGAME1', $1, $2, NOW() + INTERVAL '1 day', 'scheduled')
      ON CONFLICT DO NOTHING
      RETURNING id;`, [homeId, away.rows[0].id]);
    const gameId = game.rows[0]?.id ?? (await c.query(
      `SELECT id FROM games WHERE external_id='TESTGAME1' LIMIT 1;`
    )).rows[0].id;

    console.log({ playerId, gameId });
  } catch (e) {
    console.error("ERROR:", e.message);
    process.exitCode = 1;
  } finally { await c.end(); }
})();
