// Servidor HTTP de la app: API JSON, eventos SSE y la UI compilada. Solo escucha en 127.0.0.1 y,
// cuando hay token de sesión, la API lo exige (cabecera X-ZD-Token o ?t= para EventSource).

import express from 'express';
import { EventEmitter } from 'node:events';
import * as hubspot from './hubspot.js';
import * as holidays from './holidays.js';
import { HttpError } from './repo.js';
import { parsePocPlanXlsx } from './xlsx-plan.js';
import { fold } from '../shared/search.js';

const MAX_PLAN_BYTES = 15 * 1024 * 1024;

async function readBinary(req, limit = MAX_PLAN_BYTES) {
	const chunks = [];
	let total = 0;
	for await (const chunk of req) {
		total += chunk.length;
		if (total > limit) throw new HttpError(413, 'El archivo supera los 15 MB');
		chunks.push(chunk);
	}
	return Buffer.concat(chunks);
}

export function startServer({ repo, documents = null, releases = null, backups = null, port = 0, token = null, staticDir = null, meta = {} }) {
	const bus = new EventEmitter();
	bus.setMaxListeners(100);
	const app = express();
	app.disable('x-powered-by');
	app.use(express.json({ limit: '1mb' }));

	app.use('/api', (req, res, next) => {
		if (!token || req.get('X-ZD-Token') === token || req.query.t === token) return next();
		res.status(401).json({ error: 'No autorizado' });
	});

	// Tras cada cambio, avisa a las ventanas (SSE) y al proceso principal (tray, avisos).
	app.use('/api', (req, res, next) => {
		if (req.method !== 'GET') {
			res.on('finish', () => {
				if (res.statusCode < 400) bus.emit('change', { client: req.get('X-ZD-Client') ?? null, path: req.path });
			});
		}
		next();
	});

	const id = (req) => {
		const n = Number(req.params.id);
		if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, 'ID no válido');
		return n;
	};

	// Documentos de una PoC o RFP (ver server/documents.js). pocKind da 404 si la ficha no existe.
	const docsId = (req) => {
		const pocId = id(req);
		repo.pocKind(pocId);
		if (!documents) throw new HttpError(501, 'Sin carpeta de documentos');
		return pocId;
	};

	async function portalId() {
		let portal = repo.getSettings().hubspot_portal_id;
		if (!portal) {
			portal = await hubspot.fetchPortalId().catch(() => null);
			if (portal) repo.setSettings({ hubspot_portal_id: portal });
		}
		return portal || null;
	}

	const r = express.Router();

	r.get('/items', (req, res) =>
		res.json(
			repo.listItems(req.query.view, {
				pocId: req.query.poc ? Number(req.query.poc) : undefined,
				includePoc: req.query.includePoc === '1',
			}),
		),
	);
	r.post('/items', (req, res) => res.status(201).json(repo.createItem(req.body)));
	r.post('/items/reorder', (req, res) => {
		repo.reorderItems(req.body?.ids);
		res.json({ ok: true });
	});
	r.get('/items/:id', (req, res) => res.json(repo.getItem(id(req))));
	r.patch('/items/:id', (req, res) => res.json(repo.updateItem(id(req), req.body)));
	r.delete('/items/:id', (req, res) => {
		repo.purgeItem(id(req));
		res.json({ ok: true });
	});
	r.post('/items/:id/complete', (req, res) => res.json(repo.completeItem(id(req))));
	r.post('/items/:id/reopen', (req, res) => res.json(repo.reopenItem(id(req))));
	r.post('/items/:id/touch', (req, res) => res.json(repo.touchItem(id(req), req.body ?? {})));
	r.get('/items/:id/days-off', (req, res) => res.json(repo.itemDaysOff(id(req), req.query.days)));
	r.post('/items/:id/reply', (req, res) => res.json(repo.replyItem(id(req), req.body ?? {})));
	r.post('/items/:id/note', (req, res) => res.status(201).json(repo.addNote({ item_id: id(req), body: req.body?.body })));
	r.post('/notes', (req, res) =>
		res.status(201).json(repo.addNote({ poc_id: Number(req.body?.poc_id) || null, company: req.body?.company, body: req.body?.body })),
	);
	r.post('/items/:id/delete', (req, res) => res.json(repo.deleteItem(id(req))));
	r.post('/items/:id/restore', (req, res) => res.json(repo.restoreItem(id(req))));
	r.delete('/activity/:id', (req, res) => res.json({ item: repo.deleteActivity(id(req)) }));
	r.post('/trash/empty', (req, res) => res.json({ deleted: repo.emptyTrash() }));
	r.get('/counts', (req, res) => res.json(repo.counts()));

	r.get('/pocs', (req, res) => res.json(repo.listPocs()));
	r.post('/pocs', (req, res) => res.status(201).json(repo.createPoc(req.body, { useTemplate: !!req.body?.use_template })));
	r.get('/pocs/stale', (req, res) => res.json(repo.stalePocs()));
	r.get('/pocs/plan-alerts', (req, res) => res.json(repo.pocPlanAlerts()));
	r.get('/pocs/decisions', (req, res) => res.json(repo.pendingDecisions()));
	r.get('/rfps/deadlines', (req, res) => res.json(repo.rfpDeadlines()));
	r.post('/pocs/:id/stale-snooze', (req, res) => res.json(repo.snoozeStalePoc(id(req), req.body?.until ?? null)));
	r.get('/pocs/:id', (req, res) => res.json(repo.getPoc(id(req))));
	r.patch('/pocs/:id', (req, res) => res.json(repo.updatePoc(id(req), req.body)));
	r.delete('/pocs/:id', async (req, res) => {
		const pocId = id(req);
		const kind = repo.pocKind(pocId);
		repo.deletePoc(pocId);
		if (documents) await documents.removeAll(pocId, kind).catch((e) => console.error('Documentos de la ficha', e));
		res.json({ ok: true });
	});
	r.get('/pocs/:id/documents', (req, res) => {
		const pocId = id(req);
		repo.pocKind(pocId);
		res.json(documents ? documents.list(pocId) : []);
	});
	// El cuerpo es el archivo tal cual (no JSON): se guarda en streaming, sin cargarlo en memoria.
	r.post('/pocs/:id/documents', async (req, res) => {
		const pocId = docsId(req);
		let name;
		try {
			name = decodeURIComponent(req.get('X-Filename') ?? '');
		} catch {
			throw new HttpError(400, 'Nombre de documento no válido');
		}
		res.status(201).json(await documents.save(pocId, name, req));
	});
	r.post('/pocs/:id/links', async (req, res) => {
		res.status(201).json(await documents.addLink(docsId(req), req.body?.url, req.body?.title));
	});
	r.get('/pocs/:id/documents/:name', (req, res) => res.sendFile(documents.pathOf(docsId(req), req.params.name)));
	r.delete('/pocs/:id/documents/:name', async (req, res) => {
		await documents.remove(docsId(req), req.params.name);
		res.json({ ok: true });
	});
	r.post('/pocs/:id/status', (req, res) => res.json(repo.setPocStatus(id(req), req.body ?? {})));
	r.post('/pocs/:id/outcome', (req, res) => res.json(repo.setOutcome(id(req), req.body ?? {})));
	r.post('/pocs/:id/note', (req, res) => res.status(201).json(repo.addNote({ poc_id: id(req), body: req.body?.body })));
	r.post('/pocs/:id/admins', (req, res) => res.status(201).json(repo.addPocAdmin(id(req), req.body)));
	r.patch('/poc-admins/:id', (req, res) => res.json(repo.updatePocAdmin(id(req), req.body)));
	r.delete('/poc-admins/:id', (req, res) => {
		repo.deletePocAdmin(id(req));
		res.json({ ok: true });
	});
	r.post('/pocs/:id/blockers', (req, res) => res.status(201).json(repo.addBlocker(id(req), req.body)));
	r.patch('/poc-blockers/:id', (req, res) => res.json(repo.updateBlocker(id(req), req.body)));
	r.post('/poc-blockers/:id/resolve', (req, res) => res.json(repo.resolveBlocker(id(req), req.body ?? {})));
	r.delete('/poc-blockers/:id', (req, res) => {
		repo.deleteBlocker(id(req));
		res.json({ ok: true });
	});
	r.get('/pocs/:id/plan', (req, res) => res.json(repo.getPlan(id(req))));
	r.post('/pocs/:id/plan/import', async (req, res) => {
		const pocId = id(req);
		let name = null;
		try {
			const rawName = req.get('X-Filename') ?? '';
			name = rawName ? decodeURIComponent(rawName) : null;
		} catch {
			throw new HttpError(400, 'Nombre de archivo no válido');
		}
		const buf = await readBinary(req);
		const parsed = parsePocPlanXlsx(buf);
		res.status(201).json(repo.importPlan(pocId, parsed, { sourceFile: name }));
	});
	r.delete('/pocs/:id/plan', (req, res) => {
		repo.deletePlan(id(req));
		res.json({ ok: true });
	});
	r.patch('/poc-plan-prereqs/:id', (req, res) => res.json(repo.updatePrereq(id(req), req.body)));
	r.patch('/poc-plan-kpis/:id', (req, res) => res.json(repo.updateKpi(id(req), req.body)));
	r.patch('/poc-plan-events/:id', (req, res) => res.json(repo.updatePlanEvent(id(req), req.body)));
	r.post('/pocs/:id/hubspot/sync', async (req, res) => {
		const { poc } = repo.getPoc(id(req));
		if (!poc.hubspot_deal_id) throw new HttpError(400, 'Esta PoC no tiene deal de HubSpot');
		const deal = await hubspot.fetchDeal(poc.hubspot_deal_id, await portalId(), { stages: repo.getSettings().hubspot_stages });
		if (poc.hubspot_url) delete deal.url;
		res.json(repo.applyHubspotDeal(poc.id, deal));
	});

	r.get('/hubspot/status', (req, res) => res.json({ connected: hubspot.hasToken() }));
	r.get('/hubspot/search', async (req, res) => {
		const s = repo.getSettings();
		res.json(await hubspot.searchDeals(req.query.q ?? '', await portalId(), { ownerId: s.hubspot_owner_id, pipelineId: s.hubspot_pipeline_id, stages: s.hubspot_stages }));
	});

	r.get('/accounts', (req, res) => res.json(repo.listAccounts()));
	r.post('/accounts', (req, res) => res.status(201).json(repo.createAccount(req.body ?? {})));
	r.delete('/accounts/:name', (req, res) => res.json(repo.deleteAccount(req.params.name)));
	r.put('/accounts/:name/name', (req, res) => res.json(repo.renameAccount(req.params.name, req.body ?? {})));
	r.get('/accounts/:name', (req, res) => res.json(repo.getAccount(req.params.name)));
	r.put('/accounts/:name/hubspot', (req, res) => res.json(repo.setAccountHubspot(req.params.name, req.body?.hubspot)));
	r.put('/accounts/:name/deal', (req, res) => res.json(repo.setAccountDeal(req.params.name, !!req.body?.open)));
	r.put('/accounts/:name/location', (req, res) => res.json(repo.setAccountLocation(req.params.name, req.body ?? {})));
	r.get('/partners', (req, res) => res.json(repo.listPartners()));
	r.post('/partners', (req, res) => res.status(201).json(repo.createPartner(req.body ?? {})));
	r.get('/partners/:name', (req, res) => res.json(repo.getPartner(req.params.name)));
	r.patch('/partners/:name', (req, res) => res.json(repo.updatePartner(req.params.name, req.body ?? {})));
	r.delete('/partners/:name', (req, res) => res.json(repo.deletePartner(req.params.name)));
	r.post('/partners/:name/accounts', (req, res) => res.json(repo.linkPartnerAccount(req.params.name, req.body?.account)));
	r.delete('/partners/:name/accounts/:account', (req, res) => res.json(repo.unlinkPartnerAccount(req.params.name, req.params.account)));
	// Deals de HubSpot del partner (por su valor en HubSpot), con la PoC o RFP local que lo sigue, si hay.
	r.get('/partners/:name/deals', async (req, res) => {
		const p = repo.getPartner(req.params.name);
		if (!p.hubspot_value) return res.json([]);
		const s = repo.getSettings();
		const deals = await hubspot.partnerDeals(p.hubspot_value, await portalId(), { ownerId: s.hubspot_owner_id, stages: s.hubspot_stages });
		const byDeal = new Map(repo.listPocs().filter((x) => x.hubspot_deal_id).map((x) => [String(x.hubspot_deal_id), x]));
		res.json(deals.map((d) => ({ ...d, poc: byDeal.has(d.id) ? { id: byDeal.get(d.id).id, kind: byDeal.get(d.id).kind } : null })));
	});
	// Partners de HubSpot por número de deals, marcando los que ya están en Partners.
	r.get('/hubspot/partners', async (req, res) => {
		const ranking = await hubspot.partnerRanking({ ownerId: repo.getSettings().hubspot_owner_id });
		const saved = new Set(repo.listPartners().filter((p) => p.saved).map((p) => p.key));
		res.json(ranking.map((x) => ({ ...x, saved: saved.has(repo.partnerKeyOf(x.value)) })));
	});
	r.get('/holidays/places', (req, res) => res.json(holidays.places()));
	r.get('/holidays/upcoming', (req, res) => res.json(repo.upcomingHolidays(req.query.days)));
	r.post('/accounts/:name/deal-snooze', (req, res) => res.json(repo.snoozeStaleDeal(req.params.name, req.body?.until ?? null)));
	r.get('/deals/stale', (req, res) => res.json(repo.staleDeals()));
	r.get('/stats', (req, res) => res.json(repo.stats(req.query.weeks, req.query.region)));
	r.get('/weeks', (req, res) => res.json(repo.listWeeks()));
	r.get('/weeks/:week', (req, res) => res.json(repo.getWeek(req.params.week)));
	r.get('/agenda', (req, res) =>
		res.json(
			repo.agenda({
				from: req.query.from ? String(req.query.from) : undefined,
				to: req.query.to ? String(req.query.to) : undefined,
			}),
		),
	);
	r.get('/search', (req, res) => {
		const q = String(req.query.q ?? '');
		const data = repo.search(q);
		const tokens = fold(q).match(/[\p{L}\p{N}]+/gu) ?? [];
		if (documents && tokens.length) {
			const docs = [];
			for (const p of repo.listPocs()) {
				if (docs.length >= 8) break;
				let list = [];
				try {
					list = documents.list(p.id);
				} catch {
					continue;
				}
				for (const d of list) {
					const hay = fold(`${d.name} ${d.url ?? ''} ${p.name}`);
					if (tokens.every((t) => hay.includes(t))) {
						docs.push({
							poc_id: p.id,
							poc_name: p.name,
							poc_color: p.color,
							poc_kind: p.kind,
							name: d.name,
							url: d.url ?? null,
						});
						if (docs.length >= 8) break;
					}
				}
			}
			data.documents = docs;
		}
		res.json(data);
	});
	r.get('/search/items', (req, res) => res.json(repo.searchItems(String(req.query.q ?? ''))));
	r.get('/suggestions', (req, res) => res.json(repo.suggestions()));
	r.get('/settings', (req, res) => res.json(repo.getSettings()));
	r.patch('/settings', (req, res) => res.json(repo.setSettings(req.body)));
	r.get('/backups', (req, res) => res.json(backups ? backups.list() : []));
	r.post('/backups', async (req, res) => {
		if (!backups) throw new HttpError(501, 'Sin copias de seguridad');
		res.status(201).json(await backups.createNow());
	});
	r.post('/backups/:name/restore', async (req, res) => {
		if (!backups) throw new HttpError(501, 'Sin copias de seguridad');
		res.json(await backups.restore(req.params.name));
	});
	r.get('/export/json', (req, res) => {
		if (!backups) throw new HttpError(501, 'Exportación no disponible');
		const date = repo.today();
		res.set('Content-Disposition', `attachment; filename="notes-desk-${date}.json"`).json(backups.exportJson());
	});
	r.get('/export/markdown', (req, res) => {
		if (!backups) throw new HttpError(501, 'Exportación no disponible');
		const date = repo.today();
		res
			.set('Content-Disposition', `attachment; filename="notes-desk-${date}.md"`)
			.type('text/markdown; charset=utf-8')
			.send(backups.exportMarkdown());
	});
	r.get('/meta', (req, res) => res.json({ ...meta, today: repo.today() }));
	// Historial de versiones: las releases de GitHub y cuál es la instalada.
	r.get('/releases', async (req, res) => {
		if (!releases) throw new HttpError(404, 'Sin historial de versiones');
		res.json({ current: meta.version ?? null, releases: await releases.list({ force: req.query.force === '1' }) });
	});

	r.get('/events', (req, res) => {
		res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
		res.flushHeaders();
		res.write('retry: 2000\n\n');
		const send = (e) => res.write(`event: change\ndata: ${JSON.stringify(e)}\n\n`);
		const ping = setInterval(() => res.write(': ping\n\n'), 25000);
		bus.on('change', send);
		req.on('close', () => {
			clearInterval(ping);
			bus.off('change', send);
		});
	});

	app.use('/api', r);
	app.use('/api', (req, res) => res.status(404).json({ error: 'No existe' }));
	if (staticDir) app.use(express.static(staticDir));

	app.use((err, req, res, _next) => {
		const status = err.status ?? (err.type === 'entity.parse.failed' ? 400 : 500);
		if (status >= 500 && !(err instanceof HttpError)) console.error(err);
		res.status(status).json({ error: status >= 500 && !(err instanceof HttpError) ? 'Error interno' : err.message });
	});

	return new Promise((resolve, reject) => {
		const server = app.listen(port, '127.0.0.1', () =>
			resolve({ port: server.address().port, bus, close: () => new Promise((done) => server.close(done)) }),
		);
		server.on('error', reject);
	});
}
