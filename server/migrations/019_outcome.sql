-- Cómo termina una PoC o una RFP: varias razones (JSON, la principal primero; las listas viven en shared/pocs.js) al
-- perderla, ganarla o descartarla, un detalle libre y el competidor. El motivo de pérdida de la 018, que era uno solo,
-- pasa a ser la razón principal. Además, la fecha de cierre prevista puesta a mano.
ALTER TABLE pocs ADD COLUMN outcome_reasons TEXT;
ALTER TABLE pocs ADD COLUMN outcome_note TEXT;
ALTER TABLE pocs ADD COLUMN competitor TEXT;
ALTER TABLE pocs ADD COLUMN expected_close_date TEXT;

UPDATE pocs SET outcome_reasons = json_array(lost_reason) WHERE lost_reason IS NOT NULL;
UPDATE pocs SET outcome_note = lost_reason_note WHERE lost_reason_note IS NOT NULL;

DROP VIEW IF EXISTS v_week_log;
ALTER TABLE pocs DROP COLUMN lost_reason;
ALTER TABLE pocs DROP COLUMN lost_reason_note;

UPDATE activity SET meta = json_object('reasons', json_array(json_extract(meta, '$.reason')))
WHERE kind = 'lost' AND meta IS NOT NULL AND json_extract(meta, '$.reason') IS NOT NULL;

-- Igual que la de la 014, con los datos del hecho (meta): el resumen de la semana dice por qué se ganó o se perdió.
CREATE VIEW v_week_log AS
SELECT strftime('%G-W%V', a.occurred_at) AS week,
       a.id, a.kind, a.channel, a.body, a.meta, a.occurred_at,
       a.item_id, i.title, i.category, i.company, i.contact, i.parent_id,
       coalesce(a.poc_id, i.poc_id) AS poc_id, p.name AS poc_name, p.kind AS poc_kind
FROM activity a
LEFT JOIN items i ON i.id = a.item_id
LEFT JOIN pocs  p ON p.id = coalesce(a.poc_id, i.poc_id)
WHERE a.kind <> 'created';
