// Estadísticas de actividad, follow-ups, PoCs, preventa (carga por owner, bloqueos, plazos) y RFPs.

import { addDays, daysBetween, isoWeek, parseDate, toDateStr, weekRange } from '../shared/dates.js';
import { cleanRegion, competitorsOf, isOpenPoc, OUTCOME_REASONS, pocCloseDate, REGION_KEYS, regionOf, rfpStage, sumByCurrency } from '../shared/pocs.js';

/**
 * Por qué se ganan, se pierden o se descartan: en cuántas aparece cada razón (de más a menos; las que no tienen
 * ninguna, al final como 'none') y en cuántas es la principal. Como una puede tener varias, el importe cuenta solo en
 * la principal, para no sumarlo dos veces.
 */
function reasonStats(outcome, list) {
	const keys = OUTCOME_REASONS[outcome].map((r) => r.key);
	const map = new Map();
	for (const p of list) {
		const reasons = p.outcome_reasons.filter((k) => keys.includes(k));
		(reasons.length ? reasons : ['none']).forEach((k, i) => {
			if (!map.has(k)) map.set(k, { all: [], main: [] });
			map.get(k).all.push(p);
			if (i === 0) map.get(k).main.push(p);
		});
	}
	return [...map]
		.map(([reason, x]) => ({
			reason,
			n: x.all.length,
			main: x.main.length,
			amounts: sumByCurrency(x.main),
			pocs: x.all.map((p) => ({ id: p.id, name: p.name })),
		}))
		.sort((a, b) => (a.reason === 'none') - (b.reason === 'none') || b.n - a.n || b.main - a.main || keys.indexOf(a.reason) - keys.indexOf(b.reason));
}

/** Cuenta en un periodo que empieza el día `from`: sigue en curso o se cerró desde entonces. */
export const inPeriod = (p, from) => isOpenPoc(p) || (p.closed_at ?? '') >= from;

export function createStats({ db, today, fold, accountNames, avgResponseDays, listPocs, VISIBLE, ACTIVE_POC, OPEN, HAS_OPEN_SUBS }) {
	const get = (sql, params = {}) => db.prepare(sql).get(params);
	const all = (sql, params = {}) => db.prepare(sql).all(params);

	const cleanWeeks = (n) => Math.min(104, Math.max(4, Number(n) || 12));
	/** Primer día del periodo: el lunes de hace `weeks` semanas, contando la actual. */
	const periodStart = (weeks) => addDays(weekRange(isoWeek(today())).start, -(cleanWeeks(weeks) - 1) * 7);

	function stats(weeksParam = 12, regionParam = null) {
		const weeks = cleanWeeks(weeksParam);
		const R = cleanRegion(regionParam);
		const t = today();
		const from = periodStart(weeks);
		const to = addDays(t, 1);
		const prevFrom = addDays(from, -weeks * 7);
		const P = { from, to, prevFrom, region: R, today: t };
		const RF = R ? 'AND region = @region' : '';

		// País de una tarea: el de su PoC o, si no tiene, el de la PoC de su misma cuenta (empresa).
		const accountCountry = (companyExpr) =>
			`(SELECT pp.country FROM pocs pp WHERE pp.country IS NOT NULL AND pp.company IS NOT NULL AND fold(pp.company) = fold(${companyExpr}) LIMIT 1)`;
		// Cada hecho de la bitácora con su semana, su cuenta y su región.
		const ACT = `WITH act AS (
			SELECT a.kind, a.channel, a.meta, a.occurred_at, a.item_id,
			       strftime('%G-W%V', a.occurred_at) AS week,
			       coalesce(nullif(i.company, ''), p.company) AS account,
			       region(coalesce(p.country, ${accountCountry('i.company')})) AS region
			FROM activity a
			LEFT JOIN items i ON i.id = a.item_id
			LEFT JOIN pocs p ON p.id = coalesce(i.poc_id, a.poc_id)
			WHERE a.kind <> 'created' AND (i.id IS NULL OR i.deleted_at IS NULL))`;
		const ITEM_REGION = `region(coalesce(p.country, ${accountCountry('i.company')}))`;
		const IRF = R ? `AND ${ITEM_REGION} = @region` : '';

		const count = (kind, a, b) =>
			get(`${ACT} SELECT COUNT(*) AS n FROM act WHERE kind = '${kind}' AND occurred_at >= @${a} AND occurred_at < @${b} ${RF}`, P).n;
		const totals = (a, b) => ({ done: count('done', a, b), touches: count('touch', a, b), replies: count('reply', a, b) });

		const byWeek = new Map(
			all(
				`${ACT} SELECT week, SUM(kind = 'done') AS done, SUM(kind = 'touch') AS touches, SUM(kind = 'reply') AS replies
				 FROM act WHERE occurred_at >= @from ${RF} GROUP BY week`,
				P,
			).map((r) => [r.week, r]),
		);
		const weekly = Array.from({ length: weeks }, (_, i) => {
			const w = isoWeek(addDays(from, i * 7));
			const r = byWeek.get(w);
			return { week: w, done: r?.done ?? 0, touches: r?.touches ?? 0, replies: r?.replies ?? 0 };
		});

		// De los follow-ups que tocaste en el periodo, cuántos han respondido después.
		const touched = all(
			`${ACT} SELECT item_id, min(occurred_at) AS first FROM act
			 WHERE kind = 'touch' AND item_id IS NOT NULL AND occurred_at >= @from AND occurred_at < @to ${RF} GROUP BY item_id`,
			P,
		);
		const repliesSince = all(`${ACT} SELECT item_id, occurred_at, meta FROM act WHERE kind = 'reply' AND occurred_at >= @from ${RF}`, P);
		const answered = touched.filter((x) => repliesSince.some((r) => r.item_id === x.item_id && r.occurred_at > x.first)).length;
		const periodReplies = repliesSince.filter((r) => r.occurred_at < to);

		const itemsFrom = `FROM items i LEFT JOIN pocs p ON p.id = i.poc_id LEFT JOIN items par ON par.id = i.parent_id`;
		const waitingNow = all(
			`SELECT i.waiting_since ${itemsFrom} WHERE ${VISIBLE} AND i.state = 'waiting' AND NOT ${HAS_OPEN_SUBS} AND ${ACTIVE_POC} ${IRF}`,
			P,
		);
		const buckets = [
			{ label: '0–3 días', level: 'ok', max: 3, n: 0 },
			{ label: '4–7 días', level: 'warn', max: 7, n: 0 },
			{ label: '8–14 días', level: 'late', max: 14, n: 0 },
			{ label: 'Más de 14', level: 'cold', max: Infinity, n: 0 },
		];
		for (const w of waitingNow) {
			const d = w.waiting_since ? daysBetween(w.waiting_since.slice(0, 10), t) : 0;
			buckets.find((b) => d <= b.max).n++;
		}

		const channels = all(
			`${ACT} SELECT coalesce(channel, 'none') AS channel, COUNT(*) AS n FROM act
			 WHERE kind = 'touch' AND occurred_at >= @from AND occurred_at < @to ${RF} GROUP BY channel ORDER BY n DESC`,
			P,
		);

		const names = accountNames();
		const accounts = all(
			`${ACT} SELECT fold(account) AS k, SUM(kind = 'touch') AS touches, SUM(kind = 'done') AS done, SUM(kind = 'reply') AS replies
			 FROM act WHERE kind IN ('touch', 'done', 'reply') AND occurred_at >= @from AND occurred_at < @to AND account IS NOT NULL ${RF}
			 GROUP BY k`,
			P,
		)
			.map((r) => ({ name: names.get(r.k.trim()) ?? r.k, touches: r.touches, done: r.done, replies: r.replies, total: r.touches + r.done + r.replies }))
			.sort((a, b) => b.total - a.total)
			.slice(0, 8);

		const activityByRegion = REGION_KEYS.map((region) => {
			const r = get(
				`${ACT} SELECT SUM(kind = 'touch') AS touches, SUM(kind = 'done') AS done, SUM(kind = 'reply') AS replies
				 FROM act WHERE occurred_at >= @from AND occurred_at < @to AND region = @r`,
				{ ...P, r: region },
			);
			return { region, touches: r.touches ?? 0, done: r.done ?? 0, replies: r.replies ?? 0 };
		});

		// ── PoCs ──
		// Lo que sigue en curso, tal y como está hoy; de lo concluido, solo lo que se cerró dentro del periodo.
		const allListed = listPocs().filter((p) => inPeriod(p, from));
		const allPocs = allListed.filter((p) => p.kind === 'poc');
		const inRegion = R ? allPocs.filter((p) => regionOf(p.country) === R) : allPocs;
		const inCourse = (list) => list.filter(isOpenPoc);
		const summary = (list) => {
			const n = (s) => list.filter((p) => p.status === s).length;
			const won = n('won');
			const lost = n('lost');
			const durations = list
				.filter((p) => p.status === 'finished' || p.status === 'won' || p.status === 'lost')
				.map((p) => ({ start: (p.start_date ?? p.created_at).slice(0, 10), end: (p.finished_at ?? p.closed_at)?.slice(0, 10) }))
				.filter((x) => x.end)
				.map((x) => daysBetween(x.start, x.end))
				.filter((d) => d >= 0);
			return {
				active: n('active'),
				paused: n('paused'),
				finished: n('finished'),
				won,
				lost,
				win_rate: won + lost ? Math.round((won / (won + lost)) * 100) : null,
				avg_days: durations.length ? Math.round(durations.reduce((x, y) => x + y, 0) / durations.length) : null,
				ended: durations.length,
				amounts: sumByCurrency(inCourse(list)),
				won_amounts: sumByCurrency(list.filter((p) => p.status === 'won')),
			};
		};
		// Iberia y LATAM salen siempre; DACH y las que no tienen país, si hay alguna (o si se está mirando esa región).
		const regions = REGION_KEYS
			.map((region) => ({ region, ...summary(allPocs.filter((p) => regionOf(p.country) === region)) }))
			.filter((r) => r.region === 'iberia' || r.region === 'latam' || r.region === R || r.active + r.paused + r.finished + r.won + r.lost > 0);

		const countryMap = new Map();
		for (const p of inCourse(inRegion)) {
			const k = p.country ?? 'none';
			if (!countryMap.has(k)) countryMap.set(k, []);
			countryMap.get(k).push(p);
		}
		const countries = [...countryMap]
			.map(([country, list]) => ({ country, region: regionOf(country === 'none' ? null : country), n: list.length, amounts: sumByCurrency(list) }))
			.sort((a, b) => (a.country === 'none') - (b.country === 'none') || b.n - a.n || a.country.localeCompare(b.country));

		const pocDays = inRegion
			.filter((p) => p.status === 'active' && p.start_date && p.start_date <= t)
			.map((p) => ({ id: p.id, name: p.name, color: p.color, country: p.country, region: regionOf(p.country), days: Math.max(0, daysBetween(p.start_date, t)) }))
			.sort((a, b) => b.days - a.days);

		const firstMonth = t.slice(0, 7);
		const monthKeys = Array.from({ length: 12 }, (_, i) => {
			const d = parseDate(`${firstMonth}-01`);
			d.setMonth(d.getMonth() + i);
			return toDateStr(d).slice(0, 7);
		});
		const closes = monthKeys.map((month) => {
			const list = inCourse(inRegion).filter((p) => pocCloseDate(p)?.slice(0, 7) === month);
			const by = (r) => list.filter((p) => regionOf(p.country) === r).length;
			return { month, iberia: by('iberia'), latam: by('latam'), dach: by('dach'), none: by('none'), amounts: sumByCurrency(list) };
		});
		const closesEarlier = inCourse(inRegion).filter((p) => pocCloseDate(p) && pocCloseDate(p).slice(0, 7) < firstMonth).length;

		// ── Preventa: carga por owner, adherencia a fecha fin prevista y bloqueos ──
		const ownerMap = new Map();
		for (const p of inCourse(inRegion)) {
			const owner = p.owner?.trim() || 'Sin owner';
			if (!ownerMap.has(owner)) ownerMap.set(owner, []);
			ownerMap.get(owner).push(p);
		}
		const byOwner = [...ownerMap]
			.map(([owner, list]) => {
				const active = list.filter((p) => p.status === 'active').length;
				const paused = list.filter((p) => p.status === 'paused').length;
				const finished = list.filter((p) => p.status === 'finished').length;
				return { owner, active, paused, finished, total: list.length, amounts: sumByCurrency(list) };
			})
			.sort((a, b) => b.active - a.active || b.total - a.total || a.owner.localeCompare(b.owner));

		const deviations = inRegion
			.filter((p) => (p.status === 'finished' || p.status === 'won' || p.status === 'lost') && p.target_end_date)
			.map((p) => {
				const end = (p.finished_at ?? p.closed_at)?.slice(0, 10);
				return end ? daysBetween(p.target_end_date, end) : null;
			})
			.filter((d) => d != null);
		const schedule = {
			measured: deviations.length,
			on_time: deviations.filter((d) => d <= 0).length,
			late: deviations.filter((d) => d > 0).length,
			avg_deviation_days: deviations.length ? Math.round(deviations.reduce((x, y) => x + y, 0) / deviations.length) : null,
			overdue_active: inRegion.filter((p) => p.status === 'active' && p.target_end_date && p.target_end_date < t).length,
		};

		const blockerRows = all(
			`SELECT b.owner_kind, b.created_at, b.resolved_at, p.country
			 FROM poc_blockers b JOIN pocs p ON p.id = b.poc_id
			 WHERE p.kind = 'poc' AND (b.resolved_at IS NULL OR b.resolved_at >= @from)`,
			{ from },
		).filter((b) => !R || regionOf(b.country) === R);
		const blockerDays = blockerRows.map((b) => Math.max(0, daysBetween(b.created_at.slice(0, 10), (b.resolved_at ?? t).slice(0, 10))));
		const blockerOwnerMap = new Map();
		blockerRows.forEach((b, idx) => {
			if (!blockerOwnerMap.has(b.owner_kind)) blockerOwnerMap.set(b.owner_kind, []);
			blockerOwnerMap.get(b.owner_kind).push({ ...b, days: blockerDays[idx] });
		});
		const blockersByOwner = [...blockerOwnerMap]
			.map(([owner, list]) => ({
				owner,
				open: list.filter((b) => !b.resolved_at).length,
				resolved: list.filter((b) => !!b.resolved_at).length,
				total: list.length,
				avg_days: Math.round(list.reduce((s, b) => s + b.days, 0) / list.length),
			}))
			.sort((a, b) => b.total - a.total || b.open - a.open);
		const blockers = {
			open: blockerRows.filter((b) => !b.resolved_at).length,
			resolved: blockerRows.filter((b) => !!b.resolved_at).length,
			avg_days: blockerDays.length ? Math.round(blockerDays.reduce((x, y) => x + y, 0) / blockerDays.length) : null,
			by_owner: blockersByOwner,
		};

		// ── RFPs ──
		const allRfps = allListed.filter((p) => p.kind === 'rfp');
		const rfpsInRegion = R ? allRfps.filter((p) => regionOf(p.country) === R) : allRfps;
		const rfpStages = rfpsInRegion.map((p) => ({ p, stage: rfpStage(p) }));
		const countRfp = (st) => rfpStages.filter((x) => x.stage === st).length;
		const rfpWon = countRfp('won');
		const rfpLost = countRfp('lost');
		const prepDays = rfpsInRegion
			.filter((p) => p.submitted_at)
			.map((p) => daysBetween(p.created_at.slice(0, 10), p.submitted_at))
			.filter((d) => d >= 0);
		const rfps = {
			preparing: countRfp('preparing'),
			submitted: countRfp('submitted'),
			won: rfpWon,
			lost: rfpLost,
			declined: countRfp('declined'),
			win_rate: rfpWon + rfpLost ? Math.round((rfpWon / (rfpWon + rfpLost)) * 100) : null,
			avg_prep_days: prepDays.length ? Math.round(prepDays.reduce((x, y) => x + y, 0) / prepDays.length) : null,
			active_amounts: sumByCurrency(rfpStages.filter((x) => x.stage === 'preparing' || x.stage === 'submitted').map((x) => x.p)),
			submitted_amounts: sumByCurrency(
				rfpStages.filter((x) => x.stage === 'submitted' || ((x.stage === 'won' || x.stage === 'lost') && !!x.p.submitted_at)).map((x) => x.p),
			),
			won_amounts: sumByCurrency(rfpStages.filter((x) => x.stage === 'won').map((x) => x.p)),
			reasons: Object.fromEntries(['won', 'lost', 'declined'].map((o) => [o, reasonStats(o, rfpStages.filter((x) => x.stage === o).map((x) => x.p))])),
		};

		// ── Competencia: contra quién se gana y se pierde (PoCs y RFPs concluidas en el periodo) ──
		const rivals = new Map();
		for (const p of [...inRegion, ...rfpsInRegion]) {
			if (isOpenPoc(p)) continue;
			for (const name of competitorsOf(p)) {
				const k = fold(name);
				if (!rivals.has(k)) rivals.set(k, { name, list: [] });
				rivals.get(k).list.push(p);
			}
		}
		const competitors = [...rivals.values()]
			.map(({ name, list }) => {
				const won = list.filter((p) => p.status === 'won');
				const lost = list.filter((p) => rfpStage(p) === 'lost');
				return {
					name,
					won: won.length,
					lost: lost.length,
					win_rate: won.length + lost.length ? Math.round((won.length / (won.length + lost.length)) * 100) : null,
					lost_amounts: sumByCurrency(lost),
					pocs: list.filter((p) => p.kind === 'poc').length,
					rfps: list.filter((p) => p.kind === 'rfp').length,
				};
			})
			.sort((a, b) => b.lost - a.lost || b.won - a.won || a.name.localeCompare(b.name, 'es'));

		return {
			weeks,
			region: R ?? 'all',
			from,
			to: t,
			totals: totals('from', 'to'),
			previous: totals('prevFrom', 'from'),
			response: {
				touched: touched.length,
				answered,
				rate: touched.length ? Math.round((answered / touched.length) * 100) : null,
				avg_days: avgResponseDays(periodReplies),
			},
			now: {
				mine: get(`SELECT COUNT(*) AS n ${itemsFrom} WHERE ${VISIBLE} AND ${ACTIVE_POC} AND i.state = 'todo' AND NOT ${HAS_OPEN_SUBS} ${IRF}`, P).n,
				waiting: waitingNow.length,
				overdue: get(`SELECT COUNT(*) AS n ${itemsFrom} WHERE ${VISIBLE} AND ${ACTIVE_POC} AND ${OPEN} AND i.due_date < @today ${IRF}`, P).n,
			},
			weekly,
			waiting_buckets: buckets.map(({ label, level, n }) => ({ label, level, n })),
			channels,
			accounts,
			activity_by_region: activityByRegion,
			pocs: summary(inRegion),
			poc_reasons: Object.fromEntries(['won', 'lost'].map((o) => [o, reasonStats(o, inRegion.filter((p) => p.status === o))])),
			competitors,
			regions,
			countries,
			poc_days: pocDays,
			closes,
			closes_earlier: closesEarlier,
			presales: {
				by_owner: byOwner,
				schedule,
				blockers,
			},
			rfps,
		};
	}

	return { stats, periodStart };
}
