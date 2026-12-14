// Lectura de deals de HubSpot (solo lectura: nunca escribe). El token se busca igual que en
// ~/.hermes/scripts/hubspot_fechas.py: variable de entorno HUBSPOT_TOKEN o la línea HUBSPOT_TOKEN=… de
// ~/.hermes/.env. Nunca se registra ni se devuelve al cliente.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dealUrl } from '../shared/hubspot.js';
import { HttpError } from './repo.js';

const ENV_PATH = path.join(os.homedir(), '.hermes', '.env');
const API = 'https://api.hubapi.com';
const PROPS = ['dealname', 'dealstage', 'amount', 'deal_currency_code', 'closedate', 'pipeline'];

export function readToken() {
	const env = (process.env.HUBSPOT_TOKEN ?? '').trim();
	if (env) return env;
	try {
		for (const line of fs.readFileSync(ENV_PATH, 'utf8').split('\n')) {
			const m = line.match(/^\s*(?:export\s+)?HUBSPOT_TOKEN\s*=\s*(.*?)\s*$/);
			if (m) return m[1].replace(/^['"]|['"]$/g, '').trim() || null;
		}
	} catch {
		// Sin ~/.hermes/.env: no hay token.
	}
	return null;
}

export const hasToken = () => !!readToken();

async function call(pathname, { method = 'GET', body } = {}) {
	const token = readToken();
	if (!token) throw new HttpError(409, 'Falta HUBSPOT_TOKEN en ~/.hermes/.env');
	let res;
	try {
		res = await fetch(API + pathname, {
			method,
			headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
			body: body ? JSON.stringify(body) : undefined,
			signal: AbortSignal.timeout(15000),
		});
	} catch {
		throw new HttpError(502, 'No se pudo conectar con HubSpot');
	}
	if (res.status === 401) throw new HttpError(502, 'HubSpot rechaza el token (401)');
	if (res.status === 404) throw new HttpError(404, 'Ese deal no existe en HubSpot');
	if (!res.ok) throw new HttpError(502, `HubSpot respondió ${res.status}`);
	return res.json();
}

let STAGES = null;
/**
 * ID de etapa → nombre: los puestos a mano en Ajustes y, para las que falten, los de todos los pipelines de deals
 * de tu cuenta (se piden a HubSpot una vez por sesión, y solo si hace falta).
 */
async function stageLabels(deals = [], manual = []) {
	const own = Object.fromEntries(manual.map((s) => [String(s.id), s.name]));
	const missing = deals.some((d) => d.properties?.dealstage != null && !(String(d.properties.dealstage) in own));
	return missing ? { ...(await fetchedStages()), ...own } : own;
}

async function fetchedStages() {
	if (STAGES) return STAGES;
	try {
		const data = await call('/crm/v3/pipelines/deals');
		STAGES = {};
		for (const p of data.results ?? []) for (const s of p.stages ?? []) STAGES[String(s.id)] = s.label;
	} catch {
		return {};
	}
	return STAGES;
}

export function mapDeal(d, portalId, stages = {}) {
	const p = d.properties ?? {};
	return {
		id: String(d.id),
		name: p.dealname ?? null,
		stage: p.dealstage == null ? null : (stages[String(p.dealstage)] ?? String(p.dealstage)),
		amount: p.amount != null && p.amount !== '' ? Number(p.amount) : null,
		currency: p.deal_currency_code || null,
		closeDate: p.closedate ? String(p.closedate).slice(0, 10) : null,
		url: dealUrl(portalId, d.id),
	};
}

export async function fetchDeal(dealId, portalId, { stages = [] } = {}) {
	const deal = await call(`/crm/v3/objects/deals/${encodeURIComponent(dealId)}?properties=${PROPS.join(',')}`);
	return mapDeal(deal, portalId, await stageLabels([deal], stages));
}

/**
 * Tus deals (owner y pipeline de Ajustes; sin pipeline, de todos), los más recientes primero.
 * Sin owner en Ajustes no busca: saldrían los de toda la cuenta.
 */
export async function searchDeals(query, portalId, { ownerId, pipelineId, stages = [] } = {}) {
	if (!ownerId) throw new HttpError(409, 'Pon tu owner ID de HubSpot en Ajustes → HubSpot');
	const filters = [{ propertyName: 'hubspot_owner_id', operator: 'EQ', value: ownerId }];
	if (pipelineId) filters.push({ propertyName: 'pipeline', operator: 'EQ', value: pipelineId });
	const body = {
		filterGroups: [{ filters }],
		properties: PROPS,
		sorts: [{ propertyName: 'hs_lastmodifieddate', direction: 'DESCENDING' }],
		limit: 20,
	};
	if (String(query ?? '').trim()) body.query = String(query).trim();
	const data = await call('/crm/v3/objects/deals/search', { method: 'POST', body });
	const deals = data.results ?? [];
	const labels = await stageLabels(deals, stages);
	return deals.map((d) => mapDeal(d, portalId, labels));
}

export async function fetchPortalId() {
	const d = await call('/account-info/v3/details');
	return d.portalId ? String(d.portalId) : null;
}
