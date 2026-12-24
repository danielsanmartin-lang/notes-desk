// Región e importe de una PoC. Lo usan el servidor (estadísticas) y la interfaz.

/** Iberia: España, Portugal y Andorra (la lleva el equipo de España). */
export const IBERIA = new Set(['ES', 'PT', 'AD']);
/** DACH: Alemania, Austria, Suiza y Liechtenstein. */
export const DACH = new Set(['DE', 'AT', 'CH', 'LI']);

/** Las regiones, en el orden en que se enseñan ('none' = sin país). */
export const REGION_KEYS = ['iberia', 'latam', 'dach', 'none'];

/** Lo que no es Iberia ni DACH cuenta como LATAM. @returns {'iberia' | 'latam' | 'dach' | 'none'} */
export const regionOf = (country) => (!country ? 'none' : IBERIA.has(country) ? 'iberia' : DACH.has(country) ? 'dach' : 'latam');

/** La región por la que se filtra, o null si no es ninguna (todas). */
export const cleanRegion = (r) => (r !== 'none' && REGION_KEYS.includes(r) ? r : null);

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

/**
 * En qué apartado de su tablero va. En curso: 'active' o 'paused' (una RFP en preparación es 'active').
 * Concluidas: 'pending' (PoC finalizada o RFP presentada, a falta de que decida el cliente), 'won', 'lost' o 'declined'.
 */
export function boardGroup(p) {
	const outcome = outcomeOf(p);
	if (outcome) return outcome;
	if (p.status === 'finished' || (p.kind === 'rfp' && p.submitted_at)) return 'pending';
	return p.status === 'paused' ? 'paused' : 'active';
}

export const OPEN_GROUPS = ['active', 'paused'];
export const CLOSED_GROUPS = ['pending', 'won', 'lost', 'declined'];

/** Razones por las que se pierde una PoC o una RFP (en el orden en que se ofrecen). */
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

/** Razones por las que se gana. */
export const WON_REASONS = [
	{ key: 'features', label: 'Funcionalidades' },
	{ key: 'price', label: 'Precio / condiciones' },
	{ key: 'results', label: 'Resultados de la prueba o la demo' },
	{ key: 'usability', label: 'Facilidad de uso' },
	{ key: 'support', label: 'Soporte y acompañamiento' },
	{ key: 'compliance', label: 'Cumplimiento / normativa' },
	{ key: 'partner', label: 'Recomendación del partner' },
	{ key: 'relationship', label: 'Relación / confianza' },
	{ key: 'other', label: 'Otro' },
];

/** Razones por las que se descarta una RFP (no nos presentamos). */
export const DECLINED_REASONS = [
	{ key: 'requirements', label: 'No cumplimos los requisitos' },
	{ key: 'fit', label: 'No encaja con el producto' },
	{ key: 'time', label: 'Sin tiempo para prepararla' },
	{ key: 'budget', label: 'Presupuesto insuficiente' },
	{ key: 'effort', label: 'No compensa el esfuerzo' },
	{ key: 'directed', label: 'Dirigida a otro proveedor' },
	{ key: 'terms', label: 'Condiciones del pliego' },
	{ key: 'other', label: 'Otro' },
];

/** Razones de cada desenlace. */
export const OUTCOME_REASONS = { won: WON_REASONS, lost: LOST_REASONS, declined: DECLINED_REASONS };

/** Cómo terminó: ganada, perdida o descartada (null si sigue en curso). */
export const outcomeOf = (p) => (p.status === 'won' ? 'won' : p.status === 'lost' ? (p.close_reason === 'declined' ? 'declined' : 'lost') : null);

/** Etiqueta de una razón según el desenlace (o la clave, si es de una lista antigua). */
export const reasonLabel = (outcome, key) => OUTCOME_REASONS[outcome]?.find((r) => r.key === key)?.label ?? key;

/** Razones de pérdida tras las que tiene sentido volver más adelante. */
export const RECONTACT_REASONS = ['timing', 'budget'];

/** Los competidores de una PoC o RFP: el campo admite varios, separados por comas. */
export const competitorsOf = (p) => [...new Set((p.competitor ?? '').split(/[,;]/).map((x) => x.trim()).filter(Boolean))];

/** Cierre previsto: el del deal enlazado si lo tiene; si no, el que se puso a mano. */
export const pocCloseDate = (p) => (p.hubspot_deal_id && p.hubspot_close_date ? p.hubspot_close_date.slice(0, 10) : (p.expected_close_date ?? null));
