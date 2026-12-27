-- Phase 4 (Advanced) — Neon PostgreSQL Migration
-- Safe to run multiple times (idempotent)

-- 1) Time Machine: daily snapshots of Iraq & strategic regions map
CREATE TABLE IF NOT EXISTS map_snapshots (
  id BIGSERIAL PRIMARY KEY,
  country_id TEXT NOT NULL,
  taken_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  data JSONB NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_map_snapshots_country_time
  ON map_snapshots (country_id, taken_at DESC);

-- 2) Presidential Terms Archive (with Era classification & Golden Era metadata)
CREATE TABLE IF NOT EXISTS president_terms (
  id BIGSERIAL PRIMARY KEY,
  country_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  username TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  snapshot JSONB,
  election_id TEXT,
  era_badge TEXT,
  era_label TEXT,
  is_golden_era BOOLEAN NOT NULL DEFAULT FALSE,
  highlights TEXT,
  regions_count INTEGER,
  dev_score NUMERIC,
  source TEXT NOT NULL DEFAULT 'live_api',
  edited_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (country_id, user_id, started_at)
);

-- Backwards-compatible upgrades for existing Neon deployments
ALTER TABLE president_terms ADD COLUMN IF NOT EXISTS election_id TEXT;
ALTER TABLE president_terms ADD COLUMN IF NOT EXISTS era_badge TEXT;
ALTER TABLE president_terms ADD COLUMN IF NOT EXISTS era_label TEXT;
ALTER TABLE president_terms ADD COLUMN IF NOT EXISTS is_golden_era BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE president_terms ADD COLUMN IF NOT EXISTS highlights TEXT;
ALTER TABLE president_terms ADD COLUMN IF NOT EXISTS regions_count INTEGER;
ALTER TABLE president_terms ADD COLUMN IF NOT EXISTS dev_score NUMERIC;
ALTER TABLE president_terms ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'live_api';
ALTER TABLE president_terms ADD COLUMN IF NOT EXISTS edited_by TEXT;
ALTER TABLE president_terms ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_pres_terms_country_start
  ON president_terms (country_id, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_pres_terms_open
  ON president_terms (country_id)
  WHERE ended_at IS NULL;

-- 3) Daily historical metrics for SpyWarEra-style 7/30-day curves (pills, treasury, income, oil, population)
CREATE TABLE IF NOT EXISTS country_daily_metrics (
  country_id TEXT NOT NULL,
  metric_date DATE NOT NULL,
  pills_buffed INTEGER NOT NULL DEFAULT 0,
  pills_no_pill INTEGER NOT NULL DEFAULT 0,
  pills_debuffed INTEGER NOT NULL DEFAULT 0,
  pills_coverage_pct NUMERIC NOT NULL DEFAULT 0,
  ready_to_fight INTEGER NOT NULL DEFAULT 0,
  total_players INTEGER NOT NULL DEFAULT 0,
  treasury_money NUMERIC NOT NULL DEFAULT 0,
  daily_income NUMERIC NOT NULL DEFAULT 0,
  population INTEGER NOT NULL DEFAULT 0,
  active_pop INTEGER NOT NULL DEFAULT 0,
  development NUMERIC NOT NULL DEFAULT 0,
  regions_count INTEGER NOT NULL DEFAULT 0,
  weekly_dmg BIGINT NOT NULL DEFAULT 0,
  oil_per_day NUMERIC NOT NULL DEFAULT 0,
  oil_stock NUMERIC NOT NULL DEFAULT 0,
  paper_stock NUMERIC NOT NULL DEFAULT 0,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (country_id, metric_date)
);

CREATE INDEX IF NOT EXISTS idx_daily_metrics_country_date
  ON country_daily_metrics (country_id, metric_date DESC);

-- 4) Citizen Immigration & Departure / Transfer tracking log
CREATE TABLE IF NOT EXISTS citizen_movements (
  id BIGSERIAL PRIMARY KEY,
  country_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  username TEXT NOT NULL,
  avatar_url TEXT,
  level INTEGER NOT NULL DEFAULT 0,
  weekly_dmg BIGINT NOT NULL DEFAULT 0,
  movement_type TEXT NOT NULL, -- 'joined' | 'departed'
  other_country_id TEXT,
  other_country_code TEXT,
  other_country_name TEXT,
  mu_id TEXT,
  mu_name TEXT,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  detected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (country_id, user_id, movement_type, occurred_at)
);

CREATE INDEX IF NOT EXISTS idx_citizen_movements_country_time
  ON citizen_movements (country_id, occurred_at DESC);

-- 5) Server-side Discord Webhook settings & deduplicated alert delivery log
CREATE TABLE IF NOT EXISTS discord_alert_state (
  country_id TEXT PRIMARY KEY,
  webhook_url TEXT,
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  sent_log JSONB NOT NULL DEFAULT '[]'::jsonb,
  known_roster JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
