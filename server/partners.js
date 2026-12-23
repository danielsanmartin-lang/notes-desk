// Partners: los guardados en la base local (tabla partners) y los que salen solos del campo partner de las PoCs y
// RFPs. Un partner guardado recoge también las PoCs que lo escriben de otra forma (sus alias o su valor en HubSpot).
// Las tareas y notas se asocian a un partner solo con nombrarlo (su nombre, un alias o su valor de HubSpot), sin campo
// propio, igual que la empresa de una tarea sale de su texto. Sus cuentas: las de sus PoCs, las de lo que lo menciona y
// las puestas a mano. Los nombres de los partners viven solo en la base local, nunca en el código.

import { isOpenPoc, regionOf, sumByCurrency } from '../shared/pocs.js';
import { inPeriod } from './stats.js';

const MAX_ALIASES = 20;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const NOT_WORD = '[^\\p{L}\\p{N}]';

export function createPartners({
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
}) {
	const get = (sql, params = {}) => db.prepare(sql).get(params);
	const all = (sql, params = {}) => db.prepare(sql).all(params);
	const run = (sql, params = {}) => db.prepare(sql).run(params);

	const norm = (s) => fold(s).replace(/\s+/g, ' ').trim();
	const aliasList = (row) => (row.aliases ? row.aliases.split('\n').filter(Boolean) : []);

	/** Alias o lista de alias (array o texto, uno por línea o separados por comas) → texto limpio para guardar. */
	function cleanAliases(v, name) {
		const list = (Array.isArray(v) ? v : String(v ?? '').split(/[\n,]/)).map((s) => String(s).trim().slice(0, 120)).filter(Boolean);
		const seen = new Set([norm(name)]);
		const out = [];
		for (const a of list) {
			if (seen.has(norm(a))) continue;
			seen.add(norm(a));
			out.push(a);
		}
		return out.slice(0, MAX_ALIASES).join('\n') || null;
	}

	const savedRows = () => all('SELECT * FROM partners ORDER BY name');

	/** Texto (nombre, alias o valor de HubSpot) → clave del partner guardado; si no hay ninguno, su propia clave. */
	function matcher(rows = savedRows()) {
		const map = new Map();
		for (const r of rows) {
			for (const s of [r.hubspot_value, ...aliasList(r)]) if (s && !map.has(norm(s))) map.set(norm(s), r.key);
		}
		for (const r of rows) map.set(norm(r.name), r.key); // el nombre gana a un alias igual de otro
		return (text) => {
			const k = norm(text);
			return k ? (map.get(k) ?? k) : null;
		};
	}

	const keyOf = (text) => matcher()(text);

	/** Formas de nombrar a un partner: su nombre, sus alias, su valor de HubSpot y cada parte de este («A / B»). */
	function termsOf(entry) {
		const out = [entry.name, ...entry.aliases];
		if (entry.hubspot_value) out.push(entry.hubspot_value, ...entry.hubspot_value.split(/\s+\/\s+/));
		return [...new Set(out.map(norm).filter((t) => t.length >= 2))].sort((a, b) => b.length - a.length);
	}

	const termRegex = (terms) =>
		terms.length ? new RegExp(`(?:^|${NOT_WORD})(?:${terms.map(escapeRe).join('|')})(?:$|${NOT_WORD})`, 'u') : null;

	/**
	 * Lo que menciona a cada partner: tareas (título, notas o contacto) y entradas del historial (notas, toques,
	 * respuestas), con la cuenta de cada una. → Map(key → { items: Set, activity: Set, accounts: Map(key → nombre) }).
	 */
	function scanMentions(entries) {
		const res = new Map();
		const tests = entries.map((e) => [e.key, termRegex(termsOf(e))]).filter(([, re]) => re);
		if (!tests.length) return res;
		const hit = (key, kind, id, acc) => {
			if (!res.has(key)) res.set(key, { items: new Set(), activity: new Set(), accounts: new Map() });
			const r = res.get(key);
			r[kind].add(id);
			if (acc && norm(acc)) r.accounts.set(norm(acc), acc.trim());
		};
		const items = all(
			`SELECT i.id, i.title, i.notes, i.contact, coalesce(nullif(i.company, ''), p.company) AS acc
			 FROM items i LEFT JOIN pocs p ON p.id = i.poc_id WHERE i.deleted_at IS NULL`,
		);
		for (const i of items) {
			const text = norm(`${i.title ?? ''} \n ${i.notes ?? ''} \n ${i.contact ?? ''}`);
			for (const [key, re] of tests) if (re.test(text)) hit(key, 'items', i.id, i.acc);
		}
		const acts = all(
			`SELECT a.id, a.body, coalesce(a.company, nullif(i.company, ''), pi.company, pa.company) AS acc
			 FROM activity a LEFT JOIN items i ON i.id = a.item_id LEFT JOIN pocs pi ON pi.id = i.poc_id LEFT JOIN pocs pa ON pa.id = a.poc_id
			 WHERE a.body IS NOT NULL AND (i.id IS NULL OR i.deleted_at IS NULL)`,
		);
		for (const a of acts) {
			const text = norm(a.body);
			for (const [key, re] of tests) if (re.test(text)) hit(key, 'activity', a.id, a.acc);
		}
		return res;
	}

	const manualLinks = () => {
		const m = new Map();
		for (const r of all('SELECT * FROM partner_accounts ORDER BY account_name')) {
			if (!m.has(r.partner_key)) m.set(r.partner_key, []);
			m.get(r.partner_key).push(r);
		}
		return m;
	};

	function summarize(entry, mentions, links = []) {
		const pocs = entry.pocs;
		const open = pocs.filter(isOpenPoc);
		const waiting = open.map((p) => p.partner_waiting_since).filter(Boolean).sort();
		const last = pocs.map((p) => p.last_activity_at).filter(Boolean).sort();
		const accounts = new Map();
		const via = (name, how) => {
			const k = norm(name);
			if (!k) return;
			if (!accounts.has(k)) accounts.set(k, { key: k, name: name.trim(), via: [] });
			if (!accounts.get(k).via.includes(how)) accounts.get(k).via.push(how);
		};
		for (const p of pocs) if (p.company) via(p.company, 'poc');
		for (const l of links) via(l.account_name, 'manual');
		for (const name of mentions?.accounts.values() ?? []) via(name, 'mention');
		return {
			...entry,
			pocs: pocs.map((p) => ({ id: p.id, kind: p.kind, name: p.name, color: p.color, status: p.status, company: p.company })),
			accounts: [...accounts.values()].sort((a, b) => a.name.localeCompare(b.name, 'es')),
			mentions: { items: mentions?.items.size ?? 0, notes: mentions?.activity.size ?? 0 },
			open_pocs: open.filter((p) => p.kind === 'poc').length,
			open_rfps: open.filter((p) => p.kind === 'rfp').length,
			won: pocs.filter((p) => p.status === 'won').length,
			lost: pocs.filter((p) => p.status === 'lost').length,
			waiting_since: waiting[0] ?? null,
			last_activity_at: last.at(-1) ?? null,
		};
	}

	/** Partners guardados y los que salen de las PoCs, cada uno con sus PoCs (sin resumir). */
	function entries() {
		const rows = savedRows();
		const keyFor = matcher(rows);
		const map = new Map();
		for (const r of rows) {
			map.set(r.key, {
				key: r.key,
				name: r.name,
				saved: true,
				aliases: aliasList(r),
				hubspot_value: r.hubspot_value,
				hubspot_company_id: r.hubspot_company_id,
				hubspot_url: r.hubspot_url,
				website: r.website,
				notes: r.notes,
				pocs: [],
			});
		}
		const spellings = new Map(); // partners sin guardar: forma de escribirlo más usada
		for (const p of listPocs()) {
			const k = keyFor(p.partner);
			if (!k) continue;
			if (!map.has(k)) {
				map.set(k, {
					key: k,
					name: p.partner.trim(),
					saved: false,
					aliases: [],
					hubspot_value: null,
					hubspot_company_id: null,
					hubspot_url: null,
					website: null,
					notes: null,
					pocs: [],
				});
			}
			map.get(k).pocs.push(p);
			if (!map.get(k).saved) {
				const m = spellings.get(k) ?? new Map();
				m.set(p.partner.trim(), (m.get(p.partner.trim()) ?? 0) + 1);
				spellings.set(k, m);
			}
		}
		for (const [k, m] of spellings) map.get(k).name = [...m].sort((a, b) => b[1] - a[1])[0][0];
		return [...map.values()];
	}

	/** Todos los partners con sus PoCs y RFPs, sus cuentas y cuánto se les menciona (sin detalle). */
	function list() {
		const base = entries();
		const scan = scanMentions(base);
		const links = manualLinks();
		const out = base.map((e) => summarize(e, scan.get(e.key), links.get(e.key)));
		const live = (p) => p.open_pocs + p.open_rfps;
		return out.sort(
			(a, b) =>
				(live(b) > 0) - (live(a) > 0) ||
				b.pocs.length - a.pocs.length ||
				(b.last_activity_at ?? '').localeCompare(a.last_activity_at ?? '') ||
				a.name.localeCompare(b.name, 'es'),
		);
	}

	function find(name) {
		const key = keyOf(name);
		const p = key && list().find((x) => x.key === key);
		if (!p) throw notFound('El partner');
		return p;
	}

	/** Ficha de un partner: sus PoCs y RFPs completas, las cuentas que trae, sus contactos y lo que le toca. */
	function getOne(name) {
		const summary = find(name);
		const ids = new Set(summary.pocs.map((p) => p.id));
		const pocs = listPocs().filter((p) => ids.has(p.id));
		const viaOf = new Map(summary.accounts.map((a) => [a.key, a.via]));
		const accounts = listAccounts()
			.filter((a) => viaOf.has(a.key))
			.map((a) => ({ ...a, partner_via: viaOf.get(a.key) }));
		const idList = [...ids].join(',') || '0';
		const contacts = all(
			`SELECT pa.*, p.name AS poc_name, p.kind AS poc_kind, p.company AS poc_company FROM poc_admins pa JOIN pocs p ON p.id = pa.poc_id
			 WHERE pa.kind = 'partner' AND pa.poc_id IN (${idList}) ORDER BY p.status <> 'active', pa.name`,
		);
		// Una persona que está en varias PoCs sale una vez, con todas sus PoCs.
		const people = new Map();
		for (const c of contacts) {
			const k = norm(c.email || c.name);
			const prev = people.get(k);
			if (prev) prev.pocs.push({ id: c.poc_id, name: c.poc_name, kind: c.poc_kind });
			else
				people.set(k, {
					name: c.name,
					email: c.email,
					role: c.role,
					pocs: [{ id: c.poc_id, name: c.poc_name, kind: c.poc_kind }],
				});
		}
		const waiting = withSubs(
			all(
				`${ITEM_SELECT} WHERE ${VISIBLE} AND ${OPEN} AND i.parent_id IS NULL AND i.audience = 'partner' AND i.poc_id IN (${idList})
				 ORDER BY (i.due_date IS NULL), i.due_date, i.sort_order, i.id`,
			).map(itemOut),
		);
		// Lo que lo menciona fuera de lo anterior: tareas abiertas y entradas del historial.
		const scan = scanMentions([entries().find((e) => e.key === summary.key)]).get(summary.key);
		const itemIds = [...(scan?.items ?? [])].filter((id) => !waiting.some((w) => w.id === id));
		const mentioned = itemIds.length
			? withSubs(
					all(
						`${ITEM_SELECT} WHERE ${VISIBLE} AND ${OPEN} AND i.parent_id IS NULL AND i.id IN (${itemIds.join(',')})
						 ORDER BY (i.due_date IS NULL), i.due_date, i.sort_order, i.id`,
					).map(itemOut),
				)
			: [];
		const actIds = [...(scan?.activity ?? [])];
		const activity = actIds.length
			? all(
					`SELECT a.*, i.title AS item_title, coalesce(pa.name, pi.name) AS poc_name, coalesce(pa.kind, pi.kind) AS poc_kind
					 FROM activity a LEFT JOIN items i ON i.id = a.item_id
					 LEFT JOIN pocs pi ON pi.id = i.poc_id LEFT JOIN pocs pa ON pa.id = a.poc_id
					 WHERE a.id IN (${actIds.join(',')}) ORDER BY a.occurred_at DESC, a.id DESC LIMIT 150`,
				).map((a) => ({ ...a, meta: a.meta ? JSON.parse(a.meta) : null }))
			: [];
		return { ...summary, pocs, accounts, contacts: [...people.values()], partner_items: waiting, mentioned_items: mentioned, activity };
	}

	/** Partners con los que trabaja una cuenta (por PoC, a mano o porque se mencionan en lo suyo). */
	function forAccount(accountName) {
		const key = norm(accountName);
		return list()
			.map((p) => ({ p, a: p.accounts.find((x) => x.key === key) }))
			.filter((x) => x.a)
			.map(({ p, a }) => ({ key: p.key, name: p.name, saved: p.saved, via: a.via }));
	}

	/** Nombre del primer partner que menciona el texto (o null). */
	function mentionedIn(text) {
		const t = norm(text);
		if (!t) return null;
		for (const e of entries()) if (termRegex(termsOf(e))?.test(t)) return e.name;
		return null;
	}

	/** Formas de nombrar a cada partner, para detectarlo al escribir: [{ term, name }], las más largas primero. */
	function terms() {
		return entries()
			.flatMap((e) => termsOf(e).map((term) => ({ term, name: e.name })))
			.sort((a, b) => b.term.length - a.term.length);
	}

	/** Guarda un partner que solo salía de las PoCs (para poder colgarle datos). Devuelve su clave. */
	function ensureSaved(name) {
		const current = find(name);
		if (!current.saved) insert(current.name, {});
		return current.key;
	}

	/** Pone una cuenta en un partner a mano. Si la cuenta no existe, la crea. */
	function linkAccount(name, accountName) {
		const acc = emptyToNull(accountName)?.slice(0, 120);
		if (!acc) throw bad('Falta la cuenta');
		const partnerKey = ensureSaved(name);
		const accKey = norm(acc);
		const names = accountNames();
		if (!names.has(accKey)) createAccount({ name: acc });
		run(
			`INSERT INTO partner_accounts (partner_key, account_key, account_name, created_at) VALUES (@p, @a, @n, @t)
			 ON CONFLICT (partner_key, account_key) DO NOTHING`,
			{ p: partnerKey, a: accKey, n: names.get(accKey) ?? acc, t: ts() },
		);
		return getOne(name);
	}

	/** Quita una cuenta puesta a mano (las que salen de PoCs o menciones no se quitan aquí). */
	function unlinkAccount(name, accountName) {
		const key = keyOf(name);
		run('DELETE FROM partner_accounts WHERE partner_key = @p AND account_key = @a', { p: key, a: norm(accountName) });
		return getOne(name);
	}

	/**
	 * Resultados por partner (PoCs y RFPs; opcional, de una región y con lo concluido desde `from`): en curso, ganadas, perdidas, tasa de éxito
	 * (ganadas / resueltas; las RFPs descartadas no cuentan) e importes ganados y en curso por moneda.
	 */
	function stats(region = null, from = '') {
		const keyFor = matcher();
		const saved = new Map(savedRows().map((r) => [r.key, r.name]));
		const by = new Map();
		for (const p of listPocs()) {
			const k = keyFor(p.partner);
			if (!k || (region && regionOf(p.country) !== region) || !inPeriod(p, from)) continue;
			if (!by.has(k)) by.set(k, { key: k, name: saved.get(k) ?? p.partner.trim(), pocs: [] });
			by.get(k).pocs.push(p);
		}
		return [...by.values()]
			.map(({ key, name, pocs }) => {
				const open = pocs.filter(isOpenPoc);
				const won = pocs.filter((p) => p.status === 'won');
				const lost = pocs.filter((p) => p.status === 'lost' && p.close_reason !== 'declined');
				return {
					key,
					name,
					total: pocs.length,
					open: open.length,
					won: won.length,
					lost: lost.length,
					win_rate: won.length + lost.length ? Math.round((won.length / (won.length + lost.length)) * 100) : null,
					won_amounts: sumByCurrency(won),
					open_amounts: sumByCurrency(open),
				};
			})
			.sort((a, b) => b.won - a.won || b.total - a.total || a.name.localeCompare(b.name, 'es'));
	}

	function hubspotLink(input) {
		const raw = emptyToNull(input);
		if (!raw) return { hubspot_company_id: null, hubspot_url: null };
		const ref = parseHubspotCompanyRef(raw);
		if (!ref) throw bad('No reconozco ese enlace. Pega el enlace de la empresa en HubSpot o su ID');
		if (ref.portalId && !getSettings().hubspot_portal_id) setSettings({ hubspot_portal_id: ref.portalId });
		return { hubspot_company_id: ref.companyId, hubspot_url: ref.url ?? companyUrl(getSettings().hubspot_portal_id, ref.companyId) };
	}

	function fields(input, name) {
		const out = {};
		if ('aliases' in input) out.aliases = cleanAliases(input.aliases, name);
		if ('hubspot_value' in input) out.hubspot_value = emptyToNull(input.hubspot_value)?.slice(0, 120) ?? null;
		if ('website' in input) out.website = emptyToNull(input.website)?.slice(0, 300) ?? null;
		if ('notes' in input) out.notes = emptyToNull(input.notes)?.slice(0, 20000) ?? null;
		if ('hubspot' in input) Object.assign(out, hubspotLink(input.hubspot));
		return out;
	}

	function insert(name, data) {
		const row = {
			key: norm(name),
			name,
			aliases: null,
			hubspot_value: null,
			hubspot_company_id: null,
			hubspot_url: null,
			website: null,
			notes: null,
			...data,
			created_at: ts(),
			updated_at: ts(),
		};
		run(
			`INSERT INTO partners (key, name, aliases, hubspot_value, hubspot_company_id, hubspot_url, website, notes, created_at, updated_at)
			 VALUES (@key, @name, @aliases, @hubspot_value, @hubspot_company_id, @hubspot_url, @website, @notes, @created_at, @updated_at)`,
			row,
		);
		return row.key;
	}

	/** Guarda un partner nuevo. Si ya hay uno guardado con ese nombre (o alias), error 409. */
	function create(input = {}) {
		const name = emptyToNull(input.name)?.slice(0, 120);
		if (!name) throw bad('Ponle nombre al partner');
		const key = keyOf(name);
		if (get('SELECT 1 AS x FROM partners WHERE key = @key', { key })) {
			throw new HttpError(409, `${get('SELECT name FROM partners WHERE key = @key', { key }).name} ya está en Partners`);
		}
		insert(name, fields(input, name));
		return getOne(name);
	}

	/**
	 * Cambia un partner. Si solo salía de las PoCs, se guarda. Al renombrarlo, el nombre anterior pasa a sus alias
	 * para que sus PoCs (que lo escriben así) sigan con él.
	 */
	function update(name, input = {}) {
		const current = find(name);
		const newName = 'name' in input ? emptyToNull(input.name)?.slice(0, 120) : current.name;
		if (!newName) throw bad('Ponle nombre al partner');
		const renamed = norm(newName) !== current.key;
		if (renamed && get('SELECT 1 AS x FROM partners WHERE key = @key', { key: norm(newName) })) {
			throw new HttpError(409, `Ya hay un partner que se llama ${newName}`);
		}
		const data = fields(input, newName);
		if (renamed || newName !== current.name) {
			const base = 'aliases' in data ? (data.aliases ?? '').split('\n') : current.aliases;
			data.aliases = cleanAliases(renamed ? [...base, current.name] : base, newName);
		}
		db.transaction(() => {
			const row = get('SELECT * FROM partners WHERE key = @key', { key: current.key });
			if (!row) {
				insert(newName, data);
				return;
			}
			const merged = { ...row, ...data, name: newName, key: norm(newName), updated_at: ts() };
			run(
				`UPDATE partners SET key = @key, name = @name, aliases = @aliases, hubspot_value = @hubspot_value,
				   hubspot_company_id = @hubspot_company_id, hubspot_url = @hubspot_url, website = @website, notes = @notes,
				   updated_at = @updated_at WHERE key = @old`,
				{ ...merged, old: current.key },
			);
			if (renamed) run('UPDATE OR IGNORE partner_accounts SET partner_key = @k WHERE partner_key = @old', { k: norm(newName), old: current.key });
		})();
		return getOne(newName);
	}

	/** Quita un partner guardado (sus datos y notas). Sus PoCs no cambian: si alguna lo nombra, sigue saliendo. */
	function remove(name) {
		const key = keyOf(name);
		if (!get('SELECT 1 AS x FROM partners WHERE key = @key', { key })) throw notFound('El partner');
		run('DELETE FROM partners WHERE key = @key', { key });
		run('DELETE FROM partner_accounts WHERE partner_key = @key', { key });
		return { ok: true };
	}

	return { list, get: getOne, create, update, remove, keyOf, forAccount, mentionedIn, terms, linkAccount, unlinkAccount, stats };
}
