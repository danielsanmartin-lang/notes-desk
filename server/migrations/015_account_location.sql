-- Ubicación de cada cuenta: con ella se sabe qué festivos tiene (nacionales, de su comunidad o estado y de su
-- ciudad) y los días sin movimiento se cuentan en días laborables. country = ISO-2, region = código de la
-- subdivisión (p. ej. 'MD'), city = texto libre (las ciudades de server/holidays-local.js traen sus festivos locales).
-- Se rehace la tabla (en vez de ALTER … ADD COLUMN) para que la migración se pueda volver a aplicar sin error.
CREATE TABLE accounts_new (
  key                TEXT PRIMARY KEY,
  name               TEXT NOT NULL,
  hubspot_company_id TEXT,
  hubspot_url        TEXT,
  updated_at         TEXT NOT NULL,
  country            TEXT,
  region             TEXT,
  city               TEXT
);

INSERT INTO accounts_new (key, name, hubspot_company_id, hubspot_url, updated_at)
SELECT key, name, hubspot_company_id, hubspot_url, updated_at FROM accounts;

DROP TABLE accounts;
ALTER TABLE accounts_new RENAME TO accounts;
