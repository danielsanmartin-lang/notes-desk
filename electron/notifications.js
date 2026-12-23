// Avisos nativos: uno por cada tarea con recordatorio cuando llega su hora, y un resumen diario a la hora
// de los ajustes con lo de hoy (incluidos los follow-ups que toca volver a perseguir, las PoCs y los deals sin
// movimiento, las decisiones que se retrasan y las fechas límite de RFP de los próximos días).

import { Notification } from 'electron';
import { relativeDay } from '../shared/dates.js';

const pad = (n) => String(n).padStart(2, '0');
const names = (items) => {
	const list = [...new Set(items.map((i) => i.company ?? i.poc_name ?? i.title))];
	return list.length > 3 ? `${list.slice(0, 3).join(', ')} y ${list.length - 3} más` : list.join(', ');
};

const whenWord = (days) => (days < 0 ? 'vencida' : days === 0 ? 'hoy' : days === 1 ? 'mañana' : `en ${days} días`);

/** «Empresa 1 (entrega hoy)», «Empresa 2 (preguntas en 2 días)», «Empresa 3 (entrega vencida)». */
const deadlineLabel = (d) => {
	const what = d.what === 'questions' ? 'preguntas' : 'entrega';
	return `${d.name} (${what} ${whenWord(d.days)})`;
};

/** «Mañana es festivo en Madrid: Empresa 1 no responderá», «Hoy es festivo en Portugal y Colombia: Empresa 2, Empresa 3 y 2 más…». */
export function holidayLine(h, today) {
	const rel = relativeDay(h.date, today);
	const when = rel === 'Hoy' || rel === 'Mañana' ? rel : `El ${rel}`;
	const places = h.places.map((p) => p.label);
	const where = places.length > 2 ? `${places.slice(0, 2).join(', ')} y ${places.length - 2} más` : places.join(' y ');
	const who = h.accounts.length > 3 ? `${h.accounts.slice(0, 3).join(', ')} y ${h.accounts.length - 3} más` : h.accounts.join(', ');
	return `${when} es festivo en ${where}: ${who} no ${h.accounts.length === 1 ? 'responderá' : 'responderán'}`;
}

export function digestText(items, stale = [], deadlines = [], deals = [], planAlerts = null, holidays = [], today = null, decisions = []) {
	const chase = items.filter((i) => i.state === 'waiting');
	const fups = items.filter((i) => i.state !== 'waiting' && i.category === 'followup');
	const rest = items.filter((i) => i.state !== 'waiting' && i.category !== 'followup');
	const parts = [];
	// Lo primero, que se lee sin abrir el aviso: quién no va a responder por festivo.
	for (const h of holidays.slice(0, 2)) parts.push(holidayLine(h, today));
	if (holidays.length > 2) parts.push(`y ${holidays.length - 2} ${holidays.length - 2 === 1 ? 'festivo' : 'festivos'} más`);
	if (chase.length) parts.push(`Volver a perseguir: ${names(chase)}`);
	if (fups.length) parts.push(`Follow-ups: ${names(fups)}`);
	if (rest.length) parts.push(`${rest.length} ${rest.length === 1 ? 'tarea' : 'tareas'}`);
	if (deadlines.length) {
		const list = deadlines.map(deadlineLabel);
		parts.push(`RFPs: ${list.length > 3 ? `${list.slice(0, 3).join(', ')} y ${list.length - 3} más` : list.join(', ')}`);
	}
	const pocDeadlines = planAlerts?.deadlines ?? [];
	const prereqs = planAlerts?.prereqs ?? [];
	const milestones = planAlerts?.milestones ?? [];
	if (pocDeadlines.length) {
		const list = pocDeadlines.map((d) => `${d.poc_name} (${d.days < 0 ? 'vencido' : whenWord(d.days)})`);
		parts.push(`Fin previsto PoC: ${list.length > 3 ? `${list.slice(0, 3).join(', ')} y ${list.length - 3} más` : list.join(', ')}`);
	}
	if (prereqs.length) parts.push(`Prerrequisitos: ${prereqs.length} ${prereqs.length === 1 ? 'pendiente' : 'pendientes'}`);
	if (milestones.length) {
		const list = milestones.map((m) => `${m.poc_name}: ${m.title}`);
		parts.push(`Hitos esta semana: ${list.length > 2 ? `${list.slice(0, 2).join(', ')} y ${list.length - 2} más` : list.join(', ')}`);
	}
	if (decisions.length) parts.push(`Sin decisión todavía: ${names(decisions.map((p) => ({ title: p.name })))}`);
	const stalePocs = stale.filter((p) => p.kind !== 'rfp');
	const staleRfps = stale.filter((p) => p.kind === 'rfp');
	if (stalePocs.length) parts.push(`PoCs sin movimiento: ${names(stalePocs.map((p) => ({ title: p.name })))}`);
	if (staleRfps.length) parts.push(`RFPs sin movimiento: ${names(staleRfps.map((p) => ({ title: p.name })))}`);
	if (deals.length) parts.push(`Deals sin movimiento: ${names(deals.map((d) => ({ title: d.name })))}`);
	const staleKinds = [stalePocs.length && 'PoCs', staleRfps.length && 'RFPs', deals.length && 'deals'].filter(Boolean);
	const staleTitle = `${staleKinds.length > 1 ? `${staleKinds.slice(0, -1).join(', ')} y ${staleKinds.at(-1)}` : staleKinds[0] ?? 'PoCs'} sin movimiento`;
	const hasPlanAlerts = pocDeadlines.length || prereqs.length || milestones.length;
	return {
		title: items.length
			? `Hoy: ${items.length} ${items.length === 1 ? 'pendiente' : 'pendientes'}`
			: deadlines.length
				? 'RFPs con entrega próxima'
				: hasPlanAlerts
					? 'PoCs con avisos del plan'
					: decisions.length
						? 'Decisiones pendientes'
						: stale.length || deals.length
							? staleTitle.charAt(0).toUpperCase() + staleTitle.slice(1)
							: 'Festivos a la vista',
		body: parts.join(' · '),
	};
}

export function startNotifications({ repo, onChange, actions }) {
	const live = new Set(); // referencias vivas: si el recolector se lleva la notificación, el clic no llega

	function show({ title, body, onClick }) {
		if (!Notification.isSupported()) return false;
		const n = new Notification({ title, body });
		live.add(n);
		n.on('click', () => {
			onClick?.();
			live.delete(n);
		});
		n.on('close', () => live.delete(n));
		n.show();
		return true;
	}

	const stamp = (d) => `${repo.today()}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

	/**
	 * Junta lo de hoy y manda el resumen si hay algo. Guarda en digest_info cuándo y con cuántas cosas (0 = no había
	 * nada y no se mandó), para enseñarlo en Ajustes. Con `manual` (botón «Probar aviso»), si no hay nada manda un
	 * aviso de prueba igualmente.
	 */
	function sendDigest({ manual = false } = {}) {
		const { items } = repo.listItems('today');
		const stale = repo.stalePocs();
		const deadlines = repo.rfpDeadlines();
		const deals = repo.staleDeals();
		const planAlerts = repo.pocPlanAlerts?.() ?? { deadlines: [], prereqs: [], milestones: [] };
		const holidays = repo.holidayHeadsUp?.() ?? [];
		const decisions = repo.pendingDecisions();
		const count =
			items.length +
			stale.length +
			deadlines.length +
			deals.length +
			planAlerts.deadlines.length +
			planAlerts.prereqs.length +
			planAlerts.milestones.length +
			holidays.length +
			decisions.length;
		let shown = false;
		if (count) {
			shown = show({ ...digestText(items, stale, deadlines, deals, planAlerts, holidays, repo.today(), decisions), onClick: () => actions.showMain('today') });
		} else if (manual) {
			shown = show({ title: 'Notes Desk · aviso de prueba', body: 'Si ves esto, los avisos funcionan. Hoy no hay nada que resumir.', onClick: () => actions.showMain('today') });
		}
		repo.setSettings({ digest_info: { at: stamp(new Date()), count, manual } });
		onChange();
		return { supported: Notification.isSupported(), shown, count };
	}

	function tick() {
		if (repo.housekeeping()) onChange();

		for (const item of repo.dueReminders()) {
			repo.markNotified(item.id);
			show({
				title: item.title,
				body: [item.poc_name ?? item.company, item.contact].filter(Boolean).join(' · ') || 'Recordatorio de Notes Desk',
				onClick: () => actions.openItem(item.id),
			});
		}

		const settings = repo.getSettings();
		const today = repo.today();
		const now = new Date();
		const hhmm = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
		if (settings.digest_last !== today && hhmm >= settings.digest_time) {
			repo.setSettings({ digest_last: today });
			// Fin de semana o festivo tuyo: hoy no hay resumen (los recordatorios a su hora siguen llegando).
			const off = settings.digest_workdays_only ? repo.myDayOff(today) : { off: false };
			if (off.off) {
				repo.setSettings({ digest_info: { at: stamp(now), count: 0, manual: false, skipped: off.reason } });
				onChange();
			} else sendDigest();
		}
	}

	tick();
	const timer = setInterval(tick, 30_000);
	return { stop: () => clearInterval(timer), tick, test: () => sendDigest({ manual: true }) };
}
