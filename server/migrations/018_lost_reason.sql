-- Motivo de pérdida de una PoC o RFP perdida (presupuesto, competencia…; la lista vive en shared/pocs.js, sin CHECK
-- para poder ampliarla sin rehacer la tabla) y un detalle libre. Las perdidas de antes quedan sin motivo.
ALTER TABLE pocs ADD COLUMN lost_reason TEXT;
ALTER TABLE pocs ADD COLUMN lost_reason_note TEXT;
