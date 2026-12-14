// Lectura de enlaces de HubSpot (deals y empresas). Los IDs de tu cuenta (owner, pipeline, portal) viven en Ajustes,
// en la base local; los nombres de las etapas, también (puestos a mano) o se leen de HubSpot.

/** Valida las etapas puestas a mano: [{ id, name }], sin repetir ID. */
export function cleanHubspotStages(list) {
	if (!Array.isArray(list)) throw new Error('Formato de etapas no válido');
	const seen = new Set();
	const out = [];
	for (const st of list.slice(0, 100)) {
		const id = String(st?.id ?? '').trim();
		const name = String(st?.name ?? '').trim();
		if (!id && !name) continue;
		if (!/^[\w-]{1,40}$/.test(id)) throw new Error('El ID de una etapa son letras, números, guiones o guiones bajos');
		if (!name) throw new Error(`Falta el nombre de la etapa ${id}`);
		if (seen.has(id)) throw new Error(`La etapa ${id} está repetida`);
		seen.add(id);
		out.push({ id, name: name.slice(0, 60) });
	}
	return out;
}

/**
 * Acepta un ID de deal o un enlace de HubSpot (…/record/0-3/123, …/deal/123) y devuelve
 * { dealId, url, portalId }. Devuelve null si no reconoce nada.
 */
export function parseHubspotRef(input) {
	const s = String(input ?? '').trim();
	if (!s) return null;
	if (/^\d+$/.test(s)) return { dealId: s, url: null, portalId: null };
	const deal = s.match(/\/(?:record\/0-3|deal)\/(\d+)/);
	if (!deal) return null;
	const portal = s.match(/hubspot\.com\/[a-z-]+\/(\d+)\//);
	return { dealId: deal[1], url: s, portalId: portal ? portal[1] : null };
}

/** ID de empresa o enlace de HubSpot (…/record/0-2/123, …/company/123) → { companyId, url, portalId }. */
export function parseHubspotCompanyRef(input) {
	const s = String(input ?? '').trim();
	if (!s) return null;
	if (/^\d+$/.test(s)) return { companyId: s, url: null, portalId: null };
	const m = s.match(/\/(?:record\/0-2|company)\/(\d+)/);
	if (!m) return null;
	const portal = s.match(/hubspot\.com\/[a-z-]+\/(\d+)\//);
	return { companyId: m[1], url: s, portalId: portal ? portal[1] : null };
}

export const companyUrl = (portalId, companyId) =>
	portalId && companyId ? `https://app.hubspot.com/contacts/${portalId}/record/0-2/${companyId}` : null;

export const dealUrl = (portalId, dealId) =>
	portalId && dealId ? `https://app.hubspot.com/contacts/${portalId}/record/0-3/${dealId}` : null;
