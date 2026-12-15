-- Cuentas creadas a mano: salen en Cuentas aunque todavía no tengan tareas ni PoCs. Las demás filas de accounts
-- solo guardan datos de cuentas que salen solas (su enlace de HubSpot, su ubicación) y no crean la cuenta.
-- Se rehace la tabla (en vez de ALTER … ADD COLUMN) para que la migración se pueda volver a aplicar sin error.
CREATE TABLE accounts_new (
  key                TEXT PRIMARY KEY,
  name               TEXT NOT NULL,
  hubspot_company_id TEXT,
  hubspot_url        TEXT,
  updated_at         TEXT NOT NULL,
  country            TEXT,
  region             TEXT,
  city               TEXT,
  manual             INTEGER NOT NULL DEFAULT 0
);

INSERT INTO accounts_new (key, name, hubspot_company_id, hubspot_url, updated_at, country, region, city)
SELECT key, name, hubspot_company_id, hubspot_url, updated_at, country, region, city FROM accounts;

DROP TABLE accounts;
ALTER TABLE accounts_new RENAME TO accounts;

-- Partners con los que trabajamos. Los nombres viven solo en la base local. Un partner también sale solo, sin fila
-- aquí, si alguna PoC o RFP lo tiene en su campo partner. key = nombre normalizado (sin mayúsculas ni acentos).
--   aliases       = otras formas de escribirlo en las PoCs, una por línea («Socio» para «Socio Tech»).
--   hubspot_value = su valor en las propiedades de deal «Partner (Primary)» / «Partner (Secondary)» de HubSpot.
CREATE TABLE IF NOT EXISTS partners (
  key                TEXT PRIMARY KEY,
  name               TEXT NOT NULL,
  aliases            TEXT,
  hubspot_value      TEXT,
  hubspot_company_id TEXT,
  hubspot_url        TEXT,
  website            TEXT,
  notes              TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);
