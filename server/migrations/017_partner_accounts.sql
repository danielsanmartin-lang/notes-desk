-- Cuentas puestas a mano en un partner (un cliente que ha traído aunque no haya PoC). Las demás cuentas de un partner
-- salen solas: las de sus PoCs y RFPs y las de las tareas y notas que lo mencionan.
CREATE TABLE IF NOT EXISTS partner_accounts (
  partner_key  TEXT NOT NULL,
  account_key  TEXT NOT NULL,
  account_name TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  PRIMARY KEY (partner_key, account_key)
);
