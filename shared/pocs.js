// Región e importe de una PoC. Lo usan el servidor (estadísticas) y la interfaz.

/** Iberia: España, Portugal y Andorra (la lleva el equipo de España). El resto, LATAM. */
export const IBERIA = new Set(['ES', 'PT', 'AD']);

/** @returns {'iberia' | 'latam' | 'none'} */
export const regionOf = (country) => (!country ? 'none' : IBERIA.has(country) ? 'iberia' : 'latam');

/** El importe del deal de HubSpot si lo hay; si no, el que se puso a mano. */
export function pocAmount(p) {
	if (p.hubspot_deal_id && p.hubspot_amount != null)
		return { value: p.hubspot_amount, currency: p.hubspot_currency ?? 'EUR', source: 'hubspot' };
	if (p.amount != null) return { value: p.amount, currency: p.currency ?? 'EUR', source: 'manual' };
	return null;
}

/** Suma por moneda: [{ currency, value }], sin mezclar euros y dólares. */
export function sumByCurrency(pocs) {
	const sums = new Map();
	for (const p of pocs) {
		const a = pocAmount(p);
		if (a) sums.set(a.currency, (sums.get(a.currency) ?? 0) + a.value);
	}
	return [...sums].map(([currency, value]) => ({ currency, value }));
}

/**
 * Etapa de una RFP a partir de sus columnas (status no cambia su CHECK; ver la migración 011):
 * @returns {'preparing' | 'submitted' | 'won' | 'lost' | 'declined'}
 */
export function rfpStage(p) {
	if (p.status === 'won') return 'won';
	if (p.status === 'lost') return p.close_reason === 'declined' ? 'declined' : 'lost';
	return p.submitted_at ? 'submitted' : 'preparing';
}

export const RFP_STAGES = ['preparing', 'submitted', 'won', 'lost', 'declined'];

/** ¿Sigue viva? (en curso: activa, en pausa o finalizada a la espera de decisión; concluida: ganada, perdida o descartada). */
export const isOpenPoc = (p) => p.status === 'active' || p.status === 'paused' || p.status === 'finished';

/** Motivos por los que se pierde una PoC o una RFP (en el orden en que se ofrecen). */
export const LOST_REASONS = [
	{ key: 'budget', label: 'Presupuesto / precio' },
	{ key: 'competitor', label: 'Eligieron a la competencia' },
	{ key: 'features', label: 'Faltan funcionalidades' },
	{ key: 'technical', label: 'No cumplió los criterios técnicos' },
	{ key: 'timing', label: 'Aplazado / no es el momento' },
	{ key: 'no_decision', label: 'Sin decisión del cliente' },
	{ key: 'internal', label: 'Cambios internos del cliente' },
	{ key: 'relationship', label: 'Relación / confianza' },
	{ key: 'other', label: 'Otro' },
];

export const LOST_REASON_KEYS = LOST_REASONS.map((r) => r.key);

/** Etiqueta del motivo de pérdida (o null si no tiene). */
export const lostReasonLabel = (key) => LOST_REASONS.find((r) => r.key === key)?.label ?? null;
