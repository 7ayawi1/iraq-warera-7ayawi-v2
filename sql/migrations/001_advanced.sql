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
ALTER TABLE president_terms ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_pres_terms_country_start
  ON president_terms (country_id, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_pres_terms_open
  ON president_terms (country_id)
  WHERE ended_at IS NULL;
