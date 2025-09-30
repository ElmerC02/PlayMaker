CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username TEXT UNIQUE,
  email TEXT UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS teams (
  team_id INTEGER PRIMARY KEY,
  abbrev TEXT
);

CREATE TABLE IF NOT EXISTS games (
  game_id TEXT PRIMARY KEY,
  game_date DATE,
  start_time TEXT,
  home_team INTEGER REFERENCES teams(team_id),
  away_team INTEGER REFERENCES teams(team_id),
  status TEXT
);

CREATE TABLE IF NOT EXISTS players (
  player_id TEXT PRIMARY KEY,
  name TEXT,
  position TEXT,
  team_id INTEGER REFERENCES teams(team_id)
);

CREATE TABLE IF NOT EXISTS picks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  stat_type TEXT NOT NULL,
  line DOUBLE PRECISION NOT NULL,
  over_under TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_picks_user_created ON picks (user_id, created_at DESC);
