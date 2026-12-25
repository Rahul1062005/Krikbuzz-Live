-- Krikbuzz Live PostgreSQL Schema (idempotent)
-- Applies strict constraints, proper types (timestamptz, jsonb, text),
-- and covering/partial indexes aligned with hot match-centre queries.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  password_hash text NOT NULL,
  name text NOT NULL CHECK (char_length(btrim(name)) > 0),
  role text NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower
  ON users (lower(email));

CREATE TABLE IF NOT EXISTS matches (
  id text PRIMARY KEY CHECK (char_length(btrim(id)) > 0),
  title text NOT NULL,
  team_a text NOT NULL,
  team_b text NOT NULL,
  overs_per_innings integer NOT NULL CHECK (overs_per_innings > 0),
  status text NOT NULL DEFAULT 'live' CHECK (status IN ('upcoming', 'live', 'completed')),
  cycle integer NOT NULL DEFAULT 1 CHECK (cycle > 0),
  current_innings integer NOT NULL DEFAULT 1 CHECK (current_innings IN (1, 2)),
  batting_team text NOT NULL,
  bowling_team text NOT NULL,
  last_seq bigint NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS balls (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  seq bigint NOT NULL CHECK (seq > 0),
  cycle integer NOT NULL CHECK (cycle > 0),
  innings integer NOT NULL CHECK (innings IN (1, 2)),
  over_number integer NOT NULL CHECK (over_number >= 1),
  ball_in_over integer NOT NULL CHECK (ball_in_over >= 0 AND ball_in_over <= 6),
  legal_ball boolean NOT NULL,
  runs_bat integer NOT NULL CHECK (runs_bat >= 0 AND runs_bat <= 6),
  extras_type text CHECK (extras_type IS NULL OR extras_type IN ('wide', 'noball', 'bye', 'legbye')),
  extras_runs integer NOT NULL DEFAULT 0 CHECK (extras_runs >= 0),
  total_runs integer NOT NULL CHECK (total_runs = runs_bat + extras_runs),
  is_wicket boolean NOT NULL DEFAULT false,
  wicket_type text,
  batter text NOT NULL,
  bowler text NOT NULL,
  batting_team text NOT NULL,
  bowling_team text NOT NULL,
  commentary text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_balls_match_seq UNIQUE (match_id, seq)
);

-- uq_balls_match_seq serves GET /api/matches/:id/balls?since=<seq> ORDER BY seq ASC.
-- Composite index serves scorecard & innings aggregation for the active cycle.
CREATE INDEX IF NOT EXISTS idx_balls_match_cycle_innings_seq
  ON balls (match_id, cycle, innings, seq);

CREATE TABLE IF NOT EXISTS predictions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  match_id text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  cycle integer NOT NULL CHECK (cycle > 0),
  innings integer NOT NULL CHECK (innings IN (1, 2)),
  over_number integer NOT NULL CHECK (over_number >= 1),
  bucket text NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  points integer CHECK (points IS NULL OR points IN (0, 3, 10)),
  actual_runs integer CHECK (actual_runs IS NULL OR actual_runs >= 0),
  scored boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_predictions_user_match_cycle_over
    UNIQUE (user_id, match_id, cycle, innings, over_number)
);

-- Partial index for fast scoring when an over completes.
CREATE INDEX IF NOT EXISTS idx_predictions_unscored_over
  ON predictions (match_id, cycle, innings, over_number)
  WHERE NOT scored;

-- Partial covering index for fast leaderboard aggregation.
CREATE INDEX IF NOT EXISTS idx_predictions_match_user_scored
  ON predictions (match_id, user_id)
  INCLUDE (points)
  WHERE scored;

CREATE TABLE IF NOT EXISTS chat_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_name text NOT NULL,
  text text NOT NULL CHECK (char_length(btrim(text)) > 0 AND char_length(text) <= 500),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_match_created
  ON chat_messages (match_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_chat_messages_user_id
  ON chat_messages (user_id);

CREATE TABLE IF NOT EXISTS innings_summaries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  cycle integer NOT NULL CHECK (cycle > 0),
  innings integer NOT NULL CHECK (innings IN (1, 2)),
  summary text NOT NULL,
  highlights jsonb NOT NULL DEFAULT '[]'::jsonb,
  stats jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_innings_summaries_match_cycle_innings
    UNIQUE (match_id, cycle, innings)
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_id
  ON push_subscriptions (user_id);
