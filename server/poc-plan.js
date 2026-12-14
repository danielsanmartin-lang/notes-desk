// Plan vivo importado de PoC Planner (.xlsx): calendario/fases, prerrequisitos y KPIs,
// re-importación idempotente sin perder progreso y alertas para Inicio / resumen diario.

import { addDays, daysBetween, isoDow, isoWeek, weekRange } from '../shared/dates.js';

export const KPI_RESULTS = ['pending', 'pass', 'issue', 'na'];
export const PREREQ_STATUSES = ['pending', 'done'];
const MILESTONE_KINDS = new Set(['hito', 'sesion', 'reunion de seguimiento']);

const emptyToNull = (v) => {
	if (v == null) return null;
	const s = String(v).trim();
	return s === '' ? null : s;
};

export function createPocPlans({ db, requirePoc, logActivity, updateRow, ts, today, fold, bad, notFound }) {
	const getRow = (sql, params = {}) => db.prepare(sql).get(params);
	const all = (sql, params = {}) => db.prepare(sql).all(params);
	const run = (sql, params = {}) => db.prepare(sql).run(params);

	function get(pocId) {
		const plan = getRow('SELECT * FROM poc_plans WHERE poc_id = @poc', { poc: pocId });
		if (!plan) return null;
		let summary = { key_dates: [], objectives: [], scope: [] };
		try {
			summary = { ...summary, ...JSON.parse(plan.summary_json || '{}') };
		} catch {
			// Si hubiera JSON corrupto, no rompe la ficha.
		}
		const events = all('SELECT * FROM poc_plan_events WHERE poc_id = @poc ORDER BY sort_order, id', { poc: pocId }).map((e) => ({
			...e,
			done: !!e.done,
		}));
		const prereqs = all('SELECT * FROM poc_plan_prereqs WHERE poc_id = @poc ORDER BY sort_order, id', { poc: pocId });
		const kpis = all('SELECT * FROM poc_plan_kpis WHERE poc_id = @poc ORDER BY sort_order, id', { poc: pocId });
		const { summary_json: _, ...rest } = plan;
		return { ...rest, summary, events, prereqs, kpis };
	}

	function importPlan(pocId, parsed, { sourceFile = null } = {}) {
		const poc = requirePoc(pocId);
		if (poc.kind === 'rfp') throw bad('El plan de PoC Planner solo aplica a PoCs');
		const now = ts();
		const prev = get(pocId);
		const hadPlan = !!prev;

		const prevPrereqs = new Map((prev?.prereqs ?? []).map((p) => [fold(p.title).trim(), p]));
		const prevKpisByCat = new Map((prev?.kpis ?? []).map((k) => [`${fold(k.category).trim()}::${fold(k.name).trim()}`, k]));
		const prevKpisByName = new Map((prev?.kpis ?? []).map((k) => [fold(k.name).trim(), k]));
		const prevEvents = new Map((prev?.events ?? []).map((e) => [`${fold(e.phase ?? '').trim()}::${fold(e.title).trim()}`, e]));

		let preservedPrereqs = 0;
		let preservedKpis = 0;

		db.transaction(() => {
			run(
				`INSERT OR REPLACE INTO poc_plans
				 (poc_id, source_file, title, subtitle, kickoff_date, start_date, tests_end_date, end_date, summary_json, imported_at, updated_at)
				 VALUES (@poc_id, @source_file, @title, @subtitle, @kickoff_date, @start_date, @tests_end_date, @end_date, @summary_json,
				         coalesce((SELECT imported_at FROM poc_plans WHERE poc_id = @poc_id), @now), @now)`,
				{
					poc_id: pocId,
					source_file: emptyToNull(sourceFile) ?? prev?.source_file ?? null,
					title: emptyToNull(parsed.title),
					subtitle: emptyToNull(parsed.subtitle),
					kickoff_date: parsed.kickoff_date ?? null,
					start_date: parsed.start_date ?? null,
					tests_end_date: parsed.tests_end_date ?? null,
					end_date: parsed.end_date ?? null,
					summary_json: JSON.stringify(parsed.summary ?? { key_dates: [], objectives: [], scope: [] }),
					now,
				},
			);

			run('DELETE FROM poc_plan_events WHERE poc_id = @poc', { poc: pocId });
			run('DELETE FROM poc_plan_prereqs WHERE poc_id = @poc', { poc: pocId });
			run('DELETE FROM poc_plan_kpis WHERE poc_id = @poc', { poc: pocId });

			const insEvent = db.prepare(
				`INSERT INTO poc_plan_events (poc_id, date, day_label, phase, phase_title, title, kind, detail, owner, modality, duration, expected, done, sort_order)
				 VALUES (@poc_id, @date, @day_label, @phase, @phase_title, @title, @kind, @detail, @owner, @modality, @duration, @expected, @done, @sort_order)`,
			);
			(parsed.events ?? []).forEach((e, idx) => {
				const old = prevEvents.get(`${fold(e.phase ?? '').trim()}::${fold(e.title).trim()}`);
				insEvent.run({
					poc_id: pocId,
					date: e.date ?? null,
					day_label: e.day_label ?? null,
					phase: e.phase ?? null,
					phase_title: e.phase_title ?? null,
					title: e.title,
					kind: e.kind ?? 'Tarea',
					detail: e.detail ?? null,
					owner: e.owner ?? null,
					modality: e.modality ?? null,
					duration: e.duration ?? null,
					expected: e.expected ?? null,
					done: old?.done ? 1 : 0,
					sort_order: idx,
				});
			});

			const insPrereq = db.prepare(
				`INSERT INTO poc_plan_prereqs (poc_id, num, title, client_action, vendor_action, due_date, lead_time, status, notes, sort_order)
				 VALUES (@poc_id, @num, @title, @client_action, @vendor_action, @due_date, @lead_time, @status, @notes, @sort_order)`,
			);
			(parsed.prereqs ?? []).forEach((p, idx) => {
				const old = prevPrereqs.get(fold(p.title).trim());
				const status = old?.status === 'done' || p.status === 'done' ? 'done' : 'pending';
				const notes = old?.notes ?? null;
				if (old && (old.status === 'done' || old.notes)) preservedPrereqs++;
				insPrereq.run({
					poc_id: pocId,
					num: p.num ?? idx + 1,
					title: p.title,
					client_action: p.client_action ?? null,
					vendor_action: p.vendor_action ?? null,
					due_date: p.due_date ?? null,
					lead_time: p.lead_time ?? null,
					status,
					notes,
					sort_order: idx,
				});
			});

			const insKpi = db.prepare(
				`INSERT INTO poc_plan_kpis (poc_id, category, name, how_to_verify, criteria, result, comments, sort_order)
				 VALUES (@poc_id, @category, @name, @how_to_verify, @criteria, @result, @comments, @sort_order)`,
			);
			(parsed.kpis ?? []).forEach((k, idx) => {
				const old =
					prevKpisByCat.get(`${fold(k.category).trim()}::${fold(k.name).trim()}`) ??
					prevKpisByName.get(fold(k.name).trim());
				const result = old && old.result !== 'pending' ? old.result : (k.result ?? 'pending');
				const comments = old?.comments ?? k.comments ?? null;
				if (old && (old.result !== 'pending' || old.comments)) preservedKpis++;
				insKpi.run({
					poc_id: pocId,
					category: k.category,
					name: k.name,
					how_to_verify: k.how_to_verify ?? null,
					criteria: k.criteria ?? null,
					result,
					comments,
					sort_order: idx,
				});
			});

			const pocPatch = { updated_at: now };
			if (parsed.end_date && (!poc.target_end_date || poc.target_end_date === prev?.end_date)) {
				pocPatch.target_end_date = parsed.end_date;
			}
			if (parsed.start_date && !poc.start_date) {
				pocPatch.start_date = parsed.start_date;
			}
			updateRow('pocs', pocId, pocPatch);

			const label = hadPlan ? 'Plan de PoC actualizado' : 'Plan de PoC importado';
			logActivity({ poc_id: pocId, kind: 'note', body: sourceFile ? `${label} (${sourceFile})` : label, at: now });
		})();

		return { plan: get(pocId), updated: hadPlan, preserved: { prereqs: preservedPrereqs, kpis: preservedKpis } };
	}

	function remove(pocId) {
		requirePoc(pocId);
		db.transaction(() => {
			run('DELETE FROM poc_plan_events WHERE poc_id = @poc', { poc: pocId });
			run('DELETE FROM poc_plan_prereqs WHERE poc_id = @poc', { poc: pocId });
			run('DELETE FROM poc_plan_kpis WHERE poc_id = @poc', { poc: pocId });
			run('DELETE FROM poc_plans WHERE poc_id = @poc', { poc: pocId });
		})();
	}

	function updatePrereq(id, data) {
		const row = getRow('SELECT * FROM poc_plan_prereqs WHERE id = @id', { id });
		if (!row) throw notFound('El prerrequisito');
		const fields = {};
		if ('status' in (data ?? {})) {
			if (!PREREQ_STATUSES.includes(data.status)) throw bad('Estado de prerrequisito no válido');
			fields.status = data.status;
		}
		if ('notes' in (data ?? {})) fields.notes = emptyToNull(data.notes);
		if (Object.keys(fields).length) {
			const now = ts();
			db.transaction(() => {
				updateRow('poc_plan_prereqs', id, fields);
				run('UPDATE poc_plans SET updated_at = @now WHERE poc_id = @poc', { now, poc: row.poc_id });
			})();
		}
		return getRow('SELECT * FROM poc_plan_prereqs WHERE id = @id', { id });
	}

	function updateKpi(id, data) {
		const row = getRow('SELECT * FROM poc_plan_kpis WHERE id = @id', { id });
		if (!row) throw notFound('El KPI');
		const fields = {};
		if ('result' in (data ?? {})) {
			if (!KPI_RESULTS.includes(data.result)) throw bad('Resultado de KPI no válido');
			fields.result = data.result;
		}
		if ('comments' in (data ?? {})) fields.comments = emptyToNull(data.comments);
		if (Object.keys(fields).length) {
			const now = ts();
			db.transaction(() => {
				updateRow('poc_plan_kpis', id, fields);
				run('UPDATE poc_plans SET updated_at = @now WHERE poc_id = @poc', { now, poc: row.poc_id });
			})();
		}
		return getRow('SELECT * FROM poc_plan_kpis WHERE id = @id', { id });
	}

	function updateEvent(id, data) {
		const row = getRow('SELECT * FROM poc_plan_events WHERE id = @id', { id });
		if (!row) throw notFound('La actividad del plan');
		const fields = {};
		if ('done' in (data ?? {})) fields.done = data.done ? 1 : 0;
		if (Object.keys(fields).length) {
			const now = ts();
			db.transaction(() => {
				updateRow('poc_plan_events', id, fields);
				run('UPDATE poc_plans SET updated_at = @now WHERE poc_id = @poc', { now, poc: row.poc_id });
			})();
		}
		const updated = getRow('SELECT * FROM poc_plan_events WHERE id = @id', { id });
		return { ...updated, done: !!updated.done };
	}

	function alerts() {
		const t = today();
		const deadlineHorizon = addDays(t, 7);
		const prereqHorizon = addDays(t, 3);
		const weekEnd = weekRange(isoWeek(t)).end;
		const milestoneHorizon = isoDow(t) >= 6 ? addDays(weekEnd, 7) : weekEnd;

		const deadlines = all(
			`SELECT id AS poc_id, name AS poc_name, color AS poc_color, company AS poc_company, target_end_date AS date
			 FROM pocs
			 WHERE kind = 'poc' AND status = 'active' AND target_end_date IS NOT NULL AND target_end_date <= @horizon
			 ORDER BY target_end_date ASC, name ASC`,
			{ horizon: deadlineHorizon },
		).map((r) => ({ ...r, days: daysBetween(t, r.date) }));

		const prereqs = all(
			`SELECT pr.id, pr.poc_id, p.name AS poc_name, p.color AS poc_color, p.company AS poc_company,
			        pr.title, pr.due_date, pr.client_action, pr.vendor_action, pr.lead_time
			 FROM poc_plan_prereqs pr
			 JOIN pocs p ON p.id = pr.poc_id
			 WHERE p.kind = 'poc' AND p.status = 'active'
			   AND pr.status = 'pending' AND pr.due_date IS NOT NULL AND pr.due_date <= @horizon
			 ORDER BY pr.due_date ASC, pr.sort_order ASC, pr.id ASC`,
			{ horizon: prereqHorizon },
		).map((r) => ({ ...r, days: daysBetween(t, r.due_date) }));

		const milestones = all(
			`SELECT ev.id, ev.poc_id, p.name AS poc_name, p.color AS poc_color, p.company AS poc_company,
			        ev.date, ev.phase, ev.title, ev.kind, ev.owner, ev.duration, ev.detail
			 FROM poc_plan_events ev
			 JOIN pocs p ON p.id = ev.poc_id
			 WHERE p.kind = 'poc' AND p.status = 'active'
			   AND ev.done = 0 AND ev.date IS NOT NULL AND ev.date >= @today AND ev.date <= @horizon
			 ORDER BY ev.date ASC, ev.sort_order ASC, ev.id ASC`,
			{ today: t, horizon: milestoneHorizon },
		)
			.filter((ev) => MILESTONE_KINDS.has(fold(ev.kind).trim()))
			.map((ev) => ({ ...ev, days: daysBetween(t, ev.date) }));

		return { deadlines, prereqs, milestones };
	}

	return { get, importPlan, remove, updatePrereq, updateKpi, updateEvent, alerts };
}
