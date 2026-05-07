CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  display_name TEXT,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS teams (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  abbreviation TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS games (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id INT UNIQUE,
  home_team_id INT REFERENCES teams(id) ON DELETE SET NULL,
  away_team_id INT REFERENCES teams(id) ON DELETE SET NULL,
  game_time TIMESTAMPTZ NOT NULL,
  status TEXT DEFAULT 'scheduled',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS players (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id INT UNIQUE,
  team_id INT REFERENCES teams(id) ON DELETE SET NULL,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  position TEXT,
  number INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS picks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_id UUID REFERENCES games(id) ON DELETE SET NULL,
  player_id UUID REFERENCES players(id) ON DELETE SET NULL,
  market TEXT NOT NULL,
  value NUMERIC NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('over','under')),
  stat_type TEXT,
  over_under TEXT,
  game_external_id INT,
  player_external_id INT,
  line NUMERIC,
  status TEXT DEFAULT 'pending',
  result TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, game_external_id, player_external_id, market)
);

CREATE TABLE IF NOT EXISTS user_wallets (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  balance INT NOT NULL DEFAULT 0 CHECK (balance >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS wallet_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount INT NOT NULL,
  reason TEXT NOT NULL,
  meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION credit_debit_wallet(
  p_user_id UUID,
  p_amount INT,
  p_reason TEXT,
  p_meta JSONB DEFAULT '{}'::jsonb
)
RETURNS TABLE(new_balance INT)
LANGUAGE plpgsql
AS $$
DECLARE
  v_balance INT;
BEGIN
  INSERT INTO user_wallets (user_id, balance, updated_at)
  VALUES (p_user_id, 0, NOW())
  ON CONFLICT (user_id) DO NOTHING;

  UPDATE user_wallets
  SET balance = balance + p_amount,
      updated_at = NOW()
  WHERE user_id = p_user_id
    AND balance + p_amount >= 0
  RETURNING balance INTO v_balance;

  IF v_balance IS NULL THEN
    RAISE EXCEPTION 'insufficient_funds';
  END IF;

  INSERT INTO wallet_transactions (user_id, amount, reason, meta, created_at)
  VALUES (p_user_id, p_amount, COALESCE(p_reason, 'misc'), COALESCE(p_meta, '{}'::jsonb), NOW());

  new_balance := v_balance;
  RETURN NEXT;
END;
$$;

CREATE TABLE IF NOT EXISTS pack_types (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  price_coins INT NOT NULL DEFAULT 0,
  cost INT NOT NULL DEFAULT 0,
  size INT NOT NULL DEFAULT 3,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cards (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  team TEXT,
  rarity TEXT NOT NULL DEFAULT 'common',
  image_url TEXT,
  is_rookie BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pack_odds (
  id SERIAL PRIMARY KEY,
  pack_type_id INT NOT NULL REFERENCES pack_types(id) ON DELETE CASCADE,
  rarity TEXT NOT NULL,
  weight NUMERIC NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS pack_allowed_cards (
  pack_type_id INT NOT NULL REFERENCES pack_types(id) ON DELETE CASCADE,
  card_id INT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  PRIMARY KEY (pack_type_id, card_id)
);

CREATE TABLE IF NOT EXISTS user_packs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pack_type_id INT NOT NULL REFERENCES pack_types(id) ON DELETE CASCADE,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  opened_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'sealed',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_cards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  card_id INT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  obtained_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_coin_rewards (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  last_claimed_drop_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_pack_rewards (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  last_granted_at TIMESTAMPTZ NOT NULL DEFAULT '1970-01-01 00:00:00+00'
);

INSERT INTO pack_types (code, name, price_coins, cost, size)
VALUES
  ('base', 'Base Pack', 200, 200, 3),
  ('premium', 'Premium Pack', 500, 500, 5)
ON CONFLICT (code) DO NOTHING;

INSERT INTO pack_odds (pack_type_id, rarity, weight)
SELECT pt.id, x.rarity, x.weight
FROM pack_types pt
CROSS JOIN (
  VALUES
    ('common', 70),
    ('rare', 22),
    ('epic', 7),
    ('legendary', 1)
) AS x(rarity, weight)
WHERE pt.code IN ('base', 'premium')
ON CONFLICT DO NOTHING;
