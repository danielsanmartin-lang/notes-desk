// Agenda multi-PoC más allá de 7 días: reúne en un rango [from, to] tareas/follow-ups,
// actividades y prerrequisitos de planes de PoC, inicios/fines previstos y fechas límite de RFPs.

import { addDays, daysBetween, isValidDate } from '../shared/dates.js';

export function createAgenda({ db, today, bad, ITEM_SELECT, VISIBLE, ACTIVE_POC, OPEN, HAS_OPEN_SUBS, itemOut, withSubs }) {
	const all = (sql, params = {}) => db.prepare(sql).all(params);

	function agenda({ from: rawFrom, to: rawTo } = {}) {
		const from = rawFrom || today();
		const to = rawTo || addDays(from, 30);
		if (!isValidDate(from) || !isValidDate(to)) throw bad('Fecha no válida');
		if (from > to) throw bad('La fecha inicial no puede ser posterior a la final');
		if (daysBetween(from, to) > 120) throw bad('El rango máximo es de 120 días');

		const items = withSubs(
			all(
				`${ITEM_SELECT}
				 WHERE ${VISIBLE} AND ${ACTIVE_POC} AND ${OPEN}
				   AND i.due_date IS NOT NULL AND i.due_date >= @from AND i.due_date <= @to
				   AND NOT ${HAS_OPEN_SUBS}
				 ORDER BY i.due_date, i.sort_order, i.id`,
				{ from, to },
			).map(itemOut),
		);

		const plan_events = all(
			`SELECT ev.*, p.name AS poc_name, p.color AS poc_color, p.company AS poc_company
			 FROM poc_plan_events ev
			 JOIN pocs p ON p.id = ev.poc_id
			 WHERE p.kind = 'poc' AND p.status IN ('active', 'paused')
			   AND ev.date IS NOT NULL AND ev.date >= @from AND ev.date <= @to
			 ORDER BY ev.date ASC, ev.sort_order ASC, ev.id ASC`,
			{ from, to },
		).map((r) => ({ ...r, done: !!r.done }));

		const plan_prereqs = all(
			`SELECT pr.*, p.name AS poc_name, p.color AS poc_color, p.company AS poc_company
			 FROM poc_plan_prereqs pr
			 JOIN pocs p ON p.id = pr.poc_id
			 WHERE p.kind = 'poc' AND p.status = 'active'
			   AND pr.due_date IS NOT NULL AND pr.due_date >= @from AND pr.due_date <= @to
			 ORDER BY pr.due_date ASC, pr.sort_order ASC, pr.id ASC`,
			{ from, to },
		);

		const pocs = all(
			`SELECT id, kind, name, color, company, status, start_date, target_end_date,
			        questions_deadline, submission_deadline, award_date, submitted_at
			 FROM pocs
			 WHERE status IN ('active', 'paused')`,
		);

		const milestones = [];
		const pushMilestone = (poc, kind, date, label) => {
			if (date && date >= from && date <= to) {
				milestones.push({
					id: `${kind}-${poc.id}`,
					kind,
					poc_id: poc.id,
					poc_name: poc.name,
					poc_color: poc.color,
					poc_company: poc.company,
					date,
					label,
				});
			}
		};

		for (const p of pocs) {
			if (p.kind === 'poc') {
				pushMilestone(p, 'poc_start', p.start_date, 'Inicio de PoC');
				pushMilestone(p, 'poc_end', p.target_end_date, 'Fin previsto de PoC');
			} else if (p.kind === 'rfp' && p.status === 'active') {
				if (!p.submitted_at) {
					pushMilestone(p, 'rfp_questions', p.questions_deadline, 'Límite de preguntas RFP');
					pushMilestone(p, 'rfp_submission', p.submission_deadline, 'Entrega de RFP');
				}
				pushMilestone(p, 'rfp_award', p.award_date, 'Adjudicación prevista RFP');
			}
		}

		milestones.sort((a, b) => a.date.localeCompare(b.date) || a.poc_name.localeCompare(b.poc_name));

		return { from, to, items, plan_events, plan_prereqs, milestones };
	}

	return { agenda };
}
