-- Preventa de PoCs: fecha fin prevista, bloqueos y plan vivo importado de PoC Planner (.xlsx).
-- También amplía el historial con bloqueos abiertos y resueltos.

ALTER TABLE pocs ADD COLUMN target_end_date TEXT; -- fecha fin prevista de la PoC ('YYYY-MM-DD')

CREATE TABLE IF NOT EXISTS poc_blockers (
  id          INTEGER PRIMARY KEY,
  poc_id      INTEGER NOT NULL REFERENCES pocs(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  owner_kind  TEXT NOT NULL CHECK (owner_kind IN ('client', 'engineering', 'partner', 'me')),
  notes       TEXT,
  created_at  TEXT NOT NULL,
  resolved_at TEXT
);

CREATE INDEX IF NOT EXISTS poc_blockers_poc ON poc_blockers (poc_id, resolved_at);

CREATE TABLE IF NOT EXISTS poc_plans (
  poc_id         INTEGER PRIMARY KEY REFERENCES pocs(id) ON DELETE CASCADE,
  source_file    TEXT,
  title          TEXT,
  subtitle       TEXT,
  kickoff_date   TEXT,
  start_date     TEXT,
  tests_end_date TEXT,
  end_date       TEXT,
  summary_json   TEXT NOT NULL DEFAULT '{}',
  imported_at    TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS poc_plan_events (
  id          INTEGER PRIMARY KEY,
  poc_id      INTEGER NOT NULL REFERENCES pocs(id) ON DELETE CASCADE,
  date        TEXT,
  day_label   TEXT,
  phase       TEXT,
  phase_title TEXT,
  title       TEXT NOT NULL,
  kind        TEXT NOT NULL,
  detail      TEXT,
  owner       TEXT,
  modality    TEXT,
  duration    TEXT,
  expected    TEXT,
  done        INTEGER NOT NULL DEFAULT 0,
  sort_order  INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS poc_plan_events_poc  ON poc_plan_events (poc_id, sort_order);
CREATE INDEX IF NOT EXISTS poc_plan_events_date ON poc_plan_events (date);

CREATE TABLE IF NOT EXISTS poc_plan_prereqs (
  id            INTEGER PRIMARY KEY,
  poc_id        INTEGER NOT NULL REFERENCES pocs(id) ON DELETE CASCADE,
  num           INTEGER,
  title         TEXT NOT NULL,
  client_action TEXT,
  vendor_action TEXT,
  due_date      TEXT,
  lead_time     TEXT,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done')),
  notes         TEXT,
  sort_order    INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS poc_plan_prereqs_poc ON poc_plan_prereqs (poc_id, sort_order);
CREATE INDEX IF NOT EXISTS poc_plan_prereqs_due ON poc_plan_prereqs (due_date);

CREATE TABLE IF NOT EXISTS poc_plan_kpis (
  id            INTEGER PRIMARY KEY,
  poc_id        INTEGER NOT NULL REFERENCES pocs(id) ON DELETE CASCADE,
  category      TEXT NOT NULL,
  name          TEXT NOT NULL,
  how_to_verify TEXT,
  criteria      TEXT,
  result        TEXT NOT NULL DEFAULT 'pending' CHECK (result IN ('pending', 'pass', 'issue', 'na')),
  comments      TEXT,
  sort_order    INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS poc_plan_kpis_poc ON poc_plan_kpis (poc_id, sort_order);

-- Ampliamos el CHECK de activity.kind para registrar bloqueos y desbloqueos en la bitácora.
DROP VIEW IF EXISTS v_week_log;

CREATE TABLE activity_new (
  id          INTEGER PRIMARY KEY,
  item_id     INTEGER REFERENCES items(id) ON DELETE CASCADE,
  poc_id      INTEGER REFERENCES pocs(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('created', 'touch', 'reply', 'note', 'done', 'rescheduled',
                                            'paused', 'resumed', 'finished', 'won', 'lost', 'submitted', 'declined',
                                            'blocked', 'unblocked')),
  channel     TEXT,
  body        TEXT,
  meta        TEXT,
  occurred_at TEXT NOT NULL,
  company     TEXT
);

INSERT INTO activity_new (id, item_id, poc_id, kind, channel, body, meta, occurred_at, company)
SELECT id, item_id, poc_id, kind, channel, body, meta, occurred_at, company FROM activity;

DROP TABLE activity;
ALTER TABLE activity_new RENAME TO activity;

CREATE INDEX activity_item ON activity (item_id, occurred_at);
CREATE INDEX activity_poc  ON activity (poc_id, occurred_at);
CREATE INDEX activity_time ON activity (occurred_at);

CREATE VIEW v_week_log AS
SELECT strftime('%G-W%V', a.occurred_at) AS week,
       a.id, a.kind, a.channel, a.body, a.occurred_at,
       a.item_id, i.title, i.category, i.company, i.contact, i.parent_id,
       coalesce(a.poc_id, i.poc_id) AS poc_id, p.name AS poc_name, p.kind AS poc_kind
FROM activity a
LEFT JOIN items i ON i.id = a.item_id
LEFT JOIN pocs  p ON p.id = coalesce(a.poc_id, i.poc_id)
WHERE a.kind <> 'created';
