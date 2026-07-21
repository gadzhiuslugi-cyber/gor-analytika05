-- Схема базы данных для дашборда "ГорАналитика"
-- Выполните этот скрипт в Supabase → SQL Editor перед первым подключением сайта.

CREATE TABLE IF NOT EXISTS service_requests (
  id                  BIGSERIAL PRIMARY KEY,
  report_date         DATE,
  period_label        TEXT,
  service_name        TEXT NOT NULL,
  applications_count  INTEGER NOT NULL DEFAULT 0,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_service_requests_date ON service_requests(report_date);

CREATE TABLE IF NOT EXISTS incident_reports (
  id                BIGSERIAL PRIMARY KEY,
  incident_date     DATE,
  incident_time     TEXT,
  department        TEXT,
  room              TEXT,
  problem           TEXT,
  solution          TEXT,
  executor          TEXT,
  resolution_time   TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_incident_reports_date ON incident_reports(incident_date);

CREATE TABLE IF NOT EXISTS incident_executors (
  id          BIGSERIAL PRIMARY KEY,
  full_name   TEXT NOT NULL UNIQUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE service_requests   ENABLE ROW LEVEL SECURITY;
ALTER TABLE incident_reports   ENABLE ROW LEVEL SECURITY;
ALTER TABLE incident_executors ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow anon read"   ON service_requests   FOR SELECT USING (true);
CREATE POLICY "Allow anon insert" ON service_requests   FOR INSERT WITH CHECK (true);
CREATE POLICY "Allow anon delete" ON service_requests   FOR DELETE USING (true);

CREATE POLICY "Allow anon read"   ON incident_reports   FOR SELECT USING (true);
CREATE POLICY "Allow anon insert" ON incident_reports   FOR INSERT WITH CHECK (true);
CREATE POLICY "Allow anon delete" ON incident_reports   FOR DELETE USING (true);

CREATE POLICY "Allow anon read"   ON incident_executors FOR SELECT USING (true);
CREATE POLICY "Allow anon insert" ON incident_executors FOR INSERT WITH CHECK (true);
CREATE POLICY "Allow anon delete" ON incident_executors FOR DELETE USING (true);
