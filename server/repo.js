// Lógica de negocio sobre la base de datos: listas, flujo de follow-ups (toques y respuestas),
// PoCs, semanas, búsqueda y ajustes. Todo síncrono (better-sqlite3); el reloj se inyecta para los tests.

import {
	addDays,
	businessDaysBetween,
	daysBetween,
	isoWeek,
	isValidDate,
	isValidDateTime,
	isValidWeek,
	isWeekend,
	parseDate,
	toDateStr,
	toDateTimeStr,
	weekRange,
} from '../shared/dates.js';
import { cleanHubspotStages, companyUrl, parseHubspotCompanyRef, parseHubspotRef } from '../shared/hubspot.js';
import { isCountry } from '../shared/countries.js';
import { competitorsOf, isOpenPoc, OUTCOME_REASONS, outcomeOf, regionOf, rfpStage, RFP_STAGES, sumByCurrency } from '../shared/pocs.js';
import { searchTerms, snippetAround } from '../shared/search.js';
import { APPEARANCES, THEME_IDS } from '../shared/themes.js';
import { createAgenda } from './agenda.js';
import { calendarFor, cleanCustomHolidays, commonHolidayName, isValidRegion, locationLabel, normalizeLocation } from './holidays.js';
import { createBlockers } from './poc-blockers.js';
import { createPartners } from './partners.js';
import { createPocPlans } from './poc-plan.js';
import { createStats } from './stats.js';

export class HttpError extends Error {
	constructor(status, message) {
		super(message);
		this.status = status;
	}
}

const bad = (message) => new HttpError(400, message);
const notFound = (what) => new HttpError(404, `${what} no existe`);

export const CATEGORIES = ['followup', 'task', 'poc'];
export const CHANNELS = ['email', 'whatsapp', 'call', 'linkedin', 'meeting'];
export const POC_STATUSES = ['active', 'paused', 'finished', 'won', 'lost'];
export const POC_KINDS = ['poc', 'rfp'];
export const POC_COLORS = ['#142CD1', '#1D9E75', '#D85A30', '#7F77DD', '#D4537E', '#BA7517', '#0E9AA7', '#639922'];

export const DEFAULT_SETTINGS = {
	fup_days: 3,
	// Días sin nada nuevo a partir de los cuales una PoC / RFP en curso sale como «sin movimiento». 0 = no avisar.
	poc_stale_days: 7,
	rfp_stale_days: 7,
	// Lo mismo para las cuentas con deal abierto.
	deal_stale_days: 7,
	digest_time: '09:00',
	shortcut: 'Alt+Space',
	open_at_login: false,
	// Buscar e instalar sola, al abrir la app, la última versión publicada en GitHub.
	auto_update: true,
	// «Tareas de PoC»: sugerencias que salen en cada PoC y se añaden con un clic.
	poc_template: ['Mandar instrucciones de whitelisting y guía', 'Revisar si han creado usuarios y campañas', 'Mandar follow-up PoC'].join('\n'),
	// «Tareas de RFP»: lo mismo para las RFPs.
	rfp_template: [
		'Leer los pliegos y resumir requisitos',
		'Decidir si nos presentamos',
		'Enviar preguntas de aclaración',
		'Preparar la propuesta técnica',
		'Preparar la propuesta económica',
		'Revisión final y entrega',
	].join('\n'),
	digest_last: '',
	// Último resumen diario: { at: 'YYYY-MM-DDTHH:MM:SS', count, manual, skipped }. Lo escribe electron/notifications.js;
	// skipped = por qué no se mandó («sábado», «Inmaculada Concepción»…).
	digest_info: null,
	// Festivos locales a mano: [{ city, date, name, yearly, cancel }]. cancel = ese día no es festivo en esa ciudad.
	custom_holidays: [],
	// Dónde estás tú ({ country, region, city } o null): tus festivos tampoco cuentan como días sin movimiento, los
	// follow-ups los saltan y ese día no llega el resumen.
	my_location: null,
	// El resumen diario solo en tus días laborables (no los fines de semana ni tus festivos).
	digest_workdays_only: true,
	hubspot_portal_id: '',
	// Tus IDs de HubSpot: owner (para buscar tus deals) y pipeline (opcional). Solo en la base local.
	hubspot_owner_id: '',
	hubspot_pipeline_id: '',
	// Nombres de las etapas a mano: [{ id, name }]. Mandan sobre los que se leen de HubSpot.
	hubspot_stages: [],
	appearance: 'system', // system | light | dark
	theme: 'electric',
};

// Campos que guarda un toque o una respuesta para poder deshacerlos.
const PREV_FIELDS = ['state', 'due_date', 'waiting_since', 'touch_count', 'last_touch_at', 'channel', 'completed_at'];

const ITEM_SELECT = `
	SELECT i.*, p.name AS poc_name, p.color AS poc_color, p.status AS poc_status, p.kind AS poc_kind,
	       par.title AS parent_title, par.company AS parent_company,
	       (SELECT acc.hubspot_url FROM accounts acc
	         WHERE acc.key = trim(fold(coalesce(nullif(i.company, ''), p.company)))) AS account_hubspot_url,
	       EXISTS (SELECT 1 FROM account_deals d
	         WHERE d.key = trim(fold(coalesce(nullif(i.company, ''), p.company)))) AS account_deal_open,
	       (SELECT COUNT(*) FROM items s WHERE s.parent_id = i.id AND s.deleted_at IS NULL) AS sub_total,
	       (SELECT COUNT(*) FROM items s WHERE s.parent_id = i.id AND s.deleted_at IS NULL AND s.state = 'done') AS sub_done
	FROM items i
	LEFT JOIN pocs  p   ON p.id = i.poc_id
	LEFT JOIN items par ON par.id = i.parent_id`;

// Visible: no está en la papelera, y si es subtarea, su tarea madre tampoco (ni está completada).
const VISIBLE = `i.deleted_at IS NULL AND (par.id IS NULL OR (par.deleted_at IS NULL AND par.state <> 'done'))`;
// Las tareas de una PoC pausada, ganada o perdida desaparecen de Hoy y de Próximos. Las de una finalizada siguen:
// la prueba ha terminado, pero queda perseguir la decisión del cliente.
const ACTIVE_POC = `(p.id IS NULL OR p.status IN ('active', 'finished'))`;
const OPEN = `i.state <> 'done'`;
// Una tarea con subtareas abiertas cede su contador (fecha, espera, toques) a cada subtarea: en Hoy y
// Próximos salen las subtareas, no la tarea madre.
const HAS_OPEN_SUBS = `EXISTS (SELECT 1 FROM items s WHERE s.parent_id = i.id AND s.deleted_at IS NULL AND s.state <> 'done')`;
// Lo que tiene fecha no sale en Inicio hasta ese día, aunque esté destacado.
const TODAY_COND = `${VISIBLE} AND ${ACTIVE_POC} AND ${OPEN}
	AND ((i.due_date IS NOT NULL AND i.due_date <= @today AND NOT ${HAS_OPEN_SUBS})
	     OR (i.flagged = 1 AND i.parent_id IS NULL AND (i.due_date IS NULL OR i.due_date <= @today)))`;
const UPCOMING_COND = `${VISIBLE} AND ${ACTIVE_POC} AND ${OPEN} AND i.due_date > @today AND i.due_date <= @horizon AND NOT ${HAS_OPEN_SUBS}`;
const FOLLOWUPS_COND = `${VISIBLE} AND ${OPEN} AND i.parent_id IS NULL
	AND (i.category = 'followup' OR (@includePoc = 1 AND i.category = 'poc' AND i.state = 'waiting' AND ${ACTIVE_POC}))`;
const TASKS_COND = `${VISIBLE} AND ${OPEN} AND i.parent_id IS NULL AND i.category = 'task'`;
// En Hoy también sale lo que no tiene fecha y te toca a ti (lo que espera respuesta sin fecha, no).
// Una tarea sin fecha con subtareas abiertas solo cuenta como «sin fecha» si alguna de ellas tampoco la tiene y
// te toca: si todas tienen fecha, la tarea sale cuando llega la de cada subtarea (como fila propia).
const UNDATED_COND = `${VISIBLE} AND ${ACTIVE_POC} AND i.state = 'todo' AND i.parent_id IS NULL AND i.due_date IS NULL AND i.flagged = 0
	AND (NOT ${HAS_OPEN_SUBS} OR EXISTS (SELECT 1 FROM items s WHERE s.parent_id = i.id AND s.deleted_at IS NULL
	     AND s.state = 'todo' AND s.due_date IS NULL))`;
// La cuenta de una tarea es su empresa o, si no tiene, la empresa de su PoC.
const ACCOUNT_EXPR = `coalesce(nullif(i.company, ''), p.company)`;

const emptyToNull = (v) => {
	if (v == null) return null;
	const s = String(v).trim();
	return s === '' ? null : s;
};

/** 12500, "12.500", "12.500,50" o "9000.5" → número; vacío → null. */
function parseAmount(v) {
	if (v == null || v === '') return null;
	if (typeof v === 'number') return v;
	let s = String(v).replace(/[\s€$]|US/g, '');
	if (!s) return null;
	if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
	else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
	return Number(s);
}

const pick = (obj, keys) => Object.fromEntries(keys.map((k) => [k, obj[k]]));

const itemOut = (row) => row && { ...row, flagged: !!row.flagged, account_deal_open: !!row.account_deal_open };
/** Días de antelación con los que una fecha límite de RFP sale en Inicio. */
export const RFP_DAYS = 7;

const activityOut = (row) => row && { ...row, meta: row.meta ? JSON.parse(row.meta) : null };

const fold = (s) =>
	String(s ?? '')
		.normalize('NFD')
		.replace(/\p{Diacritic}/gu, '')
		.toLowerCase();

export function createRepo(db, { now = () => new Date() } = {}) {
	const ts = () => toDateTimeStr(now());
	const today = () => toDateStr(now());
	const weekStart = () => weekRange(isoWeek(today())).start;

	db.function('fold', { deterministic: true }, (v) => (v == null ? null : fold(v)));
	db.function('region', { deterministic: true }, (country) => regionOf(country));

	const get = (sql, params = {}) => db.prepare(sql).get(params);
	const all = (sql, params = {}) => db.prepare(sql).all(params);
	const run = (sql, params = {}) => db.prepare(sql).run(params);

	const rawItem = (id) => get('SELECT * FROM items WHERE id = @id', { id });
	const rawPoc = (id) => get('SELECT * FROM pocs WHERE id = @id', { id });
	const itemRow = (id) => itemOut(get(`${ITEM_SELECT} WHERE i.id = @id`, { id }));

	function requireItem(id) {
		const it = rawItem(id);
		if (!it) throw notFound('La tarea');
		return it;
	}

	function requirePoc(id) {
		const p = rawPoc(id);
		if (!p) throw notFound('La PoC o RFP');
		return p;
	}

	function logActivity({ item_id = null, poc_id = null, company = null, kind, channel = null, body = null, meta = null, at }) {
		return Number(
			run(
				`INSERT INTO activity (item_id, poc_id, company, kind, channel, body, meta, occurred_at)
				 VALUES (@item_id, @poc_id, @company, @kind, @channel, @body, @meta, @at)`,
				{ item_id, poc_id, company, kind, channel, body: emptyToNull(body), meta: meta ? JSON.stringify(meta) : null, at: at ?? ts() },
			).lastInsertRowid,
		);
	}

	function updateRow(table, id, fields) {
		const keys = Object.keys(fields);
		if (!keys.length) return;
		run(`UPDATE ${table} SET ${keys.map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`, { ...fields, id });
	}

	const blockers = createBlockers({ db, requirePoc, logActivity, updateRow, ts, bad, notFound });
	const plans = createPocPlans({ db, requirePoc, logActivity, updateRow, ts, today, fold, bad, notFound });
	const agendaMod = createAgenda({ db, today, bad, ITEM_SELECT, VISIBLE, ACTIVE_POC, OPEN, HAS_OPEN_SUBS, itemOut, withSubs });
	const statsMod = createStats({
		db,
		today,
		fold,
		accountNames,
		avgResponseDays,
		listPocs,
		VISIBLE,
		ACTIVE_POC,
		OPEN,
		HAS_OPEN_SUBS,
	});

	const partnersMod = createPartners({
		db,
		ts,
		fold,
		bad,
		notFound,
		HttpError,
		emptyToNull,
		listPocs,
		listAccounts,
		accountNames,
		createAccount,
		ITEM_SELECT,
		VISIBLE,
		OPEN,
		itemOut,
		withSubs,
		getSettings,
		setSettings,
		parseHubspotCompanyRef,
		companyUrl,
	});

	// ── Ajustes ────────────────────────────────────────────────────────────────

	function getSettings() {
		const out = { ...DEFAULT_SETTINGS };
		for (const { key, value } of all('SELECT key, value FROM settings')) {
			if (key in DEFAULT_SETTINGS) {
				try {
					out[key] = JSON.parse(value);
				} catch {
					out[key] = value;
				}
			}
		}
		return out;
	}

	function setSettings(patch) {
		const clean = {};
		for (const [k, v] of Object.entries(patch ?? {})) {
			if (!(k in DEFAULT_SETTINGS)) continue;
			if (k === 'fup_days') {
				const n = Number(v);
				if (!Number.isInteger(n) || n < 1 || n > 60) throw bad('El intervalo de follow-up va de 1 a 60 días');
				clean[k] = n;
			} else if (k === 'poc_stale_days' || k === 'rfp_stale_days' || k === 'deal_stale_days') {
				const n = Number(v);
				if (!Number.isInteger(n) || n < 0 || n > 90) throw bad('El aviso de inactividad va de 1 a 90 días (0 = no avisar)');
				clean[k] = n;
			} else if (k === 'digest_time') {
				if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v))) throw bad('Hora no válida');
				clean[k] = String(v);
			} else if (k === 'open_at_login' || k === 'auto_update' || k === 'digest_workdays_only') {
				clean[k] = !!v;
			} else if (k === 'appearance') {
				if (!APPEARANCES.includes(v)) throw bad('Aspecto no válido');
				clean[k] = v;
			} else if (k === 'theme') {
				if (!THEME_IDS.includes(v)) throw bad('Tema no válido');
				clean[k] = v;
			} else if (k === 'custom_holidays') {
				try {
					clean[k] = cleanCustomHolidays(v);
				} catch (e) {
					throw bad(e.message);
				}
			} else if (k === 'digest_info') {
				clean[k] =
					v && typeof v === 'object'
						? { at: String(v.at ?? ''), count: Number(v.count) || 0, manual: !!v.manual, skipped: v.skipped ? String(v.skipped) : null }
						: null;
			} else if (k === 'my_location') {
				clean[k] = cleanLocation(v);
			} else if (k === 'hubspot_stages') {
				try {
					clean[k] = cleanHubspotStages(v);
				} catch (e) {
					throw bad(e.message);
				}
			} else if (k === 'hubspot_owner_id' || k === 'hubspot_pipeline_id' || k === 'hubspot_portal_id') {
				const id = String(v ?? '').trim();
				if (id && !/^\d{1,20}$/.test(id)) throw bad('Los IDs de HubSpot son solo números');
				clean[k] = id;
			} else {
				clean[k] = String(v ?? '');
			}
		}
		const stmt = db.prepare(
			'INSERT INTO settings (key, value) VALUES (@k, @v) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
		);
		db.transaction(() => {
			for (const [k, v] of Object.entries(clean)) stmt.run({ k, v: JSON.stringify(v) });
		})();
		return getSettings();
	}

	// ── Items ──────────────────────────────────────────────────────────────────

	function normalizeItem(data) {
		const out = {};
		if ('title' in data) {
			const t = String(data.title ?? '').trim();
			if (!t) throw bad('El título no puede estar vacío');
			out.title = t.slice(0, 500);
		}
		for (const k of ['notes', 'company', 'contact', 'message_template']) if (k in data) out[k] = emptyToNull(data[k]);
		if ('channel' in data) {
			const c = emptyToNull(data.channel);
			if (c && !CHANNELS.includes(c)) throw bad('Canal no válido');
			out.channel = c;
		}
		if ('category' in data) {
			if (!CATEGORIES.includes(data.category)) throw bad('Categoría no válida');
			out.category = data.category;
		}
		if ('poc_id' in data) out.poc_id = data.poc_id == null || data.poc_id === '' ? null : Number(data.poc_id);
		if ('parent_id' in data) out.parent_id = data.parent_id ? Number(data.parent_id) : null;
		if ('due_date' in data) {
			const v = emptyToNull(data.due_date);
			if (v && !isValidDate(v)) throw bad('Fecha no válida');
			out.due_date = v;
		}
		if ('remind_at' in data) {
			let v = emptyToNull(data.remind_at);
			if (v && !isValidDateTime(v)) throw bad('Recordatorio no válido');
			if (v && v.length === 16) v += ':00';
			out.remind_at = v;
		}
		if ('flagged' in data) out.flagged = data.flagged ? 1 : 0;
		if ('audience' in data) {
			const v = emptyToNull(data.audience);
			if (v && !['client', 'partner'].includes(v)) throw bad('Elige cliente o partner');
			out.audience = v === 'partner' ? 'partner' : null;
		}
		if ('state' in data) {
			if (!['todo', 'waiting'].includes(data.state)) throw bad('Estado no válido');
			out.state = data.state;
		}
		return out;
	}

	function nextSort(category, pocId, parentId) {
		return get(
			`SELECT coalesce(max(sort_order), 0) + 1 AS s FROM items
			 WHERE category = @category AND coalesce(poc_id, 0) = @poc AND coalesce(parent_id, 0) = @parent`,
			{ category, poc: pocId ?? 0, parent: parentId ?? 0 },
		).s;
	}

	/**
	 * ¿Va al partner? Solo si la PoC de la tarea (o una viva de su cuenta) tiene partner, y el título o el
	 * contacto lo nombran: «partner», el nombre del partner o el de su contacto en el partner.
	 */
	function guessAudience({ title, contact, company, poc_id }) {
		const pocs = poc_id
			? all('SELECT id, partner FROM pocs WHERE id = @id AND partner IS NOT NULL', { id: poc_id })
			: company
				? all(
						`SELECT id, partner FROM pocs WHERE partner IS NOT NULL AND status IN ('active', 'paused', 'finished') AND trim(fold(company)) = @key`,
						{ key: fold(company).trim() },
					)
				: [];
		if (!pocs.length) return null;
		const text = fold(`${title} ${contact ?? ''}`);
		const names = ['partner', ...pocs.map((p) => p.partner)];
		for (const p of pocs) names.push(...pocContacts(p.id).filter((c) => c.kind === 'partner').map((c) => c.name));
		return names.some((n) => fold(n).trim() && text.includes(fold(n).trim())) ? 'partner' : null;
	}

	function createItem(data) {
		const d = normalizeItem(data ?? {});
		if (!d.title) throw bad('Falta el título');
		if (d.parent_id) {
			const parent = requireItem(d.parent_id);
			if (parent.parent_id) throw bad('Las subtareas solo tienen un nivel');
			d.category = parent.category;
			d.poc_id = parent.poc_id;
		}
		if (!d.category) d.category = d.poc_id ? 'poc' : 'task';
		if (d.category === 'poc') {
			if (!d.poc_id) throw bad('Elige la PoC o la RFP');
			requirePoc(d.poc_id);
		} else {
			d.poc_id = null;
		}
		if (!('audience' in d)) d.audience = guessAudience(d);
		const t = ts();
		const state = d.state ?? 'todo';
		const row = {
			notes: null,
			company: null,
			contact: null,
			channel: null,
			due_date: null,
			remind_at: null,
			message_template: null,
			flagged: 0,
			parent_id: null,
			...d,
			state,
			waiting_since: state === 'waiting' ? t : null,
			sort_order: nextSort(d.category, d.poc_id, d.parent_id),
			created_at: t,
			updated_at: t,
		};
		const cols = Object.keys(row);
		return db.transaction(() => {
			const id = Number(
				run(`INSERT INTO items (${cols.join(', ')}) VALUES (${cols.map((c) => '@' + c).join(', ')})`, row)
					.lastInsertRowid,
			);
			if (!row.parent_id) logActivity({ item_id: id, kind: 'created', at: t });
			return itemRow(id);
		})();
	}

	function getItem(id) {
		const item = itemRow(id);
		if (!item) throw notFound('La tarea');
		const subtasks = all(`${ITEM_SELECT} WHERE i.parent_id = @id AND i.deleted_at IS NULL ORDER BY i.sort_order, i.id`, {
			id,
		}).map(itemOut);
		const activity = all(
			`SELECT a.*, i.title AS item_title, i.parent_id AS item_parent_id
			 FROM activity a JOIN items i ON i.id = a.item_id
			 WHERE a.item_id = @id OR (i.parent_id = @id AND a.kind = 'done')
			 ORDER BY a.occurred_at DESC, a.id DESC`,
			{ id },
		).map(activityOut);
		return { item, subtasks, activity };
	}

	function updateItem(id, data) {
		const it = requireItem(id);
		const d = normalizeItem(data ?? {});
		delete d.parent_id;
		const t = ts();

		let moved = false;
		if ('category' in d || 'poc_id' in d) {
			let category = d.category ?? it.category;
			let pocId = 'poc_id' in d ? d.poc_id : it.poc_id;
			if (d.poc_id && !d.category) category = 'poc';
			if (category === 'poc') {
				if (!pocId) throw bad('Elige la PoC o la RFP');
				requirePoc(pocId);
			} else {
				pocId = null;
			}
			if (category !== it.category || pocId !== it.poc_id) {
				if (it.parent_id) throw bad('Mueve la tarea madre, no la subtarea');
				d.category = category;
				d.poc_id = pocId;
				d.sort_order = nextSort(category, pocId, null);
				moved = true;
			} else {
				delete d.category;
				delete d.poc_id;
			}
		}
		if ('state' in d) {
			if (d.state === 'waiting' && it.state !== 'waiting') d.waiting_since = t;
			if (d.state === 'todo') d.waiting_since = null;
			if (it.state === 'done') d.completed_at = null;
		}
		if ('remind_at' in d && d.remind_at !== it.remind_at) d.notified_at = null;

		db.transaction(() => {
			updateRow('items', id, { ...d, updated_at: t });
			if (moved) run('UPDATE items SET category = @c, poc_id = @p WHERE parent_id = @id', { c: d.category, p: d.poc_id, id });
			if ('due_date' in d && it.due_date && d.due_date && d.due_date > it.due_date && !it.parent_id && it.state !== 'done') {
				logActivity({ item_id: id, kind: 'rescheduled', meta: { from: it.due_date, to: d.due_date }, at: t });
			}
		})();
		return itemRow(id);
	}

	function completeItem(id) {
		const it = requireItem(id);
		if (it.state !== 'done') {
			const t = ts();
			db.transaction(() => {
				updateRow('items', id, { state: 'done', completed_at: t, updated_at: t });
				logActivity({ item_id: id, kind: 'done', at: t });
			})();
		}
		return itemRow(id);
	}

	function reopenItem(id) {
		const it = requireItem(id);
		if (it.state === 'done') {
			db.transaction(() => {
				updateRow('items', id, {
					state: it.waiting_since ? 'waiting' : 'todo',
					completed_at: null,
					updated_at: ts(),
				});
				run(
					`DELETE FROM activity WHERE id = (
					   SELECT id FROM activity WHERE item_id = @id AND kind = 'done' ORDER BY id DESC LIMIT 1)`,
					{ id },
				);
			})();
		}
		return itemRow(id);
	}

	/** Registrar un toque: queda en espera y se programa el siguiente follow-up. */
	function touchItem(id, { channel, body, next_date } = {}) {
		const it = requireItem(id);
		const ch = emptyToNull(channel);
		if (ch && !CHANNELS.includes(ch)) throw bad('Canal no válido');
		// Sin fecha elegida, a los días de Ajustes, saltando fines de semana y festivos (de la cuenta y tuyos).
		let next = next_date === undefined ? skipDaysOff(addDays(today(), getSettings().fup_days), itemCalendar(id).cal) : emptyToNull(next_date);
		if (next && !isValidDate(next)) throw bad('Fecha no válida');
		const t = ts();
		const keepSince = it.state === 'waiting' && it.waiting_since;
		return db.transaction(() => {
			updateRow('items', id, {
				state: 'waiting',
				waiting_since: keepSince ? it.waiting_since : t,
				touch_count: it.touch_count + 1,
				last_touch_at: t,
				due_date: next,
				channel: ch ?? it.channel,
				completed_at: null,
				updated_at: t,
			});
			const activityId = logActivity({
				item_id: id,
				kind: 'touch',
				channel: ch ?? it.channel,
				body,
				meta: { prev: pick(it, PREV_FIELDS), next_date: next },
				at: t,
			});
			return { item: itemRow(id), activity_id: activityId };
		})();
	}

	/** Han respondido: la pelota vuelve a mi tejado (o se da por cerrado). */
	function replyItem(id, { body, complete = false } = {}) {
		const it = requireItem(id);
		const t = ts();
		return db.transaction(() => {
			updateRow('items', id, {
				state: complete ? 'done' : 'todo',
				waiting_since: null,
				due_date: complete ? it.due_date : today(),
				completed_at: complete ? t : null,
				updated_at: t,
			});
			const doneId = complete ? logActivity({ item_id: id, kind: 'done', at: t }) : null;
			const activityId = logActivity({
				item_id: id,
				kind: 'reply',
				body,
				meta: { prev: pick(it, PREV_FIELDS), done_id: doneId },
				at: t,
			});
			return { item: itemRow(id), activity_id: activityId };
		})();
	}

	/** Nota en el historial de una tarea, de una PoC o, sin ninguna de las dos, de una empresa (su cuenta). */
	function addNote({ item_id = null, poc_id = null, company = null, body }) {
		if (!emptyToNull(body)) throw bad('La nota está vacía');
		company = item_id ? null : (emptyToNull(company)?.slice(0, 200) ?? null);
		if (item_id) requireItem(item_id);
		else if (poc_id) requirePoc(poc_id);
		// Sin empresa vale si nombra a un partner: sale en su ficha (como todo lo que lo menciona).
		else if (!company && !partnersMod.mentionedIn(body)) throw bad('Falta la empresa, la tarea, la PoC o el partner de la nota');
		const id = logActivity({ item_id, poc_id, company, kind: 'note', body });
		return activityOut(get('SELECT * FROM activity WHERE id = @id', { id }));
	}

	/** Borra una entrada de la bitácora. Si es el último toque o respuesta, deshace su efecto. */
	function deleteActivity(activityId) {
		const a = get('SELECT * FROM activity WHERE id = @id', { id: activityId });
		if (!a) throw notFound('La entrada');
		db.transaction(() => {
			if ((a.kind === 'touch' || a.kind === 'reply') && a.meta && a.item_id) {
				const latest = get(
					`SELECT id FROM activity WHERE item_id = @item AND kind IN ('touch', 'reply') ORDER BY id DESC LIMIT 1`,
					{ item: a.item_id },
				);
				const meta = JSON.parse(a.meta);
				if (latest?.id === a.id && meta.prev) {
					updateRow('items', a.item_id, { ...pick(meta.prev, PREV_FIELDS), updated_at: ts() });
					if (meta.done_id) run('DELETE FROM activity WHERE id = @id', { id: meta.done_id });
				}
			}
			run('DELETE FROM activity WHERE id = @id', { id: activityId });
		})();
		return a.item_id ? itemRow(a.item_id) : null;
	}

	function deleteItem(id) {
		requireItem(id);
		updateRow('items', id, { deleted_at: ts() });
		return itemRow(id);
	}

	function restoreItem(id) {
		requireItem(id);
		updateRow('items', id, { deleted_at: null });
		return itemRow(id);
	}

	function purgeItem(id) {
		const it = requireItem(id);
		if (!it.deleted_at) throw bad('Solo se borra del todo lo que está en la papelera');
		run('DELETE FROM items WHERE id = @id', { id });
	}

	function emptyTrash() {
		return run('DELETE FROM items WHERE deleted_at IS NOT NULL').changes;
	}

	function reorderItems(ids) {
		if (!Array.isArray(ids)) throw bad('Falta el orden');
		const stmt = db.prepare('UPDATE items SET sort_order = @s WHERE id = @id');
		db.transaction(() => ids.forEach((id, i) => stmt.run({ s: i + 1, id: Number(id) })))();
	}

	/** Añade a cada tarea sus subtareas (`subs`), para enseñarlas debajo con su propio contador. */
	function withSubs(rows) {
		const ids = rows.filter((r) => r.sub_total > 0).map((r) => r.id);
		if (!ids.length) return rows;
		const subs = all(
			`${ITEM_SELECT} WHERE i.parent_id IN (${ids.join(',')}) AND i.deleted_at IS NULL ORDER BY (i.state = 'done'), i.sort_order, i.id`,
		).map(itemOut);
		return rows.map((r) => (r.sub_total > 0 ? { ...r, subs: subs.filter((s) => s.parent_id === r.id) } : r));
	}

	function listItems(view, { pocId, includePoc = false } = {}) {
		const p = { today: today(), horizon: addDays(today(), 7), week: weekStart(), includePoc: includePoc ? 1 : 0 };
		const q = (where, order) => withSubs(all(`${ITEM_SELECT} WHERE ${where} ORDER BY ${order}`, p).map(itemOut));
		// Lo completado esta semana se queda visible (tachado) al final de la lista.
		const doneThisWeek = (category) =>
			q(
				`i.deleted_at IS NULL AND i.state = 'done' AND i.parent_id IS NULL AND i.completed_at >= @week AND i.category = '${category}'`,
				'i.completed_at DESC',
			);
		switch (view) {
			case 'today':
				return {
					items: q(TODAY_COND, '(i.due_date IS NULL), i.due_date, i.sort_order, i.id'),
					undated: q(
						UNDATED_COND,
						`CASE i.category WHEN 'followup' THEN 0 WHEN 'poc' THEN 1 ELSE 2 END, p.name, i.sort_order, i.id`,
					),
					done: all(
						`${ITEM_SELECT} WHERE i.deleted_at IS NULL AND i.state = 'done' AND i.completed_at >= @today ORDER BY i.completed_at DESC`,
						p,
					).map(itemOut),
				};
			case 'upcoming':
				return { items: q(UPCOMING_COND, 'i.due_date, i.sort_order, i.id'), done: [] };
			case 'followups':
				return {
					items: q(FOLLOWUPS_COND, '(i.due_date IS NULL), i.due_date, i.sort_order, i.id'),
					done: doneThisWeek('followup'),
				};
			case 'tasks':
				return { items: q(TASKS_COND, 'i.sort_order, i.id'), done: doneThisWeek('task') };
			case 'poc': {
				requirePoc(pocId);
				p.poc = pocId;
				return {
					items: q(`i.deleted_at IS NULL AND i.parent_id IS NULL AND i.poc_id = @poc AND ${OPEN}`, 'i.sort_order, i.id'),
					done: q(`i.deleted_at IS NULL AND i.parent_id IS NULL AND i.poc_id = @poc AND i.state = 'done'`, 'i.completed_at'),
				};
			}
			case 'trash':
				return {
					items: q(
						`i.deleted_at IS NOT NULL AND (par.id IS NULL OR par.deleted_at IS NULL)`,
						'i.deleted_at DESC',
					),
					done: [],
				};
			default:
				throw bad('Vista no válida');
		}
	}

	function counts() {
		const p = { today: today(), horizon: addDays(today(), 7), includePoc: 0 };
		const n = (where) => get(`SELECT COUNT(*) AS n FROM items i LEFT JOIN pocs p ON p.id = i.poc_id LEFT JOIN items par ON par.id = i.parent_id WHERE ${where}`, p).n;
		return {
			today: n(TODAY_COND),
			undated: n(UNDATED_COND),
			overdue: n(`${VISIBLE} AND ${ACTIVE_POC} AND ${OPEN} AND i.due_date < @today`),
			upcoming: n(UPCOMING_COND),
			followups: n(FOLLOWUPS_COND),
			followups_due: n(`${FOLLOWUPS_COND} AND i.due_date <= @today`),
			tasks: n(TASKS_COND),
			trash: n(`i.deleted_at IS NOT NULL AND (par.id IS NULL OR par.deleted_at IS NULL)`),
			pocs: listPocs().map((x) =>
				pick(x, [
					'id',
					'kind',
					'name',
					'color',
					'status',
					'paused_until',
					'country',
					'total',
					'done',
					'waiting',
					'submitted_at',
					'submission_deadline',
					'close_reason',
					'target_end_date',
					'open_blockers_count',
				]),
			),
		};
	}

	// ── PoCs ───────────────────────────────────────────────────────────────────

	// Lo que espera respuesta en la PoC: sus tareas y las de su cuenta que no están en ninguna PoC.
	const WAITING_ON_POC = `i.state = 'waiting' AND i.deleted_at IS NULL
		AND (i.poc_id = p.id OR (i.poc_id IS NULL AND p.company IS NOT NULL AND trim(fold(i.company)) = trim(fold(p.company))))`;

	const pocOut = (row) => row && { ...row, has_plan: !!row.has_plan, outcome_reasons: row.outcome_reasons ? JSON.parse(row.outcome_reasons) : [] };

	const POC_SELECT = `
		SELECT p.*,
		  (SELECT COUNT(*) FROM items i WHERE i.poc_id = p.id AND i.parent_id IS NULL AND i.deleted_at IS NULL) AS total,
		  (SELECT COUNT(*) FROM items i WHERE i.poc_id = p.id AND i.parent_id IS NULL AND i.deleted_at IS NULL AND i.state = 'done') AS done,
		  (SELECT COUNT(*) FROM items i WHERE i.poc_id = p.id AND i.deleted_at IS NULL AND i.state = 'waiting') AS waiting,
		  (SELECT max(a.occurred_at) FROM activity a LEFT JOIN items i ON i.id = a.item_id
		    WHERE a.poc_id = p.id OR i.poc_id = p.id) AS last_activity_at,
		  (SELECT COUNT(*) FROM poc_admins pa WHERE pa.poc_id = p.id AND pa.kind = 'admin') AS admin_count,
		  (SELECT min(i.waiting_since) FROM items i WHERE ${WAITING_ON_POC} AND i.audience = 'partner') AS partner_waiting_since,
		  (SELECT min(i.waiting_since) FROM items i WHERE ${WAITING_ON_POC} AND i.audience IS NULL) AS client_waiting_since,
		  (SELECT COUNT(*) FROM poc_blockers b WHERE b.poc_id = p.id AND b.resolved_at IS NULL) AS open_blockers_count,
		  (SELECT b.owner_kind FROM poc_blockers b WHERE b.poc_id = p.id AND b.resolved_at IS NULL ORDER BY b.created_at ASC, b.id ASC LIMIT 1) AS top_blocker_owner,
		  (SELECT b.created_at FROM poc_blockers b WHERE b.poc_id = p.id AND b.resolved_at IS NULL ORDER BY b.created_at ASC, b.id ASC LIMIT 1) AS top_blocker_since,
		  EXISTS (SELECT 1 FROM poc_plans pl WHERE pl.poc_id = p.id) AS has_plan,
		  (SELECT COUNT(*) FROM poc_plan_prereqs pr WHERE pr.poc_id = p.id) AS plan_prereqs_total,
		  (SELECT COUNT(*) FROM poc_plan_prereqs pr WHERE pr.poc_id = p.id AND pr.status = 'done') AS plan_prereqs_done,
		  (SELECT COUNT(*) FROM poc_plan_kpis kp WHERE kp.poc_id = p.id) AS plan_kpis_total,
		  (SELECT COUNT(*) FROM poc_plan_kpis kp WHERE kp.poc_id = p.id AND kp.result = 'pass') AS plan_kpis_pass
		FROM pocs p`;

	// Personas de la PoC: contacto principal, admins del cliente y contacto del partner (columna kind).
	const pocContacts = (pocId) => all('SELECT * FROM poc_admins WHERE poc_id = @poc ORDER BY sort_order, id', { poc: pocId });

	// Lo siguiente de la PoC: su tarea abierta más próxima o, mientras siga viva, la de su cuenta si llega antes.
	const nextTask = (poc) =>
		itemOut(
			get(
				`${ITEM_SELECT} WHERE i.parent_id IS NULL AND i.deleted_at IS NULL AND i.state <> 'done'
				   AND (i.poc_id = @poc OR (@key IS NOT NULL AND i.poc_id IS NULL AND trim(fold(i.company)) = @key))
				 ORDER BY (i.due_date IS NULL), i.due_date, (i.poc_id IS NULL), i.sort_order, i.id LIMIT 1`,
				{
					poc: poc.id,
					key: poc.company && isOpenPoc(poc) ? fold(poc.company).trim() || null : null,
				},
			),
		) ?? null;

	function listPocs() {
		return all(
			`${POC_SELECT} ORDER BY CASE p.status WHEN 'active' THEN 0 WHEN 'paused' THEN 1 WHEN 'finished' THEN 2 ELSE 3 END, p.sort_order, p.id`,
		).map((p) => pocOut({ ...p, next: nextTask(p) }));
	}

	function getPoc(id) {
		const poc = get(`${POC_SELECT} WHERE p.id = @id`, { id });
		if (!poc) throw notFound('La PoC o RFP');
		// Lo que se apunta en la cuenta de la PoC sin meterlo en ella (tareas y follow-ups con su empresa) también
		// se ve en la PoC: lo abierto mientras siga viva y, en el historial, lo que pasó mientras estuvo abierta.
		const key = poc.company ? fold(poc.company).trim() || null : null;
		const p = { id, key, kind: poc.kind, from: poc.created_at, to: poc.closed_at ?? '9999' };
		const fromAccount = `i.poc_id IS NULL AND i.deleted_at IS NULL AND trim(fold(i.company)) = @key`;
		const activity = all(
			`SELECT a.*, i.title AS item_title, (i.id IS NOT NULL AND i.poc_id IS NULL) AS from_account, @kind AS poc_kind
			 FROM activity a LEFT JOIN items i ON i.id = a.item_id
			 WHERE a.poc_id = @id OR (i.poc_id = @id AND i.deleted_at IS NULL)
			    OR (${fromAccount} AND a.occurred_at >= @from AND a.occurred_at <= @to)
			 ORDER BY a.occurred_at DESC, a.id DESC LIMIT 300`,
			p,
		).map((a) => ({ ...activityOut(a), from_account: !!a.from_account }));
		const account_items =
			key && isOpenPoc(poc)
				? withSubs(
						all(
							`${ITEM_SELECT} WHERE ${VISIBLE} AND i.parent_id IS NULL AND ${OPEN} AND ${fromAccount}
							 ORDER BY (i.due_date IS NULL), i.due_date, i.sort_order, i.id`,
							p,
						).map(itemOut),
					)
				: [];
		return {
			poc: pocOut({ ...poc, next: nextTask(poc) }),
			contacts: pocContacts(id),
			activity,
			account_items,
			blockers: blockers.list(id),
			plan: plans.get(id),
		};
	}

	function normalizePoc(data) {
		const out = {};
		if ('name' in data) {
			const n = String(data.name ?? '').trim();
			if (!n) throw bad('Falta el nombre');
			out.name = n.slice(0, 200);
		}
		for (const k of ['company', 'notes']) if (k in data) out[k] = emptyToNull(data[k]);
		// Fechas clave (casi todas, de una RFP), portal de licitación y nº de expediente.
		for (const [k, label] of [
			['submission_deadline', 'Fecha límite de entrega no válida'],
			['questions_deadline', 'Fecha límite de preguntas no válida'],
			['award_date', 'Fecha de adjudicación no válida'],
			['expected_close_date', 'Fecha de cierre prevista no válida'],
		]) {
			if (!(k in data)) continue;
			const v = emptyToNull(data[k]);
			if (v && !isValidDate(v)) throw bad(label);
			out[k] = v;
		}
		if ('tender_ref' in data) out.tender_ref = emptyToNull(data.tender_ref)?.slice(0, 120) ?? null;
		if ('portal_url' in data) {
			let v = emptyToNull(data.portal_url);
			if (v && !/^https?:\/\//i.test(v)) v = `https://${v}`;
			if (v) {
				try {
					new URL(v);
				} catch {
					throw bad('El enlace del portal no parece válido');
				}
			}
			out.portal_url = v;
		}
		if ('partner' in data) out.partner = emptyToNull(data.partner)?.slice(0, 120) ?? null;
		if ('competitor' in data) out.competitor = cleanCompetitor(data.competitor);
		if ('owner' in data) out.owner = emptyToNull(data.owner)?.slice(0, 120) ?? null;
		if ('amount' in data) {
			const n = parseAmount(data.amount);
			if (n != null && (!Number.isFinite(n) || n < 0)) throw bad('El importe tiene que ser un número');
			out.amount = n;
		}
		if ('currency' in data) {
			const c = emptyToNull(data.currency);
			if (c && !/^[A-Za-z]{3}$/.test(c)) throw bad('La moneda va en tres letras (EUR, USD…)');
			out.currency = c ? c.toUpperCase() : null;
		}
		if ('start_date' in data) {
			const v = emptyToNull(data.start_date);
			if (v && !isValidDate(v)) throw bad('Fecha de inicio no válida');
			out.start_date = v;
		}
		if ('target_end_date' in data) {
			const v = emptyToNull(data.target_end_date);
			if (v && !isValidDate(v)) throw bad('Fecha de fin previsto no válida');
			out.target_end_date = v;
		}
		if ('country' in data) {
			const c = emptyToNull(data.country);
			if (c && !isCountry(c)) throw bad(`No conozco el país «${c}». Elígelo de la lista (México es MX)`);
			out.country = c ? c.toUpperCase() : null;
		}
		if ('color' in data) {
			const c = emptyToNull(data.color);
			if (c && !/^#[0-9A-Fa-f]{6}$/.test(c)) throw bad('Color no válido');
			out.color = c;
		}
		if ('hubspot' in data) {
			const raw = emptyToNull(data.hubspot);
			const ref = raw ? parseHubspotRef(raw) : null;
			if (raw && !ref) throw bad('No reconozco ese enlace de HubSpot. Pega el enlace del deal o su ID');
			Object.assign(out, {
				hubspot_deal_id: ref?.dealId ?? null,
				hubspot_url: ref?.url ?? null,
				hubspot_name: null,
				hubspot_stage: null,
				hubspot_amount: null,
				hubspot_currency: null,
				hubspot_close_date: null,
				hubspot_synced_at: null,
			});
			if (ref?.portalId && !getSettings().hubspot_portal_id) setSettings({ hubspot_portal_id: ref.portalId });
		}
		return out;
	}

	function createPoc(data, { useTemplate = false } = {}) {
		const d = normalizePoc(data ?? {});
		if (!d.name) throw bad('Falta el nombre');
		const kind = data?.kind ?? 'poc';
		if (!POC_KINDS.includes(kind)) throw bad('Tipo no válido: PoC o RFP');
		const t = ts();
		const count = get('SELECT COUNT(*) AS n FROM pocs').n;
		const row = {
			company: null,
			country: null,
			notes: null,
			color: POC_COLORS[count % POC_COLORS.length],
			...d,
			kind,
			status: 'active',
			sort_order: get('SELECT coalesce(max(sort_order), 0) + 1 AS s FROM pocs').s,
			created_at: t,
			updated_at: t,
		};
		const cols = Object.keys(row);
		const id = db.transaction(() => {
			const pocId = Number(
				run(`INSERT INTO pocs (${cols.join(', ')}) VALUES (${cols.map((c) => '@' + c).join(', ')})`, row).lastInsertRowid,
			);
			logActivity({ poc_id: pocId, kind: 'created', at: t });
			if (useTemplate) {
				const s = getSettings();
				for (const line of (kind === 'rfp' ? s.rfp_template : s.poc_template).split('\n')) {
					if (line.trim()) createItem({ category: 'poc', poc_id: pocId, title: line.trim() });
				}
			}
			return pocId;
		})();
		return getPoc(id).poc;
	}

	function updatePoc(id, data) {
		const poc = requirePoc(id);
		const d = normalizePoc(data ?? {});
		if ('sort_order' in (data ?? {})) d.sort_order = Number(data.sort_order);
		const finished = 'finished_at' in (data ?? {}) ? finishedAtFor(poc, data.finished_at, d.start_date ?? poc.start_date) : null;
		if (finished) d.finished_at = finished;
		db.transaction(() => {
			updateRow('pocs', id, { ...d, updated_at: ts() });
			if ('competitor' in d && outcomeOf(poc)) syncOutcomeActivity(rawPoc(id), outcomeOf(poc), false);
			// El historial (y la vista de semanas) cuenta la finalización el día que se corrigió.
			if (finished) {
				run(
					`UPDATE activity SET occurred_at = @at WHERE id = (
					   SELECT id FROM activity WHERE poc_id = @id AND kind = 'finished' ORDER BY occurred_at DESC, id DESC LIMIT 1)`,
					{ id, at: finished },
				);
			}
		})();
		return getPoc(id).poc;
	}

	/**
	 * Corrige cuándo terminó la prueba de una PoC ya finalizada, ganada o perdida. Llega como 'YYYY-MM-DD' y
	 * conserva la hora que tenía (o la del cierre), para que siga ordenándose igual que el resto de marcas de tiempo.
	 */
	function finishedAtFor(poc, value, start) {
		if (poc.kind === 'rfp' || !['finished', 'won', 'lost'].includes(poc.status)) {
			throw bad('Solo se puede cambiar el fin de una PoC que ya ha terminado');
		}
		const v = emptyToNull(value);
		if (!v || !isValidDate(v)) throw bad('Fecha de fin no válida');
		if (v > today()) throw bad('La prueba no puede terminar en una fecha futura');
		if (start && v < start) throw bad('La prueba no puede terminar antes de su fecha de inicio');
		return v + (poc.finished_at ?? poc.closed_at ?? ts()).slice(10);
	}

	// ── Personas de la PoC: contacto principal, admins del cliente y contacto del partner ──

	const CONTACT_KINDS = ['admin', 'main', 'partner'];

	function normalizeAdmin(data) {
		const out = {};
		if ('name' in data) {
			const n = String(data.name ?? '').trim();
			if (!n) throw bad('El contacto necesita un nombre');
			out.name = n.slice(0, 200);
		}
		if ('kind' in data) {
			if (!CONTACT_KINDS.includes(data.kind)) throw bad('Tipo de contacto no válido');
			out.kind = data.kind;
		}
		if ('email' in data) {
			const e = emptyToNull(data.email);
			if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw bad('Ese email no parece válido');
			out.email = e ? e.toLowerCase() : null;
		}
		if ('role' in data) out.role = emptyToNull(data.role)?.slice(0, 120) ?? null;
		return out;
	}

	function addPocAdmin(pocId, data) {
		requirePoc(pocId);
		const d = normalizeAdmin(data ?? {});
		if (!d.name) throw bad('El contacto necesita un nombre');
		const row = {
			email: null,
			role: null,
			kind: 'admin',
			...d,
			poc_id: pocId,
			sort_order: get('SELECT coalesce(max(sort_order), 0) + 1 AS s FROM poc_admins WHERE poc_id = @poc', { poc: pocId }).s,
			created_at: ts(),
		};
		const cols = Object.keys(row);
		const id = run(`INSERT INTO poc_admins (${cols.join(', ')}) VALUES (${cols.map((c) => '@' + c).join(', ')})`, row)
			.lastInsertRowid;
		return get('SELECT * FROM poc_admins WHERE id = @id', { id });
	}

	function updatePocAdmin(id, data) {
		if (!get('SELECT id FROM poc_admins WHERE id = @id', { id })) throw notFound('El admin');
		updateRow('poc_admins', id, normalizeAdmin(data ?? {}));
		return get('SELECT * FROM poc_admins WHERE id = @id', { id });
	}

	function deletePocAdmin(id) {
		if (!run('DELETE FROM poc_admins WHERE id = @id', { id }).changes) throw notFound('El admin');
	}

	/** Competidores separados por comas, sin repetir ni espacios de más. */
	const cleanCompetitor = (v) => competitorsOf({ competitor: emptyToNull(v)?.slice(0, 200) }).join(', ') || null;

	/**
	 * Por qué terminó así, ya validado: las razones del desenlace (`reasons`, la principal primero), un detalle libre
	 * (`note`) y el competidor. Lo que no llega en `data` no se devuelve.
	 */
	function normalizeOutcome(outcome, data = {}) {
		const out = {};
		if (data.reasons != null) {
			if (!Array.isArray(data.reasons)) throw bad('Las razones no son válidas');
			const valid = new Set((OUTCOME_REASONS[outcome] ?? []).map((r) => r.key));
			const reasons = [...new Set(data.reasons)];
			if (reasons.some((r) => !valid.has(r))) throw bad('Razón no válida');
			out.outcome_reasons = reasons.length ? JSON.stringify(reasons) : null;
		}
		if ('note' in data) out.outcome_note = emptyToNull(data.note)?.slice(0, 2000) ?? null;
		if ('competitor' in data) out.competitor = cleanCompetitor(data.competitor);
		return out;
	}

	/** Lo que guarda el historial de un cierre: sus razones y el competidor. */
	const outcomeMeta = (poc) => {
		const reasons = poc.outcome_reasons ? JSON.parse(poc.outcome_reasons) : [];
		const meta = { ...(reasons.length ? { reasons } : {}), ...(poc.competitor ? { competitor: poc.competitor } : {}) };
		return Object.keys(meta).length ? meta : null;
	};

	const OPEN_TASKS = ['keep', 'complete', 'delete', 'account'];

	/**
	 * Qué se hace con las tareas abiertas de una PoC o RFP que se cierra (si no, siguen abiertas pero ya no salen en
	 * Inicio ni en Agenda): dejarlas, completarlas, mandarlas a la papelera o pasarlas a la cuenta. En la cuenta, lo
	 * que se estaba persiguiendo sigue como follow-up y lo demás, como tarea.
	 */
	function settleOpenTasks(poc, what) {
		if (what === 'keep') return;
		if (what === 'account' && !emptyToNull(poc.company)) throw bad('Para pasar las tareas a la cuenta, pon antes la empresa');
		const open = all(
			`SELECT i.* FROM items i WHERE i.poc_id = @id AND i.deleted_at IS NULL AND i.state <> 'done' ORDER BY i.sort_order, i.id`,
			{ id: poc.id },
		);
		for (const it of open) {
			if (what === 'complete') completeItem(it.id);
			else if (it.parent_id) continue; // Las subtareas van con su tarea.
			else if (what === 'delete') deleteItem(it.id);
			else updateItem(it.id, { category: it.state === 'waiting' || it.touch_count > 0 ? 'followup' : 'task', company: it.company ?? poc.company });
		}
	}

	/** Follow-up para retomar una perdida más adelante, en su cuenta (la PoC ya está cerrada). */
	function createRecontact(poc, date, reasons) {
		const labels = reasons.map((k) => OUTCOME_REASONS.lost.find((r) => r.key === k)?.label).filter(Boolean);
		const main = get(`SELECT name FROM poc_admins WHERE poc_id = @id AND kind = 'main' ORDER BY sort_order, id LIMIT 1`, { id: poc.id });
		return createItem({
			category: 'followup',
			title: `Retomar ${poc.name}`,
			company: poc.company,
			contact: main?.name ?? null,
			due_date: date,
			notes: `${poc.kind === 'rfp' ? 'RFP' : 'PoC'} perdida el ${today()}${labels.length ? `: ${labels.join(', ')}` : ''}.`,
		});
	}

	/**
	 * Cambia el estado de una PoC o la etapa de una RFP. Al ganarla, perderla o descartarla admite además `reasons`,
	 * `note`, `competitor`, qué hacer con sus tareas abiertas (`open_tasks`) y, si se pierde, la fecha del follow-up
	 * para retomarla (`recontact_date`).
	 */
	function setPocStatus(id, data = {}) {
		const { status, paused_until = null, body = null, date = null, open_tasks = null, recontact_date = null } = data;
		const poc = requirePoc(id);
		if (!(poc.kind === 'rfp' ? RFP_STAGES : POC_STATUSES).includes(status)) throw bad(poc.kind === 'rfp' ? 'Estado no válido para una RFP' : 'Estado no válido');
		const outcome = ['won', 'lost', 'declined'].includes(status) ? status : null;
		const again = outcome && outcomeOf(poc) === outcome;
		// Al cambiar de desenlace (o reabrirla) las razones de antes ya no valen; el competidor se conserva.
		const why = { ...(again ? {} : { outcome_reasons: null, outcome_note: null }), ...(outcome ? normalizeOutcome(outcome, data) : {}) };
		const tasks = emptyToNull(open_tasks);
		if (tasks && !OPEN_TASKS.includes(tasks)) throw bad('No sé qué hacer con las tareas abiertas');
		const recontactOn = emptyToNull(recontact_date);
		if (recontactOn && !isValidDate(recontactOn)) throw bad('Fecha para retomarla no válida');
		if (recontactOn && status !== 'lost') throw bad('Solo se programa retomar una PoC o RFP perdida');
		const change = poc.kind === 'rfp' ? rfpStageFields(poc, { stage: status, date }) : pocStatusFields(poc, { status, paused_until });
		const t = ts();
		db.transaction(() => {
			updateRow('pocs', id, { ...change.fields, ...why, updated_at: t });
			const now = rawPoc(id);
			if (change.log) {
				logActivity({ poc_id: id, kind: change.log, body: why.outcome_note ?? body, meta: change.meta ?? (outcome ? outcomeMeta(now) : null), at: t });
			} else if (outcome) {
				syncOutcomeActivity(now, outcome, 'outcome_note' in why);
			}
			if (outcome && tasks) settleOpenTasks(now, tasks);
			if (recontactOn) createRecontact(now, recontactOn, why.outcome_reasons ? JSON.parse(why.outcome_reasons) : []);
		})();
		return getPoc(id).poc;
	}

	function pocStatusFields(poc, { status, paused_until }) {
		const until = emptyToNull(paused_until);
		if (until && !isValidDate(until)) throw bad('Fecha no válida');
		if (status === 'paused' && until && until <= today()) throw bad('La fecha para retomarla tiene que ser posterior a hoy');
		const t = ts();
		const closing = status === 'won' || status === 'lost';
		return {
			fields: {
				status,
				paused_until: status === 'paused' ? until : null,
				closed_at: closing ? (poc.status === status ? poc.closed_at : t) : null,
				// Cuándo terminó la prueba: se conserva al ganarla o perderla y se borra si se reactiva o se pausa.
				finished_at: status === 'finished' ? (poc.status === 'finished' ? poc.finished_at : t) : closing ? poc.finished_at : null,
			},
			log:
				status !== poc.status || status === 'paused'
					? { active: 'resumed', paused: 'paused', finished: 'finished', won: 'won', lost: 'lost' }[status]
					: null,
			meta: status === 'paused' ? { until } : null,
		};
	}

	/**
	 * Etapas de una RFP: en preparación, presentada (con la fecha en que se presentó; hoy si no se dice),
	 * adjudicada, perdida o descartada. Volver a «presentada» desde una concluida conserva su fecha.
	 */
	function rfpStageFields(poc, { stage, date }) {
		const when = emptyToNull(date);
		if (when && !isValidDate(when)) throw bad('Fecha no válida');
		const same = stage === rfpStage(poc);
		const closed = stage === 'won' || stage === 'lost' || stage === 'declined';
		const fields = {
			status: stage === 'won' ? 'won' : stage === 'lost' || stage === 'declined' ? 'lost' : 'active',
			paused_until: null,
			close_reason: stage === 'declined' ? 'declined' : null,
			closed_at: closed ? (same ? poc.closed_at : ts()) : null,
		};
		if (stage === 'preparing') fields.submitted_at = null;
		if (stage === 'submitted') fields.submitted_at = when ?? poc.submitted_at ?? today();
		return {
			fields,
			log: same ? null : { preparing: 'resumed', submitted: 'submitted', won: 'won', lost: 'lost', declined: 'declined' }[stage],
		};
	}

	/** El último «ganada», «perdida» o «descartada» del historial lleva las razones, el competidor y el detalle vigentes. */
	function syncOutcomeActivity(poc, kind, withNote) {
		const meta = outcomeMeta(poc);
		run(
			`UPDATE activity SET meta = @meta${withNote ? ', body = @body' : ''} WHERE id = (
			   SELECT id FROM activity WHERE poc_id = @id AND kind = @kind ORDER BY occurred_at DESC, id DESC LIMIT 1)`,
			{ id: poc.id, kind, meta: meta ? JSON.stringify(meta) : null, ...(withNote ? { body: poc.outcome_note } : {}) },
		);
	}

	/** Cambia las razones, el detalle o el competidor de una PoC o RFP ya concluida (sin tocar su estado ni su fecha de cierre). */
	function setOutcome(id, data) {
		const poc = requirePoc(id);
		const outcome = outcomeOf(poc);
		if (!outcome) throw bad('Solo se pueden poner razones a una PoC o RFP ganada, perdida o descartada');
		const why = normalizeOutcome(outcome, data ?? {});
		db.transaction(() => {
			updateRow('pocs', id, { ...why, updated_at: ts() });
			syncOutcomeActivity(rawPoc(id), outcome, 'outcome_note' in why);
		})();
		return getPoc(id).poc;
	}

	/** 'poc' o 'rfp' (o error si no existe). */
	const pocKind = (id) => requirePoc(id).kind;

	function deletePoc(id) {
		requirePoc(id);
		run('DELETE FROM pocs WHERE id = @id', { id });
	}

	function applyHubspotDeal(id, deal) {
		requirePoc(id);
		updateRow('pocs', id, {
			hubspot_deal_id: deal.id,
			hubspot_name: deal.name ?? null,
			hubspot_stage: deal.stage ?? null,
			hubspot_amount: deal.amount ?? null,
			hubspot_currency: deal.currency ?? null,
			hubspot_close_date: deal.closeDate ?? null,
			hubspot_synced_at: ts(),
			...(deal.url ? { hubspot_url: deal.url } : {}),
		});
		return getPoc(id).poc;
	}

	// ── Semanas ────────────────────────────────────────────────────────────────

	function listWeeks() {
		const rows = all(
			`SELECT week, SUM(kind = 'done') AS done, SUM(kind = 'touch') AS touches, SUM(kind = 'reply') AS replies
			 FROM v_week_log GROUP BY week ORDER BY week DESC LIMIT 104`,
		);
		const current = isoWeek(today());
		if (!rows.length || rows[0].week !== current) rows.unshift({ week: current, done: 0, touches: 0, replies: 0 });
		return rows;
	}

	function getWeek(week) {
		if (!isValidWeek(week)) throw bad('Semana no válida');
		const { start, end } = weekRange(week);
		const done = all(
			`${ITEM_SELECT} WHERE i.deleted_at IS NULL AND i.state = 'done'
			 AND i.completed_at >= @from AND i.completed_at < @to ORDER BY i.completed_at`,
			{ from: start, to: addDays(end, 1) },
		).map(itemOut);
		const log = (kinds) =>
			all(
				`SELECT * FROM v_week_log WHERE week = @week AND kind IN (${kinds.map((k) => `'${k}'`).join(', ')})
				 ORDER BY occurred_at`,
				{ week },
			).map(activityOut);
		return {
			week,
			start,
			end,
			done,
			touches: log(['touch']),
			replies: log(['reply']),
			poc_events: log(['paused', 'resumed', 'finished', 'won', 'lost', 'submitted', 'declined']),
		};
	}

	// ── Búsqueda y sugerencias ─────────────────────────────────────────────────

	function search(text) {
		const tokens = fold(text).match(/[\p{L}\p{N}]+/gu) ?? [];
		if (!tokens.length) return { items: [], pocs: [], accounts: [], partners: [], plan_hits: [], blockers: [], notes: [], documents: [] };
		const match = tokens.map((t) => `"${t}"*`).join(' ');
		const hasAll = (hay) => tokens.every((t) => hay.includes(t));
		const items = all(
			`${ITEM_SELECT} JOIN items_fts f ON f.rowid = i.id
			 WHERE items_fts MATCH @match AND ${VISIBLE}
			 ORDER BY (i.state = 'done'), f.rank LIMIT 30`,
			{ match },
		).map(itemOut);
		const admins = new Map(
			all(`SELECT poc_id, group_concat(name || ' ' || coalesce(email, ''), ' ') AS hay FROM poc_admins GROUP BY poc_id`).map(
				(r) => [r.poc_id, r.hay],
			),
		);
		const pocs = listPocs().filter((p) => {
			const hay = fold(`${p.name} ${p.company ?? ''} ${p.partner ?? ''} ${p.owner ?? ''} ${p.competitor ?? ''} ${p.notes ?? ''} ${p.tender_ref ?? ''} ${admins.get(p.id) ?? ''}`);
			return hasAll(hay);
		});
		const accounts = [...accountNames().values()].filter((n) => hasAll(fold(n))).slice(0, 8);
		const partners = partnersMod
			.list()
			.filter((x) => hasAll(fold(`${x.name} ${x.aliases.join(' ')} ${x.hubspot_value ?? ''}`)))
			.map((x) => x.name)
			.slice(0, 6);

		const plan_hits = [];
		for (const r of all(
			`SELECT pr.id, pr.poc_id, pr.title, pr.client_action, pr.vendor_action, pr.due_date, pr.notes,
			        p.name AS poc_name, p.color AS poc_color
			 FROM poc_plan_prereqs pr JOIN pocs p ON p.id = pr.poc_id`,
		)) {
			if (plan_hits.length >= 10) break;
			if (hasAll(fold(`${r.title} ${r.client_action ?? ''} ${r.vendor_action ?? ''} ${r.notes ?? ''} ${r.poc_name}`))) {
				plan_hits.push({
					kind: 'prereq',
					id: r.id,
					poc_id: r.poc_id,
					poc_name: r.poc_name,
					poc_color: r.poc_color,
					title: r.title,
					subtitle: r.due_date ? `Prerrequisito · ${r.due_date}` : 'Prerrequisito',
				});
			}
		}
		for (const r of all(
			`SELECT ev.id, ev.poc_id, ev.title, ev.kind, ev.date, ev.detail, ev.expected, ev.owner,
			        p.name AS poc_name, p.color AS poc_color
			 FROM poc_plan_events ev JOIN pocs p ON p.id = ev.poc_id`,
		)) {
			if (plan_hits.length >= 10) break;
			if (hasAll(fold(`${r.title} ${r.detail ?? ''} ${r.expected ?? ''} ${r.owner ?? ''} ${r.poc_name}`))) {
				plan_hits.push({
					kind: 'event',
					id: r.id,
					poc_id: r.poc_id,
					poc_name: r.poc_name,
					poc_color: r.poc_color,
					title: r.title,
					subtitle: [r.kind, r.date].filter(Boolean).join(' · ') || 'Actividad',
				});
			}
		}
		for (const r of all(
			`SELECT k.id, k.poc_id, k.category, k.name, k.criteria, k.comments,
			        p.name AS poc_name, p.color AS poc_color
			 FROM poc_plan_kpis k JOIN pocs p ON p.id = k.poc_id`,
		)) {
			if (plan_hits.length >= 10) break;
			if (hasAll(fold(`${r.category} ${r.name} ${r.criteria ?? ''} ${r.comments ?? ''} ${r.poc_name}`))) {
				plan_hits.push({
					kind: 'kpi',
					id: r.id,
					poc_id: r.poc_id,
					poc_name: r.poc_name,
					poc_color: r.poc_color,
					title: r.name,
					subtitle: `KPI · ${r.category}`,
				});
			}
		}

		const blockersFound = all(
			`SELECT b.id, b.poc_id, b.title, b.owner_kind, b.notes, b.resolved_at,
			        p.name AS poc_name, p.color AS poc_color
			 FROM poc_blockers b JOIN pocs p ON p.id = b.poc_id
			 ORDER BY (b.resolved_at IS NOT NULL), b.created_at DESC`,
		)
			.filter((b) => hasAll(fold(`${b.title} ${b.notes ?? ''} ${b.poc_name}`)))
			.slice(0, 8)
			.map(({ id, poc_id, poc_name, poc_color, title, owner_kind, resolved_at }) => ({
				id,
				poc_id,
				poc_name,
				poc_color,
				title,
				owner_kind,
				resolved_at,
			}));

		const notes = all(
			`SELECT a.id, a.poc_id, a.company, a.body, a.occurred_at,
			        p.name AS poc_name, p.color AS poc_color
			 FROM activity a LEFT JOIN pocs p ON p.id = a.poc_id
			 WHERE a.kind = 'note' AND a.item_id IS NULL AND a.body IS NOT NULL
			 ORDER BY a.occurred_at DESC, a.id DESC LIMIT 200`,
		)
			.filter((n) => hasAll(fold(`${n.body} ${n.poc_name ?? ''} ${n.company ?? ''}`)))
			.slice(0, 8);

		return { items, pocs, accounts, partners, plan_hits, blockers: blockersFound, notes, documents: [] };
	}

	/**
	 * Buscador del Inicio: tareas, follow-ups y subtareas (abiertas y hechas, no las de la papelera) que
	 * contienen todas las palabras en el título, las notas, la empresa, el contacto, la PoC, la tarea madre
	 * o el historial. Si alguna palabra no está en el título, devuelve el trozo de nota donde aparece.
	 */
	function searchItems(text) {
		const terms = searchTerms(text);
		if (!terms.length) return { items: [], done: [] };
		const fields = ['i.title', 'i.notes', 'i.company', 'i.contact', 'p.name', 'p.company', 'par.title', 'act.bodies'];
		const rows = all(
			`SELECT i.id, i.title, i.notes, act.list,
			        fold(${fields.map((f) => `coalesce(${f}, '')`).join(` || ' ' || `)}) AS hay
			 FROM items i
			 LEFT JOIN pocs p ON p.id = i.poc_id
			 LEFT JOIN items par ON par.id = i.parent_id
			 LEFT JOIN (SELECT item_id, group_concat(body, ' ') AS bodies, json_group_array(body) AS list
			            FROM activity WHERE body IS NOT NULL AND body <> '' GROUP BY item_id) act ON act.item_id = i.id
			 WHERE i.deleted_at IS NULL AND (par.id IS NULL OR par.deleted_at IS NULL)`,
		).filter((r) => terms.every((t) => r.hay.includes(t)));
		const snippets = new Map();
		for (const r of rows) {
			const title = fold(r.title);
			const missing = terms.filter((t) => !title.includes(t));
			if (!missing.length) continue;
			const texts = [r.notes, ...(r.list ? JSON.parse(r.list) : [])].filter(Boolean);
			for (const t of missing) {
				const found = texts.map((x) => snippetAround(x, t)).find(Boolean);
				if (found) {
					snippets.set(r.id, found);
					break;
				}
			}
		}
		const p = { ids: JSON.stringify(rows.map((r) => r.id)) };
		const q = (where, order) =>
			all(`${ITEM_SELECT} WHERE i.id IN (SELECT value FROM json_each(@ids)) AND ${where} ORDER BY ${order} LIMIT 100`, p).map(
				(row) => ({ ...itemOut(row), snippet: snippets.get(row.id) ?? null }),
			);
		return {
			items: q(OPEN, '(i.due_date IS NULL), i.due_date, i.updated_at DESC, i.id DESC'),
			done: q(`i.state = 'done'`, 'i.completed_at DESC, i.id DESC'),
		};
	}

	function suggestions() {
		const companies = all(
			`SELECT company AS value, COUNT(*) AS n FROM (
			   SELECT company FROM items WHERE company IS NOT NULL AND deleted_at IS NULL
			   UNION ALL SELECT company FROM pocs WHERE company IS NOT NULL
			   UNION ALL SELECT company FROM activity WHERE company IS NOT NULL)
			 GROUP BY lower(company) ORDER BY n DESC, value LIMIT 300`,
		).map((r) => r.value);
		const contacts = all(
			`SELECT contact AS value, company, COUNT(*) AS n FROM items
			 WHERE contact IS NOT NULL AND deleted_at IS NULL
			 GROUP BY lower(contact) ORDER BY n DESC, value LIMIT 300`,
		).map((r) => ({ value: r.value, company: r.company }));
		const owners = all(
			`SELECT owner AS value, COUNT(*) AS n FROM pocs WHERE owner IS NOT NULL GROUP BY lower(owner) ORDER BY n DESC, value`,
		).map((r) => r.value);
		const partners = all(
			`SELECT partner AS value, COUNT(*) AS n FROM pocs WHERE partner IS NOT NULL GROUP BY lower(partner) ORDER BY n DESC, value`,
		).map((r) => r.value);
		// Los guardados en Partners también, aunque ninguna PoC los tenga todavía.
		const seen = new Set(partners.map((v) => partnersMod.keyOf(v)));
		for (const r of all('SELECT key, name FROM partners ORDER BY name')) if (!seen.has(r.key)) partners.push(r.name);
		const rivals = new Map(); // sin acentos ni mayúsculas → cómo se escribió la primera vez
		for (const p of all('SELECT competitor FROM pocs WHERE competitor IS NOT NULL ORDER BY id'))
			for (const c of competitorsOf(p)) if (!rivals.has(fold(c))) rivals.set(fold(c), c);
		const competitors = [...rivals.values()].sort((a, b) => a.localeCompare(b, 'es'));
		return { companies, contacts, owners, partners, competitors, partner_terms: partnersMod.terms() };
	}

	// ── Cuentas ────────────────────────────────────────────────────────────────

	/** Nombre más usado de cada cuenta (agrupando sin mayúsculas ni acentos). */
	function accountNames() {
		// Ojo: el alias no puede llamarse "name", porque pocs tiene esa columna y GROUP BY la cogería.
		const rows = all(
			`SELECT trim(${ACCOUNT_EXPR}) AS acc, COUNT(*) AS n FROM items i LEFT JOIN pocs p ON p.id = i.poc_id
			 WHERE i.deleted_at IS NULL AND ${ACCOUNT_EXPR} IS NOT NULL GROUP BY acc
			 UNION ALL SELECT trim(company) AS acc, 1 AS n FROM pocs WHERE company IS NOT NULL
			 UNION ALL SELECT trim(company) AS acc, 1 AS n FROM activity WHERE company IS NOT NULL
			 UNION ALL SELECT trim(name) AS acc, 1 AS n FROM accounts WHERE manual = 1`,
		);
		const spellings = new Map(); // cuenta → (forma de escribirla → veces)
		for (const r of rows) {
			const key = fold(r.acc);
			if (!key) continue;
			if (!spellings.has(key)) spellings.set(key, new Map());
			const m = spellings.get(key);
			m.set(r.acc, (m.get(r.acc) ?? 0) + r.n);
		}
		return new Map([...spellings].map(([k, m]) => [k, [...m].sort((a, b) => b[1] - a[1])[0][0]]));
	}

	function avgResponseDays(replies) {
		const days = replies
			.map((r) => {
				const since = r.meta ? JSON.parse(r.meta).prev?.waiting_since : null;
				return since ? (new Date(r.occurred_at) - new Date(since)) / 86400000 : null;
			})
			.filter((d) => d != null && d >= 0);
		return days.length ? Math.round((days.reduce((x, y) => x + y, 0) / days.length) * 10) / 10 : null;
	}

	function listAccounts() {
		const names = accountNames();
		const acc = new Map();
		const entry = (key) => {
			if (!acc.has(key)) {
				acc.set(key, {
					key,
					name: names.get(key) ?? key,
					followups: 0,
					waiting: 0,
					tasks: 0,
					poc_items: 0,
					overdue: 0,
					next_due: null,
					pocs: [],
					last_activity_at: null,
					touches_30d: 0,
					hubspot_company_id: null,
					hubspot_url: null,
					deal_open: false,
					deal_opened_at: null,
					country: null,
					region: null,
					city: null,
					manual: false,
				});
			}
			return acc.get(key);
		};
		const items = all(
			`SELECT fold(${ACCOUNT_EXPR}) AS k, i.category, i.state, i.due_date FROM items i LEFT JOIN pocs p ON p.id = i.poc_id
			 WHERE i.deleted_at IS NULL AND i.parent_id IS NULL AND i.state <> 'done' AND ${ACCOUNT_EXPR} IS NOT NULL
			   AND (p.id IS NULL OR p.status IN ('active', 'paused', 'finished'))`,
		);
		for (const r of items) {
			const e = entry(r.k.trim());
			if (r.state === 'waiting') e.waiting++;
			else if (r.category === 'followup') e.followups++;
			else if (r.category === 'task') e.tasks++;
			else e.poc_items++;
			if (r.due_date && r.due_date < today()) e.overdue++;
			if (r.due_date && (!e.next_due || r.due_date < e.next_due)) e.next_due = r.due_date;
		}
		for (const p of listPocs()) {
			if (p.company) entry(fold(p.company).trim()).pocs.push(pick(p, ['id', 'kind', 'name', 'color', 'status']));
		}
		const acts = all(
			`SELECT fold(coalesce(nullif(i.company, ''), nullif(par.company, ''), pi.company, pa.company, a.company)) AS k, max(a.occurred_at) AS last,
			        SUM(a.kind = 'touch' AND a.occurred_at >= @since) AS touches
			 FROM activity a LEFT JOIN items i ON i.id = a.item_id LEFT JOIN items par ON par.id = i.parent_id
			 LEFT JOIN pocs pi ON pi.id = i.poc_id LEFT JOIN pocs pa ON pa.id = a.poc_id
			 WHERE a.kind <> 'created' AND (i.id IS NULL OR i.deleted_at IS NULL) GROUP BY k`,
			{ since: addDays(today(), -30) },
		);
		for (const r of acts) {
			if (!r.k || !acc.has(r.k.trim()) && !names.has(r.k.trim())) continue;
			const e = entry(r.k.trim());
			e.last_activity_at = r.last;
			e.touches_30d = r.touches;
		}
		for (const r of all('SELECT key, manual, hubspot_company_id, hubspot_url, country, region, city FROM accounts')) {
			// Las creadas a mano salen aunque no tengan nada; las demás filas solo completan cuentas que ya salen.
			const e = r.manual ? entry(r.key) : acc.get(r.key);
			if (e) Object.assign(e, pick(r, ['hubspot_company_id', 'hubspot_url', 'country', 'region', 'city']), { manual: !!r.manual });
		}
		const locate = accountLocator();
		for (const e of acc.values()) {
			const { location, source } = locate(e.key);
			Object.assign(e, { location, location_source: source, location_label: locationLabel(location) });
		}
		for (const r of all('SELECT key, opened_at FROM account_deals')) {
			const e = acc.get(r.key);
			if (e) Object.assign(e, { deal_open: true, deal_opened_at: r.opened_at });
		}
		const open = (e) => e.followups + e.waiting + e.tasks + e.poc_items;
		return [...acc.values()].sort(
			(a, b) => (open(b) > 0) - (open(a) > 0) || (b.last_activity_at ?? '').localeCompare(a.last_activity_at ?? ''),
		);
	}

	function getAccount(name) {
		const key = fold(name).trim();
		const summary = listAccounts().find((x) => x.key === key);
		if (!summary) throw notFound('La cuenta');
		const p = { key, since: addDays(today(), -30) };
		const cond = `fold(${ACCOUNT_EXPR}) = @key`;
		const open = withSubs(
			all(
				`${ITEM_SELECT} WHERE ${VISIBLE} AND i.parent_id IS NULL AND ${OPEN} AND ${cond}
				 ORDER BY (i.due_date IS NULL), i.due_date, i.sort_order, i.id`,
				p,
			).map(itemOut),
		);
		const done = all(
			`${ITEM_SELECT} WHERE i.deleted_at IS NULL AND i.parent_id IS NULL AND i.state = 'done' AND i.completed_at >= @since AND ${cond}
			 ORDER BY i.completed_at DESC`,
			p,
		).map(itemOut);
		const pocs = listPocs().filter((x) => x.company && fold(x.company).trim() === key);
		const contacts = new Map();
		for (const r of all(
			`SELECT i.contact AS name, COUNT(*) AS n FROM items i LEFT JOIN pocs p ON p.id = i.poc_id
			 WHERE i.deleted_at IS NULL AND i.contact IS NOT NULL AND ${cond} GROUP BY fold(i.contact) ORDER BY n DESC`,
			p,
		)) {
			contacts.set(fold(r.name), { name: r.name, email: null, role: null, poc: null, kind: null, partner: null, tasks: r.n });
		}
		for (const poc of pocs) {
			for (const a of pocContacts(poc.id)) {
				const k = fold(a.name);
				const prev = contacts.get(k);
				contacts.set(k, { name: a.name, email: a.email, role: a.role, poc: poc.name, kind: a.kind, partner: poc.partner, tasks: prev?.tasks ?? 0 });
			}
		}
		// Las subtareas sin empresa propia cuentan para la cuenta de su tarea madre.
		const scope = `(fold(coalesce(nullif(i.company, ''), nullif(par.company, ''), pi.company)) = @key OR fold(pa.company) = @key OR trim(fold(a.company)) = @key)`;
		const activity = all(
			`SELECT a.*, i.title AS item_title, i.parent_id AS item_parent_id, coalesce(pa.name, pi.name) AS poc_name, coalesce(pa.kind, pi.kind) AS poc_kind
			 FROM activity a LEFT JOIN items i ON i.id = a.item_id LEFT JOIN items par ON par.id = i.parent_id
			 LEFT JOIN pocs pi ON pi.id = i.poc_id LEFT JOIN pocs pa ON pa.id = a.poc_id
			 WHERE a.kind <> 'created' AND (i.id IS NULL OR i.deleted_at IS NULL) AND ${scope}
			 ORDER BY a.occurred_at DESC, a.id DESC LIMIT 150`,
			p,
		);
		const replies = activity.filter((a) => a.kind === 'reply');
		return {
			...summary,
			open,
			done,
			pocs,
			partners: partnersMod.forAccount(summary.name),
			contacts: [...contacts.values()],
			activity: activity.map(activityOut),
			stats: {
				touches_30d: activity.filter((a) => a.kind === 'touch' && a.occurred_at >= p.since).length,
				replies_30d: replies.filter((a) => a.occurred_at >= p.since).length,
				avg_response_days: avgResponseDays(replies),
			},
		};
	}

	/** Enlaza (o desenlaza, con valor vacío) una cuenta con su empresa en HubSpot. */
	function setAccountHubspot(name, input) {
		const key = fold(name).trim();
		const summary = listAccounts().find((x) => x.key === key);
		if (!summary) throw notFound('La cuenta');
		const raw = emptyToNull(input);
		if (!raw) {
			// Sin borrar la fila: la cuenta puede tener más datos (su ubicación).
			run('UPDATE accounts SET hubspot_company_id = NULL, hubspot_url = NULL, updated_at = @t WHERE key = @key', { key, t: ts() });
			return { ...summary, hubspot_company_id: null, hubspot_url: null };
		}
		const ref = parseHubspotCompanyRef(raw);
		if (!ref) throw bad('No reconozco ese enlace. Pega el enlace de la empresa en HubSpot o su ID');
		if (ref.portalId && !getSettings().hubspot_portal_id) setSettings({ hubspot_portal_id: ref.portalId });
		const url = ref.url ?? companyUrl(getSettings().hubspot_portal_id, ref.companyId);
		run(
			`INSERT INTO accounts (key, name, hubspot_company_id, hubspot_url, updated_at) VALUES (@key, @name, @id, @url, @t)
			 ON CONFLICT (key) DO UPDATE SET name = excluded.name, hubspot_company_id = excluded.hubspot_company_id,
			   hubspot_url = excluded.hubspot_url, updated_at = excluded.updated_at`,
			{ key, name: summary.name, id: ref.companyId, url, t: ts() },
		);
		return { ...summary, hubspot_company_id: ref.companyId, hubspot_url: url };
	}

	/**
	 * Da de alta una cuenta a mano (para tenerla antes de su primera tarea o PoC). Opcional: su empresa en HubSpot.
	 * Si ya sale en Cuentas (con cualquier forma de escribirla) no se duplica: error 409.
	 */
	function createAccount(input = {}) {
		const name = emptyToNull(input.name)?.slice(0, 120);
		if (!name) throw bad('Ponle nombre a la cuenta');
		const key = fold(name).trim();
		if (accountNames().has(key)) throw new HttpError(409, `${accountNames().get(key)} ya está en Cuentas`);
		run(
			`INSERT INTO accounts (key, name, manual, updated_at) VALUES (@key, @name, 1, @t)
			 ON CONFLICT (key) DO UPDATE SET name = excluded.name, manual = 1, updated_at = excluded.updated_at`,
			{ key, name, t: ts() },
		);
		if (emptyToNull(input.hubspot)) setAccountHubspot(name, input.hubspot);
		return listAccounts().find((x) => x.key === key);
	}

	/**
	 * Quita una cuenta creada a mano. Solo si no tiene nada (tareas, PoCs, notas): las que salen solas no se borran,
	 * se van cuando ya no hay nada con su nombre.
	 */
	function deleteAccount(name) {
		const key = fold(name).trim();
		const row = get('SELECT manual FROM accounts WHERE key = @key', { key });
		if (!row?.manual) throw bad('Solo se pueden quitar las cuentas creadas a mano');
		const used =
			get(
				`SELECT 1 AS x FROM items i LEFT JOIN pocs p ON p.id = i.poc_id WHERE i.deleted_at IS NULL AND trim(fold(${ACCOUNT_EXPR})) = @key
				 UNION ALL SELECT 1 FROM pocs WHERE trim(fold(company)) = @key
				 UNION ALL SELECT 1 FROM activity WHERE trim(fold(company)) = @key LIMIT 1`,
				{ key },
			) != null;
		if (used) throw bad('Esta cuenta ya tiene tareas, PoCs o notas: no se puede quitar');
		run('DELETE FROM accounts WHERE key = @key', { key });
		run('DELETE FROM partner_accounts WHERE account_key = @key', { key });
		run('DELETE FROM account_deals WHERE key = @key', { key });
		return { ok: true };
	}

	/**
	 * Cambia el nombre de una cuenta: en sus tareas, PoCs, RFPs y notas, y en sus datos (HubSpot, ubicación, deal).
	 * Si ya hay otra cuenta con el nombre nuevo, hace falta merge = true y las dos quedan en una (los datos de la
	 * de destino ganan; los que le falten se toman de la renombrada).
	 */
	function renameAccount(name, input = {}) {
		const key = fold(name).trim();
		const names = accountNames();
		if (!names.has(key)) throw notFound('La cuenta');
		const next = emptyToNull(input.name)?.slice(0, 120);
		if (!next) throw bad('Ponle nombre a la cuenta');
		const nextKey = fold(next).trim();
		const merging = nextKey !== key && names.has(nextKey);
		if (merging && !input.merge) throw new HttpError(409, `Ya hay una cuenta que se llama ${names.get(nextKey)}`);
		const finalName = merging ? names.get(nextKey) : next;
		const p = { key, name: finalName, nextKey, t: ts() };
		db.transaction(() => {
			run(`UPDATE items SET company = @name WHERE company IS NOT NULL AND trim(fold(company)) = @key`, p);
			run(`UPDATE pocs SET company = @name WHERE company IS NOT NULL AND trim(fold(company)) = @key`, p);
			run(`UPDATE activity SET company = @name WHERE company IS NOT NULL AND trim(fold(company)) = @key`, p);
			const from = get('SELECT * FROM accounts WHERE key = @key', p);
			const to = nextKey !== key ? get('SELECT * FROM accounts WHERE key = @nextKey', p) : null;
			if (from && to) {
				const fill = (k) => to[k] ?? from[k];
				run(
					`UPDATE accounts SET hubspot_company_id = @hid, hubspot_url = @hurl, country = @country, region = @region, city = @city,
					   manual = @manual, updated_at = @t WHERE key = @nextKey`,
					{
						...p,
						hid: fill('hubspot_company_id'),
						hurl: fill('hubspot_url'),
						country: fill('country'),
						region: to.country ? to.region : from.region,
						city: to.country || to.city ? to.city : from.city,
						manual: to.manual || from.manual ? 1 : 0,
					},
				);
				run('DELETE FROM accounts WHERE key = @key', p);
			} else if (from) {
				run('UPDATE accounts SET key = @nextKey, name = @name, updated_at = @t WHERE key = @key', p);
			}
			if (to && !from) run('UPDATE accounts SET name = @name WHERE key = @nextKey', p);
			if (nextKey !== key) {
				run('UPDATE OR IGNORE partner_accounts SET account_key = @nextKey, account_name = @name WHERE account_key = @key', p);
				run('DELETE FROM partner_accounts WHERE account_key = @key', p);
			}
			run('UPDATE partner_accounts SET account_name = @name WHERE account_key = @nextKey', p);
			const deal = get('SELECT * FROM account_deals WHERE key = @key', p);
			const dealTo = nextKey !== key ? get('SELECT * FROM account_deals WHERE key = @nextKey', p) : null;
			if (deal && dealTo) {
				run('UPDATE account_deals SET opened_at = min(opened_at, @o) WHERE key = @nextKey', { ...p, o: deal.opened_at });
				run('DELETE FROM account_deals WHERE key = @key', p);
			} else if (deal) {
				run('UPDATE account_deals SET key = @nextKey, name = @name WHERE key = @key', p);
			}
		})();
		return listAccounts().find((x) => x.key === nextKey);
	}

	// ── Ubicación y festivos ───────────────────────────────────────────────────

	/**
	 * Ubicación de cada cuenta para sus festivos: la que se le puso; si no tiene, el país de la PoC por la que se
	 * pregunta (preferCountry) o el más usado en sus PoCs; si no, España (solo nacionales).
	 * Devuelve una función (key, preferCountry?) → { location, source: 'account' | 'poc' | 'default' }.
	 */
	function accountLocator() {
		const own = new Map(
			all(`SELECT key, country, region, city FROM accounts WHERE country IS NOT NULL OR city IS NOT NULL`).map((r) => [r.key, r]),
		);
		const pocCountry = new Map();
		for (const r of all(
			`SELECT trim(fold(company)) AS k, country, COUNT(*) AS n FROM pocs
			 WHERE company IS NOT NULL AND trim(company) <> '' AND country IS NOT NULL
			 GROUP BY k, country ORDER BY n DESC, max(updated_at) DESC`,
		)) {
			if (!pocCountry.has(r.k)) pocCountry.set(r.k, r.country);
		}
		return (key, preferCountry = null) => {
			const o = key ? own.get(key) : null;
			if (o) return { location: normalizeLocation(o), source: 'account' };
			const c = preferCountry ?? (key ? pocCountry.get(key) : null);
			if (c) return { location: normalizeLocation({ country: c }), source: 'poc' };
			return { location: normalizeLocation({ country: 'ES' }), source: 'default' };
		};
	}

	/** Valida una ubicación ({ country, region, city }): null si viene vacía. Infiere la región de una ciudad conocida. */
	function cleanLocation(input) {
		let country = emptyToNull(input?.country)?.toUpperCase() ?? null;
		let region = emptyToNull(input?.region);
		const city = emptyToNull(input?.city)?.slice(0, 80) ?? null;
		if (country && !isCountry(country)) throw bad('País no válido');
		if (region && !country) throw bad('Elige primero el país');
		if (region && !isValidRegion(country, region)) throw bad('Esa región no es de ese país');
		if (!country && !city) return null;
		({ country, region } = normalizeLocation({ country, region, city }));
		return { country, region: region ?? null, city };
	}

	/** Tu ubicación (Ajustes), normalizada, o null. */
	function myLocation(s = getSettings()) {
		return s.my_location ? normalizeLocation(s.my_location) : null;
	}

	/**
	 * El calendario de una cuenta junto con el tuyo: un día es libre si lo es para ella o para ti. holidaysBetween da
	 * los festivos que caen entre semana, uno por día ({ date, name, place }, y mine: true si es solo tuyo).
	 */
	function sharedCalendar(location, s = getSettings()) {
		const acc = calendarFor(location, s.custom_holidays);
		const me = myLocation(s);
		const mine = me ? calendarFor(me, s.custom_holidays) : null;
		return {
			isOff: (d) => acc.isOff(d) || !!mine?.isHoliday(d),
			holidaysBetween(a, b) {
				const seen = new Set();
				const out = [];
				for (const [cal, isMine] of [[acc, false], [mine, true]]) {
					if (!cal) continue;
					for (const h of cal.holidaysBetween(a, b)) {
						if (isWeekend(h.date) || seen.has(h.date)) continue;
						seen.add(h.date);
						out.push({ ...pick(h, ['date', 'name', 'place']), ...(isMine && { mine: true }) });
					}
				}
				return out.sort((x, y) => x.date.localeCompare(y.date));
			},
		};
	}

	/** Días laborables de `since` a `t` (para la cuenta y para ti) y los festivos (entre semana) que se han saltado. */
	function workdaysSince(since, t, location, s) {
		const cal = sharedCalendar(location, s);
		return { days: businessDaysBetween(since, t, cal.isOff), holidays: cal.holidaysBetween(addDays(since, 1), t) };
	}

	/** El primer día desde `d` (incluido) que no es fin de semana ni festivo en ese calendario. */
	function skipDaysOff(d, cal) {
		let out = d;
		for (let i = 0; i < 30 && cal.isOff(out); i++) out = addDays(out, 1);
		return out;
	}

	/** La cuenta de una tarea (la suya, la de su PoC o la de su tarea madre) y el país de la PoC. */
	function itemPlace(id) {
		return get(
			`SELECT trim(fold(coalesce(nullif(i.company, ''), p.company, nullif(par.company, ''), pp.company))) AS k,
			        coalesce(p.country, pp.country) AS country
			 FROM items i LEFT JOIN items par ON par.id = i.parent_id
			 LEFT JOIN pocs p ON p.id = i.poc_id LEFT JOIN pocs pp ON pp.id = par.poc_id
			 WHERE i.id = @id`,
			{ id },
		);
	}

	/** Calendario (la cuenta y tú) de una tarea. */
	function itemCalendar(id, s = getSettings()) {
		const place = itemPlace(id);
		const { location } = accountLocator()(place?.k || null, place?.country ?? null);
		return { location, cal: sharedCalendar(location, s) };
	}

	/**
	 * Días libres de los próximos `span` días para una tarea (para que el formulario de toque proponga fechas que no
	 * caigan en festivo): { location_label, my_location_label, holidays: [{ date, name, place, mine? }] }.
	 */
	function itemDaysOff(id, span = 60) {
		requireItem(id);
		const s = getSettings();
		const { location, cal } = itemCalendar(id, s);
		const me = myLocation(s);
		const t = today();
		return {
			location_label: locationLabel(location),
			my_location_label: me ? locationLabel(me) : null,
			holidays: cal.holidaysBetween(t, addDays(t, Math.max(1, Math.min(180, Number(span) || 60)))),
		};
	}

	/** ¿Es `d` día libre para ti? { off, reason }: reason = «sábado», «domingo» o el nombre de tu festivo. */
	function myDayOff(d = today()) {
		if (isWeekend(d)) return { off: true, reason: parseDate(d).getDay() === 6 ? 'sábado' : 'domingo' };
		const s = getSettings();
		const me = myLocation(s);
		const h = me ? calendarFor(me, s.custom_holidays).holidaysBetween(d, d)[0] : null;
		return h ? { off: true, reason: h.name } : { off: false, reason: null };
	}

	/** Pone (o quita, todo vacío) la ubicación de una cuenta: país ISO-2, región (código) y ciudad. */
	function setAccountLocation(name, input) {
		const key = fold(name).trim();
		const summary = listAccounts().find((x) => x.key === key);
		if (!summary) throw notFound('La cuenta');
		const { country = null, region = null, city = null } = cleanLocation(input) ?? {};
		run(
			`INSERT INTO accounts (key, name, country, region, city, updated_at) VALUES (@key, @name, @country, @region, @city, @t)
			 ON CONFLICT (key) DO UPDATE SET name = excluded.name, country = excluded.country, region = excluded.region,
			   city = excluded.city, updated_at = excluded.updated_at`,
			{ key, name: summary.name, country, region, city, t: ts() },
		);
		return listAccounts().find((x) => x.key === key);
	}

	/**
	 * Junta los festivos de un periodo donde están las cuentas vivas (deal abierto, PoC o RFP en curso, o tareas
	 * abiertas) y donde estás tú: el mismo festivo de varios sitios sale una vez (también si cada país lo llama
	 * distinto: «Natividad del Señor», «Dia de Natal» y «Navidad» salen juntos como «Navidad»).
	 * Cada uno: { date, name, places: [{ label, scope }], accounts, mine } (mine = también es festivo para ti).
	 */
	function holidayCollector() {
		const s = getSettings();
		const live = listAccounts().filter(
			(a) => a.deal_open || a.followups + a.waiting + a.tasks + a.poc_items > 0 || a.pocs.some((p) => isOpenPoc(p)),
		);
		const groups = new Map();
		const group = (l) => {
			const k = `${l.country}|${l.region ?? ''}|${fold(l.city)}`;
			if (!groups.has(k)) groups.set(k, { location: l, accounts: [], mine: false });
			return groups.get(k);
		};
		for (const a of live) group(a.location).accounts.push(a.name);
		const me = myLocation(s);
		if (me) group(me).mine = true;
		if (!groups.size) group(normalizeLocation({ country: 'ES' }));
		const SCOPE_ORDER = { national: 0, regional: 1, local: 2 };
		const collect = (from, to) => {
			const merged = new Map();
			for (const g of groups.values()) {
				for (const h of calendarFor(g.location, s.custom_holidays).holidaysBetween(from, to)) {
					const common = commonHolidayName(h.name);
					const k = `${h.date}|${common ?? fold(h.name)}`;
					if (!merged.has(k)) merged.set(k, { date: h.date, common, names: new Set(), places: new Map(), accounts: new Set(), mine: false });
					const m = merged.get(k);
					m.names.add(h.name);
					m.places.set(h.place, h.scope);
					for (const n of g.accounts) m.accounts.add(n);
					if (g.mine) m.mine = true;
				}
			}
			return [...merged.values()]
				.map((m) => ({
					date: m.date,
					name: m.names.size === 1 ? [...m.names][0] : m.common,
					places: [...m.places]
						.map(([label, scope]) => ({ label, scope }))
						.sort((a, b) => SCOPE_ORDER[a.scope] - SCOPE_ORDER[b.scope] || a.label.localeCompare(b.label, 'es')),
					accounts: [...m.accounts].sort((a, b) => a.localeCompare(b, 'es')),
					mine: m.mine,
				}))
				.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name, 'es'));
		};
		return { collect, live, me };
	}

	/**
	 * Festivos de los próximos `span` días (hoy incluido) donde están las cuentas vivas y tú, para la columna de
	 * Inicio. Si no hay ninguno, `next` es el siguiente.
	 */
	function upcomingHolidays(span = 7) {
		const t = today();
		const end = addDays(t, Math.max(1, Math.min(60, Number(span) || 7)) - 1);
		const { collect, live, me } = holidayCollector();
		const items = collect(t, end);
		const later = items.length ? [] : collect(addDays(end, 1), addDays(t, 180));
		const next = later.length ? later.filter((h) => h.date === later[0].date) : [];
		return {
			from: t,
			to: end,
			items,
			next,
			accounts: live.length,
			unlocated: live.filter((a) => a.location_source !== 'account').length,
			my_location_label: me ? locationLabel(me) : null,
		};
	}

	/**
	 * Para el resumen diario: los festivos de tus cuentas que caen entre semana desde hoy hasta tu siguiente día
	 * laborable (en viernes, hasta el lunes), para saber quién no va a responder.
	 */
	function holidayHeadsUp() {
		const t = today();
		const s = getSettings();
		const me = myLocation(s);
		const mine = me ? calendarFor(me, s.custom_holidays) : null;
		let end = addDays(t, 1);
		for (let i = 0; i < 14 && (isWeekend(end) || mine?.isHoliday(end)); i++) end = addDays(end, 1);
		return holidayCollector()
			.collect(t, end)
			.filter((h) => !isWeekend(h.date) && h.accounts.length);
	}

	// ── Deals abiertos ─────────────────────────────────────────────────────────

	/**
	 * Lo que ya tiene el próximo paso puesto: cuentas (y PoCs) con alguna tarea o follow-up abierto con fecha, sea
	 * para cuando sea, incluidas las de sus PoCs y las subtareas. No cuentan las de una PoC pausada, ganada o perdida
	 * (no salen en ningún sitio). Una cuenta así no avisa de «sin movimiento»: la tarea ya saldrá en Inicio en su día.
	 */
	function scheduledWork() {
		const rows = all(
			`SELECT DISTINCT trim(fold(coalesce(nullif(i.company, ''), p.company, nullif(par.company, ''), pp.company))) AS k,
			        coalesce(i.poc_id, par.poc_id) AS poc_id
			 FROM items i LEFT JOIN items par ON par.id = i.parent_id
			 LEFT JOIN pocs p ON p.id = i.poc_id LEFT JOIN pocs pp ON pp.id = par.poc_id
			 WHERE ${VISIBLE} AND ${OPEN} AND i.due_date IS NOT NULL
			   AND (coalesce(p.id, pp.id) IS NULL OR coalesce(p.status, pp.status) IN ('active', 'finished'))`,
		);
		return {
			accounts: new Set(rows.map((r) => r.k).filter(Boolean)),
			pocs: new Set(rows.map((r) => r.poc_id).filter((x) => x != null)),
		};
	}

	/** Marca (o desmarca) que hay un deal abierto con la cuenta de `name`. Volver a marcarlo no reinicia la fecha. */
	function setAccountDeal(name, open) {
		const key = fold(name).trim();
		if (!key) throw bad('Falta la empresa');
		if (open) {
			run(
				`INSERT INTO account_deals (key, name, opened_at) VALUES (@key, @name, @t)
				 ON CONFLICT (key) DO UPDATE SET name = excluded.name`,
				{ key, name: accountNames().get(key) ?? String(name).trim(), t: ts() },
			);
		} else {
			run('DELETE FROM account_deals WHERE key = @key', { key });
		}
		const row = get('SELECT * FROM account_deals WHERE key = @key', { key });
		return { key, deal_open: !!row, deal_opened_at: row?.opened_at ?? null };
	}

	/**
	 * Cuentas con deal abierto que llevan deal_stale_days (Ajustes) días laborables o más (sin fines de semana ni los
	 * festivos de su ubicación, que se devuelven en `holidays`) sin nada nuevo en la cuenta: ni tarea o
	 * follow-up creado, ni toque, respuesta, nota o completada, en sus tareas, sus PoCs o sus notas sueltas.
	 * Reprogramar no cuenta; pausar, reanudar, finalizar o cerrar una PoC de la cuenta sí. Cuenta desde que se marcó
	 * el deal, si es posterior; las silenciadas no salen hasta la fecha elegida. Con 0 días, no avisa.
	 * Para no avisar dos veces de lo mismo, mientras la cuenta tiene una PoC (o RFP) en curso ya empezada, y ese tipo
	 * avisa (días > 0 en Ajustes), el aviso es el de la PoC y no el del deal. Si la PoC está en pausa, finalizada o
	 * cerrada, vuelve el del deal. Tampoco avisa la cuenta que ya tiene una tarea o follow-up abierto con fecha.
	 */
	function staleDeals() {
		const t = today();
		const s = getSettings();
		const limit = s.deal_stale_days;
		if (!(limit > 0)) return [];
		const deals = all('SELECT key, name, opened_at, snoozed_until FROM account_deals');
		if (!deals.length) return [];
		const pocKinds = POC_KINDS.filter((k) => s[`${k}_stale_days`] > 0);
		const coveredByPoc = new Set(
			pocKinds.length
				? all(
						`SELECT DISTINCT trim(fold(company)) AS k FROM pocs
						 WHERE status = 'active' AND company IS NOT NULL AND trim(company) <> ''
						   AND (start_date IS NULL OR start_date <= @t) AND kind IN (${pocKinds.map((k) => `'${k}'`).join(', ')})`,
						{ t },
					).map((r) => r.k)
				: [],
		);
		const last = new Map(
			all(
				`SELECT trim(fold(coalesce(nullif(i.company, ''), pi.company, nullif(par.company, ''), pa.company, a.company))) AS k,
				        max(a.occurred_at) AS last
				 FROM activity a LEFT JOIN items i ON i.id = a.item_id LEFT JOIN items par ON par.id = i.parent_id
				 LEFT JOIN pocs pi ON pi.id = i.poc_id LEFT JOIN pocs pa ON pa.id = a.poc_id
				 WHERE a.kind IN ('created', 'touch', 'reply', 'note', 'done', 'paused', 'resumed', 'finished', 'won', 'lost')
				   AND (i.id IS NULL OR i.deleted_at IS NULL)
				 GROUP BY k`,
			).map((r) => [r.k, r.last]),
		);
		const names = accountNames();
		const scheduled = scheduledWork().accounts;
		const locate = accountLocator();
		const me = myLocation(s);
		return deals
			.filter((d) => !(d.snoozed_until && d.snoozed_until > t) && !coveredByPoc.has(d.key) && !scheduled.has(d.key))
			.map((d) => {
				const lastChange = last.get(d.key) ?? null;
				const since = [lastChange, d.opened_at].filter(Boolean).map((x) => x.slice(0, 10)).sort().at(-1);
				const { location } = locate(d.key);
				return {
					key: d.key,
					name: names.get(d.key) ?? d.name,
					opened_at: d.opened_at,
					last_change_at: lastChange,
					since,
					...workdaysSince(since, t, location, s),
					calendar_days: daysBetween(since, t),
					location_label: locationLabel(location),
					my_location_label: me ? locationLabel(me) : null,
				};
			})
			.filter((d) => d.days >= limit)
			.sort((a, b) => b.days - a.days || a.name.localeCompare(b.name));
	}

	/** Silencia el aviso de un deal sin movimiento hasta `until` (o lo reactiva, con null). */
	function snoozeStaleDeal(name, until) {
		const key = fold(name).trim();
		if (!get('SELECT 1 AS x FROM account_deals WHERE key = @key', { key })) throw notFound('El deal');
		const u = emptyToNull(until);
		if (u && !isValidDate(u)) throw bad('Fecha no válida');
		run('UPDATE account_deals SET snoozed_until = @u WHERE key = @key', { key, u });
		return { key, snoozed_until: u };
	}

	// ── Estadísticas ───────────────────────────────────────────────────────────
	// Delegado a server/stats.js (statsMod.stats).

	// ── Mantenimiento y avisos ─────────────────────────────────────────────────

	/** Reanuda las PoCs cuya pausa ha terminado. Devuelve cuántas. */
	// ── PoCs sin movimiento ────────────────────────────────────────────────────

	/**
	 * PoCs y RFPs activas que llevan los días laborables de Ajustes (poc_stale_days / rfp_stale_days) o más (sin fines
	 * de semana ni los festivos de la ubicación de su cuenta, o de su país) sin nada nuevo:
	 * ni tarea o follow-up creado, ni toque, respuesta, nota o completada, en la PoC o en su cuenta. Reprogramar
	 * no cuenta. Cuenta desde que se creó (o desde su fecha de inicio, si es posterior); las silenciadas no salen
	 * hasta la fecha elegida. Con 0 días, ese tipo no avisa. Tampoco avisa la que tiene (ella o su cuenta) una tarea o
	 * follow-up abierto con fecha.
	 */
	function stalePocs() {
		const t = today();
		const s = getSettings();
		const limit = { poc: s.poc_stale_days, rfp: s.rfp_stale_days };
		const kinds = POC_KINDS.filter((k) => limit[k] > 0);
		if (!kinds.length) return [];
		const sameAccount = (expr) => `(p.company IS NOT NULL AND trim(fold(${expr})) = trim(fold(p.company)))`;
		const rows = all(
			`SELECT p.id, p.kind, p.name, p.color, p.company, p.country, p.status, p.submitted_at, p.award_date, p.created_at, p.start_date, p.stale_snoozed_until,
			   (SELECT max(a.occurred_at) FROM activity a LEFT JOIN items i ON i.id = a.item_id
			    WHERE a.kind IN ('created', 'touch', 'reply', 'note', 'done', 'resumed', 'blocked', 'unblocked')
			      AND (i.id IS NULL OR i.deleted_at IS NULL)
			      AND (a.poc_id = p.id OR i.poc_id = p.id
			           OR (i.id IS NOT NULL AND i.poc_id IS NULL AND ${sameAccount('i.company')})
			           OR (a.item_id IS NULL AND a.poc_id IS NULL AND ${sameAccount('a.company')}))) AS last_change_at
			 FROM pocs p WHERE p.status = 'active' AND p.kind IN (${kinds.map((k) => `'${k}'`).join(', ')})`,
		);
		const scheduled = scheduledWork();
		const locate = accountLocator();
		const me = myLocation(s);
		return rows
			.filter((r) => !(r.start_date && r.start_date > t) && !(r.stale_snoozed_until && r.stale_snoozed_until > t))
			// La que tiene la adjudicación pasada ya sale en «Decisiones pendientes».
			.filter((r) => !awardOverdue(r, t))
			.filter((r) => !scheduled.pocs.has(r.id) && !(r.company && scheduled.accounts.has(fold(r.company).trim())))
			.map((r) => {
				const since = [r.last_change_at, r.created_at, r.start_date].filter(Boolean).map((x) => x.slice(0, 10)).sort().at(-1);
				const { location } = locate(r.company ? fold(r.company).trim() : null, r.country);
				return {
					id: r.id,
					kind: r.kind,
					name: r.name,
					color: r.color,
					company: r.company,
					last_change_at: r.last_change_at,
					since,
					...workdaysSince(since, t, location, s),
					calendar_days: daysBetween(since, t),
					location_label: locationLabel(location),
					my_location_label: me ? locationLabel(me) : null,
				};
			})
			.filter((r) => r.days >= limit[r.kind])
			.sort((a, b) => b.days - a.days || a.name.localeCompare(b.name));
	}

	// ── RFPs con entrega próxima ───────────────────────────────────────────────

	/**
	 * Fechas límite de las RFPs en preparación (sin presentar): el límite de preguntas de hoy a RFP_DAYS días y
	 * la entrega hasta RFP_DAYS días, incluidas las ya vencidas, que siguen saliendo hasta que se presente o se cierre.
	 */
	function rfpDeadlines() {
		const t = today();
		const horizon = addDays(t, RFP_DAYS);
		const rows = all(
			`SELECT id, name, color, company, questions_deadline, submission_deadline FROM pocs
			 WHERE kind = 'rfp' AND status = 'active' AND submitted_at IS NULL`,
		);
		const out = [];
		for (const r of rows) {
			const base = { id: r.id, name: r.name, color: r.color, company: r.company };
			if (r.questions_deadline && r.questions_deadline >= t && r.questions_deadline <= horizon) {
				out.push({ ...base, what: 'questions', date: r.questions_deadline, days: daysBetween(t, r.questions_deadline) });
			}
			if (r.submission_deadline && r.submission_deadline <= horizon) {
				out.push({ ...base, what: 'submission', date: r.submission_deadline, days: daysBetween(t, r.submission_deadline) });
			}
		}
		return out.sort((a, b) => a.date.localeCompare(b.date) || (a.what === 'questions' ? -1 : 1) || a.name.localeCompare(b.name));
	}

	// ── Decisiones pendientes ──────────────────────────────────────────────────

	const awardOverdue = (r, t) => r.kind === 'rfp' && r.status === 'active' && !!r.submitted_at && !!r.award_date && r.award_date < t;

	/**
	 * Lo que ya debería estar decidido: PoCs finalizadas hace los días laborables de Ajustes (poc_stale_days; con 0 no
	 * avisa) o más, y RFPs presentadas cuya adjudicación prevista ya ha pasado. Como en las que no se mueven, no sale lo
	 * silenciado ni lo que ya tiene (ella o su cuenta) una tarea o follow-up abierto con fecha.
	 */
	function pendingDecisions() {
		const t = today();
		const s = getSettings();
		const scheduled = scheduledWork();
		const locate = accountLocator();
		return all(
			`SELECT id, kind, name, color, company, country, status, finished_at, submitted_at, award_date, stale_snoozed_until FROM pocs
			 WHERE (kind = 'poc' AND status = 'finished') OR (kind = 'rfp' AND status = 'active')`,
		)
			.filter((r) => r.kind === 'poc' || awardOverdue(r, t))
			.filter((r) => !(r.stale_snoozed_until && r.stale_snoozed_until > t))
			.filter((r) => !scheduled.pocs.has(r.id) && !(r.company && scheduled.accounts.has(fold(r.company).trim())))
			.map((r) => {
				const since = r.kind === 'poc' ? r.finished_at?.slice(0, 10) : r.award_date;
				if (!since) return null;
				const { location } = locate(r.company ? fold(r.company).trim() : null, r.country);
				if (r.kind === 'poc' && (!(s.poc_stale_days > 0) || workdaysSince(since, t, location, s).days < s.poc_stale_days)) return null;
				return { id: r.id, kind: r.kind, name: r.name, color: r.color, company: r.company, since, days: daysBetween(since, t) };
			})
			.filter(Boolean)
			.sort((a, b) => b.days - a.days || a.name.localeCompare(b.name));
	}

	/** Silencia el aviso de una PoC sin movimiento hasta `until` (o lo reactiva, con null). */
	function snoozeStalePoc(id, until) {
		requirePoc(id);
		const u = emptyToNull(until);
		if (u && !isValidDate(u)) throw bad('Fecha no válida');
		updateRow('pocs', id, { stale_snoozed_until: u });
		return { id, stale_snoozed_until: u };
	}

	function housekeeping() {
		const due = all(`SELECT id FROM pocs WHERE status = 'paused' AND paused_until IS NOT NULL AND paused_until <= @today`, {
			today: today(),
		});
		for (const { id } of due) setPocStatus(id, { status: 'active', body: 'Fin de la pausa' });
		return due.length;
	}

	function dueReminders() {
		return all(
			`${ITEM_SELECT} WHERE i.remind_at IS NOT NULL AND i.remind_at <= @now AND i.notified_at IS NULL
			 AND ${VISIBLE} AND ${OPEN} ORDER BY i.remind_at`,
			{ now: ts() },
		).map(itemOut);
	}

	function markNotified(id) {
		updateRow('items', id, { notified_at: ts() });
	}

	return {
		today,
		getSettings,
		setSettings,
		listItems,
		getItem,
		createItem,
		updateItem,
		completeItem,
		reopenItem,
		touchItem,
		replyItem,
		addNote,
		deleteActivity,
		deleteItem,
		restoreItem,
		purgeItem,
		emptyTrash,
		reorderItems,
		counts,
		listPocs,
		getPoc,
		pocKind,
		createPoc,
		updatePoc,
		setPocStatus,
		setOutcome,
		deletePoc,
		addPocAdmin,
		updatePocAdmin,
		deletePocAdmin,
		listAccounts,
		getAccount,
		setAccountHubspot,
		setAccountDeal,
		setAccountLocation,
		createAccount,
		deleteAccount,
		renameAccount,
		listPartners: partnersMod.list,
		getPartner: partnersMod.get,
		createPartner: partnersMod.create,
		updatePartner: partnersMod.update,
		deletePartner: partnersMod.remove,
		partnerKeyOf: partnersMod.keyOf,
		linkPartnerAccount: partnersMod.linkAccount,
		unlinkPartnerAccount: partnersMod.unlinkAccount,
		itemDaysOff,
		myDayOff,
		holidayHeadsUp,
		upcomingHolidays,
		staleDeals,
		snoozeStaleDeal,
		stats: (weeks, region) => ({
			...statsMod.stats(weeks, region),
			partners: partnersMod.stats(region === 'iberia' || region === 'latam' ? region : null, statsMod.periodStart(weeks)),
		}),
		applyHubspotDeal,
		listWeeks,
		getWeek,
		search,
		searchItems,
		suggestions,
		housekeeping,
		stalePocs,
		snoozeStalePoc,
		rfpDeadlines,
		pendingDecisions,
		dueReminders,
		markNotified,
		addBlocker: blockers.add,
		updateBlocker: blockers.update,
		resolveBlocker: blockers.resolve,
		deleteBlocker: blockers.remove,
		getPlan: plans.get,
		importPlan: plans.importPlan,
		deletePlan: plans.remove,
		updatePrereq: plans.updatePrereq,
		updateKpi: plans.updateKpi,
		updatePlanEvent: plans.updateEvent,
		pocPlanAlerts: plans.alerts,
		agenda: agendaMod.agenda,
	};
}
