// Agenda multi-PoC: 7 días, 30 días y calendario mensual reuniendo tareas, hitos de planes de PoC,
// prerrequisitos, fechas de inicio/fin previsto de PoCs y fechas límite de RFPs.

import {
	CalendarDays,
	ChevronLeft,
	ChevronRight,
	ExternalLink,
	Flag,
	ListChecks,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { addDays, daysBetween, formatDay, isoDow, parseDate, toDateStr } from '../../shared/dates.js';
import { fold } from '../../shared/quickparse.js';
import { useActions, useAgenda, useToday } from '../api/hooks';
import type { AgendaMilestone, AgendaPlanEvent, AgendaPlanPrereq, Item } from '../api/types';
import { Checkbox, Chip, EmptyState, PocDot } from '../components/bits';
import { Composer } from '../components/Composer';
import { Group, TaskList } from '../components/TaskList';
import { Button, IconButton } from '../components/ui';
import { capFirst, cx, longDate, plural } from '../lib/format';
import { usePersistentState } from '../lib/pocs';
import { useUI } from '../lib/store';
import { useListIds, ViewBody, ViewHeader } from './common';

type AgendaMode = '7d' | '30d' | 'month';

const MODES: { value: AgendaMode; label: string }[] = [
	{ value: '7d', label: '7 días' },
	{ value: '30d', label: '30 días' },
	{ value: 'month', label: 'Calendario' },
];

const WEEKDAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const MONTH_YEAR = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric' });

function monthBounds(ym: string) {
	const [y, m] = ym.split('-').map(Number);
	const first = `${ym}-01`;
	const last = toDateStr(new Date(y, m, 0));
	const from = addDays(first, -(isoDow(first) - 1));
	const to = addDays(last, 7 - isoDow(last));
	return { from, to };
}

function shiftMonth(ym: string, delta: number) {
	const [y, m] = ym.split('-').map(Number);
	const d = new Date(y, m - 1 + delta, 1);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function daysRange(from: string, to: string) {
	const n = daysBetween(from, to) + 1;
	return Array.from({ length: Math.max(0, n) }, (_, i) => addDays(from, i));
}

function milestoneTone(m: AgendaMilestone): 'danger' | 'warn' | 'accent' | 'teal' {
	if (m.kind === 'rfp_submission' || m.kind === 'poc_end') return 'warn';
	if (m.kind === 'rfp_questions') return 'teal';
	return 'accent';
}

function DayMilestoneRow({ m }: { m: AgendaMilestone }) {
	const go = useUI((s) => s.go);
	return (
		<div
			role="button"
			onClick={() => go({ kind: 'poc', id: m.poc_id })}
			className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 transition-colors hover:bg-hover"
		>
			<span className="flex size-[18px] shrink-0 items-center justify-center">
				<Flag className={cx('size-3.5', m.kind.startsWith('rfp') ? 'text-warn' : 'text-accent-text')} />
			</span>
			<div className="min-w-0 flex-1 truncate text-[13.5px]">
				<span className="font-medium">{m.poc_name}</span>
				<span className="text-fg-3"> · {m.label}</span>
			</div>
			<Chip tone={milestoneTone(m)}>{m.kind.startsWith('rfp') ? 'RFP' : 'PoC'}</Chip>
			<ExternalLink className="size-3.5 shrink-0 text-fg-3" />
		</div>
	);
}

function DayPrereqRow({ pr }: { pr: AgendaPlanPrereq }) {
	const a = useActions();
	const go = useUI((s) => s.go);
	const done = pr.status === 'done';
	return (
		<div
			role="button"
			onClick={() => go({ kind: 'poc', id: pr.poc_id })}
			className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 transition-colors hover:bg-hover"
		>
			<Checkbox
				checked={done}
				onToggle={() => a.updatePlanPrereq(pr.id, { status: done ? 'pending' : 'done' })}
				label={done ? 'Marcar prerrequisito como pendiente' : 'Marcar prerrequisito como hecho'}
			/>
			<div className="min-w-0 flex-1">
				<div className="flex items-center gap-1.5 truncate text-[13.5px]">
					<PocDot color={pr.poc_color} className="size-1.5" />
					<span className="font-medium">{pr.poc_name}</span>
					<span className="text-fg-3">·</span>
					<span className={cx('truncate', done && 'text-fg-3 line-through')}>{pr.title}</span>
				</div>
				{pr.lead_time && <div className="text-[11.5px] text-fg-3">Plazo técnico: {pr.lead_time}</div>}
			</div>
			<Chip tone={done ? 'ok' : 'warn'} icon={<ListChecks />}>
				Prerrequisito
			</Chip>
		</div>
	);
}

function DayPlanEventRow({ ev }: { ev: AgendaPlanEvent }) {
	const a = useActions();
	const go = useUI((s) => s.go);
	const holiday = fold(ev.kind).trim() === 'festivo';
	return (
		<div
			role="button"
			onClick={() => go({ kind: 'poc', id: ev.poc_id })}
			className={cx('flex items-center gap-2.5 rounded-xl px-2.5 py-2 transition-colors hover:bg-hover', (ev.done || holiday) && 'opacity-70')}
		>
			<Checkbox
				checked={ev.done}
				onToggle={() => a.updatePlanEvent(ev.id, { done: !ev.done })}
				label={ev.done ? 'Marcar actividad como pendiente' : 'Marcar actividad como hecha'}
			/>
			<div className="min-w-0 flex-1">
				<div className="flex items-center gap-1.5 truncate text-[13.5px]">
					<PocDot color={ev.poc_color} className="size-1.5" />
					<span className="font-medium">{ev.poc_name}</span>
					<span className="text-fg-3">·</span>
					<span className={cx('truncate', ev.done && 'text-fg-3 line-through')}>{ev.title}</span>
				</div>
				{(ev.owner || ev.duration) && (
					<div className="truncate text-[11.5px] text-fg-3">
						{[ev.owner, ev.duration].filter(Boolean).join(' · ')}
					</div>
				)}
			</div>
			<Chip tone={fold(ev.kind).trim() === 'hito' ? 'accent' : 'neutral'}>{ev.kind}</Chip>
		</div>
	);
}

interface DayBucket {
	milestones: AgendaMilestone[];
	prereqs: AgendaPlanPrereq[];
	events: AgendaPlanEvent[];
	items: Item[];
}

function DayContent({ date, bucket, today }: { date: string; bucket: DayBucket; today: string }) {
	const opts = { showPoc: true, showCategory: true, sortable: false, listKey: 'upcoming', nested: false };
	return (
		<div className="space-y-0.5">
			{bucket.milestones.map((m) => (
				<DayMilestoneRow key={m.id} m={m} />
			))}
			{bucket.prereqs.map((pr) => (
				<DayPrereqRow key={`pr-${pr.id}`} pr={pr} />
			))}
			{bucket.events.map((ev) => (
				<DayPlanEventRow key={`ev-${ev.id}`} ev={ev} />
			))}
			{bucket.items.length > 0 && <TaskList items={bucket.items} today={today} options={opts} />}
			{!bucket.milestones.length && !bucket.prereqs.length && !bucket.events.length && !bucket.items.length && (
				<div className="px-2.5 py-3 text-[12.5px] text-fg-3">Nada programado para el {formatDay(date, today)}.</div>
			)}
		</div>
	);
}

export function AgendaView() {
	const today = useToday();
	const [pref, setPref] = usePersistentState<{ mode: AgendaMode }>('zd.agenda.mode', { mode: '7d' });
	const mode = pref.mode;
	const [monthCursor, setMonthCursor] = useState(() => today.slice(0, 7));
	const [selectedDay, setSelectedDay] = useState(() => today);
	const [showTasks, setShowTasks] = useState(true);
	const [showPlan, setShowPlan] = useState(true);
	const [showRfps, setShowRfps] = useState(true);
	const [pocFilter, setPocFilter] = useState<string>('all');

	const range = useMemo(() => {
		if (mode === '7d') return { from: addDays(today, 1), to: addDays(today, 7) };
		if (mode === '30d') return { from: today, to: addDays(today, 30) };
		return monthBounds(monthCursor);
	}, [mode, today, monthCursor]);

	const { data, isLoading } = useAgenda(range.from, range.to);

	const pocOptions = useMemo(() => {
		const map = new Map<number, string>();
		for (const i of data?.items ?? []) if (i.poc_id && i.poc_name) map.set(i.poc_id, i.poc_name);
		for (const e of data?.plan_events ?? []) map.set(e.poc_id, e.poc_name);
		for (const pr of data?.plan_prereqs ?? []) map.set(pr.poc_id, pr.poc_name);
		for (const m of data?.milestones ?? []) map.set(m.poc_id, m.poc_name);
		return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1], 'es'));
	}, [data]);

	const pocIdFilter = pocFilter === 'all' ? null : Number(pocFilter);

	const filtered = useMemo(() => {
		const matchPoc = (id: number | null) => pocIdFilter == null || id === pocIdFilter;
		const items = showTasks ? (data?.items ?? []).filter((i) => matchPoc(i.poc_id)) : [];
		const events = showPlan ? (data?.plan_events ?? []).filter((e) => matchPoc(e.poc_id)) : [];
		const prereqs = showPlan ? (data?.plan_prereqs ?? []).filter((p) => matchPoc(p.poc_id)) : [];
		const milestones = (data?.milestones ?? []).filter((m) => {
			if (!matchPoc(m.poc_id)) return false;
			return m.kind.startsWith('rfp_') ? showRfps : showPlan;
		});
		return { items, events, prereqs, milestones };
	}, [data, showTasks, showPlan, showRfps, pocIdFilter]);

	const byDay = useMemo(() => {
		const map = new Map<string, DayBucket>();
		const ensure = (d: string) => {
			let b = map.get(d);
			if (!b) {
				b = { milestones: [], prereqs: [], events: [], items: [] };
				map.set(d, b);
			}
			return b;
		};
		for (const m of filtered.milestones) ensure(m.date).milestones.push(m);
		for (const pr of filtered.prereqs) if (pr.due_date) ensure(pr.due_date).prereqs.push(pr);
		for (const ev of filtered.events) if (ev.date) ensure(ev.date).events.push(ev);
		for (const it of filtered.items) if (it.due_date) ensure(it.due_date).items.push(it);
		return map;
	}, [filtered]);

	const days = useMemo(() => daysRange(range.from, range.to), [range]);
	const activeDay = selectedDay >= range.from && selectedDay <= range.to ? selectedDay : today >= range.from && today <= range.to ? today : `${monthCursor}-01`;
	const activeDayBucket: DayBucket = byDay.get(activeDay) ?? { milestones: [], prereqs: [], events: [], items: [] };
	useListIds(mode === 'month' ? activeDayBucket.items.map((i) => i.id) : filtered.items.map((i) => i.id));

	const totalCount = filtered.items.length + filtered.events.length + filtered.prereqs.length + filtered.milestones.length;
	const nonEmptyDays = days.filter((d) => byDay.has(d));

	return (
		<>
			<ViewHeader
				icon={<CalendarDays />}
				iconClass="bg-danger-soft text-danger"
				title="Agenda"
				subtitle={
					isLoading
						? ' '
						: mode === 'month'
							? capFirst(MONTH_YEAR.format(parseDate(`${monthCursor}-01`)))
							: `${plural(totalCount, 'hito o tarea', 'hitos y tareas')} · ${mode === '7d' ? 'próximos 7 días' : 'próximos 30 días'}`
				}
				right={
					<div className="flex flex-wrap items-center gap-2">
						<div className="flex gap-0.5 rounded-lg bg-hover p-0.5">
							{MODES.map((m) => (
								<button
									key={m.value}
									type="button"
									onClick={() => setPref({ mode: m.value })}
									className={cx(
										'h-6.5 rounded-md px-2.5 text-[12px] font-medium transition-colors',
										mode === m.value ? 'bg-raised text-fg shadow-sm' : 'text-fg-3 hover:text-fg-2',
									)}
								>
									{m.label}
								</button>
							))}
						</div>
					</div>
				}
			/>
			<ViewBody className={mode === 'month' ? 'max-w-[980px]' : undefined}>
				<div className="mb-4 flex flex-wrap items-center gap-2">
					<div className="flex gap-1">
						{[
							{ on: showTasks, set: setShowTasks, label: 'Tareas' },
							{ on: showPlan, set: setShowPlan, label: 'Planes PoC' },
							{ on: showRfps, set: setShowRfps, label: 'RFPs' },
						].map((f) => (
							<button
								key={f.label}
								type="button"
								onClick={() => f.set(!f.on)}
								className={cx(
									'h-7 rounded-lg px-2.5 text-[12px] font-medium transition-colors',
									f.on ? 'bg-accent-soft text-accent-text' : 'bg-hover text-fg-3 hover:text-fg-2',
								)}
							>
								{f.label}
							</button>
						))}
					</div>
					{pocOptions.length > 0 && (
						<select
							value={pocFilter}
							onChange={(e) => setPocFilter(e.target.value)}
							aria-label="Filtrar por PoC o RFP"
							className="h-7 rounded-lg bg-hover px-2 text-[12px] text-fg outline-none focus:ring-2 focus:ring-accent/40"
						>
							<option value="all">Todas las PoCs y RFPs</option>
							{pocOptions.map(([id, name]) => (
								<option key={id} value={String(id)}>
									{name}
								</option>
							))}
						</select>
					)}
					{mode === 'month' && (
						<div className="ml-auto flex items-center gap-1">
							<IconButton label="Mes anterior" onClick={() => setMonthCursor(shiftMonth(monthCursor, -1))}>
								<ChevronLeft className="size-4" />
							</IconButton>
							<Button
								size="xs"
								onClick={() => {
									setMonthCursor(today.slice(0, 7));
									setSelectedDay(today);
								}}
							>
								Hoy
							</Button>
							<IconButton label="Mes siguiente" onClick={() => setMonthCursor(shiftMonth(monthCursor, 1))}>
								<ChevronRight className="size-4" />
							</IconButton>
						</div>
					)}
				</div>

				{mode !== 'month' ? (
					<>
						<Composer
							defaults={{ category: 'task', due_date: addDays(today, 1), ...(pocIdFilter ? { category: 'poc', poc_id: pocIdFilter } : {}) }}
							placeholder="Añadir para mañana… o escribe la fecha: «Preparar demo jueves»"
						/>
						{!isLoading && !nonEmptyDays.length && (
							<EmptyState icon={<CalendarDays />} title="Agenda despejada">
								Nada programado en este horizonte con los filtros actuales.
							</EmptyState>
						)}
						{nonEmptyDays.map((d) => {
							const bucket = byDay.get(d)!;
							const count = bucket.milestones.length + bucket.prereqs.length + bucket.events.length + bucket.items.length;
							const diff = daysBetween(today, d);
							const title = diff === 0 ? `Hoy · ${longDate(d)}` : diff === 1 ? `Mañana · ${longDate(d)}` : capFirst(longDate(d));
							return (
								<Group key={d} title={title} count={count} tone={diff === 0 ? 'accent' : undefined}>
									<DayContent date={d} bucket={bucket} today={today} />
								</Group>
							);
						})}
					</>
				) : (
					<div className="space-y-5">
						<div className="overflow-hidden rounded-2xl border border-line bg-raised shadow-card">
							<div className="grid grid-cols-7 border-b border-line bg-hover/50">
								{WEEKDAYS.map((w) => (
									<div key={w} className="px-2.5 py-2 text-[11px] font-semibold tracking-wide text-fg-3 uppercase">
										{w}
									</div>
								))}
							</div>
							<div className="grid grid-cols-7 divide-x divide-y divide-line">
								{days.map((d) => {
									const inMonth = d.slice(0, 7) === monthCursor;
									const isToday = d === today;
									const isSelected = d === activeDay;
									const b = byDay.get(d);
									const pills = [
										...(b?.milestones.map((m) => ({ key: m.id, color: m.poc_color, text: `${m.poc_name} · ${m.label}` })) ?? []),
										...(b?.prereqs.map((p) => ({ key: `p-${p.id}`, color: p.poc_color, text: `${p.poc_name}: ${p.title}` })) ?? []),
										...(b?.events.map((e) => ({ key: `e-${e.id}`, color: e.poc_color, text: `${e.poc_name}: ${e.title}` })) ?? []),
										...(b?.items.map((i) => ({ key: `i-${i.id}`, color: i.poc_color, text: i.title })) ?? []),
									];
									return (
										<button
											key={d}
											type="button"
											onClick={() => setSelectedDay(d)}
											className={cx(
												'flex min-h-[92px] min-w-0 flex-col items-stretch p-1.5 text-left transition-colors hover:bg-hover/60',
												!inMonth && 'bg-hover/25 opacity-55',
												isSelected && 'bg-accent-soft/35 ring-2 ring-accent/60 ring-inset',
											)}
										>
											<div className="mb-1 flex items-center justify-between">
												<span
													className={cx(
														'inline-flex size-5 items-center justify-center rounded-full text-[11.5px] font-medium tabular-nums',
														isToday ? 'bg-accent font-semibold text-accent-fg' : 'text-fg-2',
													)}
												>
													{Number(d.slice(8, 10))}
												</span>
												{pills.length > 0 && <span className="text-[10px] text-fg-3 tabular-nums">{pills.length}</span>}
											</div>
											<div className="space-y-0.5 overflow-hidden">
												{pills.slice(0, 3).map((pill) => (
													<div key={pill.key} className="flex items-center gap-1 rounded bg-hover px-1 py-0.5 text-[10.5px] leading-tight">
														<PocDot color={pill.color} className="size-1.5" />
														<span className="min-w-0 flex-1 truncate text-fg-2">{pill.text}</span>
													</div>
												))}
												{pills.length > 3 && <div className="px-1 text-[10px] text-fg-3">+{pills.length - 3} más</div>}
											</div>
										</button>
									);
								})}
							</div>
						</div>

						<div className="rounded-2xl border border-line bg-raised p-4 shadow-card">
							<div className="mb-3 flex items-center justify-between">
								<h2 className="font-display text-[15px] font-semibold">{capFirst(longDate(activeDay))}</h2>
								<span className="text-[12px] text-fg-3">
									{plural(
										activeDayBucket.milestones.length +
											activeDayBucket.prereqs.length +
											activeDayBucket.events.length +
											activeDayBucket.items.length,
										'elemento',
										'elementos',
									)}
								</span>
							</div>
							<Composer
								defaults={{ category: 'task', due_date: activeDay, ...(pocIdFilter ? { category: 'poc', poc_id: pocIdFilter } : {}) }}
								placeholder={`Añadir para el ${formatDay(activeDay, today)}…`}
							/>
							<DayContent date={activeDay} bucket={activeDayBucket} today={today} />
						</div>
					</div>
				)}
			</ViewBody>
		</>
	);
}
