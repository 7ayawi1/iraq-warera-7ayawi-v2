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

-- 2) Presidential Terms Archive
CREATE TABLE IF NOT EXISTS president_terms (
  id BIGSERIAL PRIMARY KEY,
  country_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  username TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  snapshot JSONB,
  UNIQUE (country_id, user_id, started_at)
);

CREATE INDEX IF NOT EXISTS idx_pres_terms_country_start
  ON president_terms (country_id, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_pres_terms_open
  ON president_terms (country_id)
  WHERE ended_at IS NULL;
