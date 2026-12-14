// Plan vivo de la PoC importado desde PoC Planner (.xlsx): prerrequisitos, fases, KPIs y resumen.
// Cualquier punto se puede bajar a tarea de la PoC en un clic; al re-importar se conservan checks y comentarios.

import {
	ArrowUpRight,
	CalendarRange,
	CheckCircle2,
	Ellipsis,
	FileSpreadsheet,
	ListChecks,
	RefreshCw,
	Target,
	Trash2,
	Upload,
} from 'lucide-react';
import { useMemo, useRef, useState, type DragEvent } from 'react';
import { toast } from 'sonner';
import { daysBetween, formatDay } from '../../shared/dates.js';
import { fold } from '../../shared/quickparse.js';
import { useActions } from '../api/hooks';
import type { KpiResult, Poc, PocPlan as PocPlanData, PocPlanEvent, PocPlanKpi, PocPlanPrereq } from '../api/types';
import { cx, plural } from '../lib/format';
import { useUI } from '../lib/store';
import { Checkbox, Chip } from './bits';
import { Button, Confirm, IconButton, Menu, MenuItem, SectionTitle, useDraft } from './ui';

type PlanTab = 'prereqs' | 'events' | 'kpis' | 'summary';
type EventFilter = 'all' | 'milestones' | 'pending';

const KPI_OPTIONS: { value: KpiResult; label: string; activeClass: string }[] = [
	{ value: 'pending', label: 'Pendiente', activeClass: 'bg-raised text-fg shadow-sm' },
	{ value: 'pass', label: 'Correcto', activeClass: 'bg-ok-soft text-ok' },
	{ value: 'issue', label: 'Incidencia', activeClass: 'bg-danger-soft text-danger' },
	{ value: 'na', label: 'N/A', activeClass: 'bg-hover text-fg-2' },
];

const MILESTONE_KINDS = new Set(['hito', 'sesion', 'reunion de seguimiento']);

function eventKindTone(kind: string): 'accent' | 'teal' | 'warn' | 'neutral' {
	const k = fold(kind).trim();
	if (k === 'hito') return 'accent';
	if (k === 'sesion' || k === 'reunion de seguimiento') return 'teal';
	if (k === 'lanzamiento') return 'warn';
	return 'neutral';
}

function PrereqRow({
	pocId,
	prereq,
	today,
	onCreateTask,
}: {
	pocId: number;
	prereq: PocPlanPrereq;
	today: string;
	onCreateTask: (title: string, due: string | null, notes: string | null) => void;
}) {
	const a = useActions();
	const done = prereq.status === 'done';
	const notes = useDraft(prereq.notes, (v) => a.updatePlanPrereq(prereq.id, { notes: v || null }));
	const diff = prereq.due_date ? daysBetween(today, prereq.due_date) : null;
	const dueTone = !done && diff != null ? (diff <= 0 ? 'danger' : diff <= 3 ? 'warn' : 'neutral') : 'neutral';

	const taskNotes = [
		prereq.client_action && `Cliente: ${prereq.client_action}`,
		prereq.vendor_action && `Zepo: ${prereq.vendor_action}`,
		prereq.lead_time && `Plazo técnico: ${prereq.lead_time}`,
	]
		.filter(Boolean)
		.join('\n');

	return (
		<div className={cx('group rounded-xl border border-line px-3 py-2.5 transition-colors', done ? 'bg-hover/40' : 'bg-raised')}>
			<div className="flex items-start gap-2.5">
				<div className="pt-0.5">
					<Checkbox
						checked={done}
						onToggle={() => a.updatePlanPrereq(prereq.id, { status: done ? 'pending' : 'done' })}
						label={done ? 'Marcar prerrequisito como pendiente' : 'Marcar prerrequisito como hecho'}
					/>
				</div>
				<div className="min-w-0 flex-1">
					<div className="flex flex-wrap items-center gap-1.5">
						{prereq.num != null && <span className="text-[11px] font-semibold text-fg-3 tabular-nums">#{prereq.num}</span>}
						<span className={cx('text-[13px] font-medium', done && 'text-fg-3 line-through')}>{prereq.title}</span>
						{prereq.due_date && (
							<Chip tone={dueTone} title={`Fecha límite: ${prereq.due_date}`}>
								Límite {formatDay(prereq.due_date, today)}
							</Chip>
						)}
						{prereq.lead_time && <Chip tone="ghost">{prereq.lead_time}</Chip>}
					</div>
					{(prereq.client_action || prereq.vendor_action) && (
						<div className="mt-1.5 space-y-0.5 text-[12px] leading-4.5 text-fg-2">
							{prereq.client_action && (
								<div>
									<span className="font-medium text-fg-3">Cliente: </span>
									{prereq.client_action}
								</div>
							)}
							{prereq.vendor_action && (
								<div>
									<span className="font-medium text-fg-3">Zepo: </span>
									{prereq.vendor_action}
								</div>
							)}
						</div>
					)}
					<input
						{...notes}
						onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
						placeholder="Notas de seguimiento…"
						className="mt-1.5 h-6 w-full rounded-md bg-transparent px-1.5 text-[12px] text-fg-2 outline-none placeholder:text-fg-3 hover:bg-hover focus:bg-hover"
					/>
				</div>
				{!done && (
					<button
						type="button"
						onClick={() => onCreateTask(prereq.title, prereq.due_date, taskNotes || null)}
						title={`Crear tarea en la PoC #${pocId}`}
						className="hidden h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-accent-text group-hover:inline-flex hover:bg-accent-soft"
					>
						<ArrowUpRight className="size-3" /> Tarea
					</button>
				)}
			</div>
		</div>
	);
}

function EventRow({
	ev,
	today,
	onCreateTask,
}: {
	ev: PocPlanEvent;
	today: string;
	onCreateTask: (title: string, due: string | null, notes: string | null) => void;
}) {
	const a = useActions();
	const holiday = fold(ev.kind).trim() === 'festivo';
	const taskNotes = [ev.detail, ev.expected && `Resultado esperado: ${ev.expected}`].filter(Boolean).join('\n');

	return (
		<div className={cx('group flex items-start gap-2.5 rounded-xl px-2.5 py-2 transition-colors hover:bg-hover', (ev.done || holiday) && 'opacity-70')}>
			<div className="pt-0.5">
				<Checkbox
					checked={ev.done}
					onToggle={() => a.updatePlanEvent(ev.id, { done: !ev.done })}
					label={ev.done ? 'Marcar actividad como pendiente' : 'Marcar actividad como hecha'}
				/>
			</div>
			<div className="w-20 shrink-0 pt-0.5 text-[11.5px] text-fg-3 tabular-nums">
				{ev.date ? formatDay(ev.date, today) : ev.day_label ?? '—'}
			</div>
			<div className="min-w-0 flex-1">
				<div className="flex flex-wrap items-center gap-1.5">
					<Chip tone={eventKindTone(ev.kind)}>{ev.kind}</Chip>
					<span className={cx('text-[13px] font-medium', ev.done && 'text-fg-3 line-through')}>{ev.title}</span>
					{ev.owner && <span className="text-[11.5px] text-fg-3">· {ev.owner}</span>}
					{ev.duration && <span className="text-[11.5px] text-fg-3">· {ev.duration}</span>}
				</div>
				{ev.detail && <p className="mt-0.5 text-[12px] leading-4.5 text-fg-2">{ev.detail}</p>}
				{ev.expected && (
					<p className="mt-0.5 text-[11.5px] text-fg-3">
						<span className="font-medium">Esperado:</span> {ev.expected}
					</p>
				)}
			</div>
			{!ev.done && !holiday && (
				<button
					type="button"
					onClick={() => onCreateTask(ev.title, ev.date, taskNotes || null)}
					title="Bajar esta actividad a la lista de tareas de la PoC"
					className="hidden h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-accent-text group-hover:inline-flex hover:bg-accent-soft"
				>
					<ArrowUpRight className="size-3" /> Tarea
				</button>
			)}
		</div>
	);
}

function KpiRow({ kpi }: { kpi: PocPlanKpi }) {
	const a = useActions();
	const comments = useDraft(kpi.comments, (v) => a.updatePlanKpi(kpi.id, { comments: v || null }));

	return (
		<div className="rounded-xl border border-line bg-raised px-3 py-2.5">
			<div className="flex flex-wrap items-start justify-between gap-2">
				<div className="min-w-0 flex-1">
					<div className="text-[13px] font-medium text-fg">{kpi.name}</div>
					{kpi.how_to_verify && <div className="mt-0.5 text-[12px] text-fg-2">{kpi.how_to_verify}</div>}
					{kpi.criteria && (
						<div className="mt-0.5 text-[11.5px] text-fg-3">
							<span className="font-medium">Criterio:</span> {kpi.criteria}
						</div>
					)}
				</div>
				<div className="inline-flex shrink-0 gap-0.5 rounded-lg bg-hover p-0.5">
					{KPI_OPTIONS.map((o) => (
						<button
							key={o.value}
							type="button"
							onClick={() => kpi.result !== o.value && a.updatePlanKpi(kpi.id, { result: o.value })}
							className={cx(
								'h-6 rounded-md px-2 text-[11.5px] font-medium transition-colors',
								kpi.result === o.value ? o.activeClass : 'text-fg-3 hover:text-fg-2',
							)}
						>
							{o.label}
						</button>
					))}
				</div>
			</div>
			<input
				{...comments}
				onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
				placeholder="Comentarios / evidencia…"
				className="mt-1.5 h-6 w-full rounded-md bg-transparent px-1.5 text-[12px] text-fg-2 outline-none placeholder:text-fg-3 hover:bg-hover focus:bg-hover"
			/>
		</div>
	);
}

export function PocPlan({ poc, plan, today }: { poc: Poc; plan: PocPlanData | null; today: string }) {
	const a = useActions();
	const select = useUI((s) => s.select);
	const inputRef = useRef<HTMLInputElement>(null);
	const [tab, setTab] = useState<PlanTab>('prereqs');
	const [eventFilter, setEventFilter] = useState<EventFilter>('all');
	const [dragging, setDragging] = useState(false);
	const [uploading, setUploading] = useState(false);
	const [confirmRemove, setConfirmRemove] = useState(false);

	const handleFiles = async (files: FileList | File[] | null | undefined) => {
		const file = files ? Array.from(files)[0] : null;
		if (!file) return;
		if (!file.name.toLowerCase().endsWith('.xlsx')) {
			toast.error('El plan tiene que ser un archivo .xlsx de PoC Planner');
			return;
		}
		setUploading(true);
		try {
			const res = await a.importPocPlan(poc.id, file);
			const preserved = res.preserved.prereqs + res.preserved.kpis;
			toast.success(res.updated ? 'Plan de PoC actualizado' : 'Plan de PoC importado', {
				description: res.updated && preserved > 0
					? `Se conservaron ${plural(res.preserved.prereqs, 'prerrequisito', 'prerrequisitos')} y ${plural(res.preserved.kpis, 'KPI', 'KPIs')} ya marcados.`
					: `${res.plan.prereqs.length} prerrequisitos · ${res.plan.kpis.length} KPIs · ${res.plan.events.length} actividades`,
			});
		} finally {
			setUploading(false);
			if (inputRef.current) inputRef.current.value = '';
		}
	};

	const onDrop = (e: DragEvent) => {
		e.preventDefault();
		setDragging(false);
		handleFiles(e.dataTransfer?.files);
	};

	const createTaskFromPlan = async (title: string, dueDate: string | null, notes: string | null) => {
		const item = await a.create({ category: 'poc', poc_id: poc.id, title, due_date: dueDate, notes });
		toast.success('Tarea añadida a la PoC', {
			description: title,
			action: { label: 'Abrir', onClick: () => select(item.id) },
		});
	};

	const groupedEvents = useMemo(() => {
		if (!plan) return [];
		const filtered = plan.events.filter((ev) => {
			if (eventFilter === 'milestones') return MILESTONE_KINDS.has(fold(ev.kind).trim());
			if (eventFilter === 'pending') return !ev.done && fold(ev.kind).trim() !== 'festivo';
			return true;
		});
		const groups: { title: string; events: PocPlanEvent[]; active: boolean }[] = [];
		for (const ev of filtered) {
			const key = ev.phase_title ?? ev.phase ?? 'Calendario';
			let g = groups.find((x) => x.title === key);
			if (!g) {
				g = { title: key, events: [], active: false };
				groups.push(g);
			}
			g.events.push(ev);
		}
		for (const g of groups) {
			const dates = g.events.map((e) => e.date).filter(Boolean) as string[];
			if (dates.length) {
				const min = dates.reduce((x, y) => (x < y ? x : y));
				const max = dates.reduce((x, y) => (x > y ? x : y));
				g.active = min <= today && today <= max;
			}
		}
		return groups;
	}, [plan, eventFilter, today]);

	const kpiCategories = useMemo(() => {
		if (!plan) return [];
		const map = new Map<string, PocPlanKpi[]>();
		for (const k of plan.kpis) {
			const list = map.get(k.category) ?? [];
			list.push(k);
			map.set(k.category, list);
		}
		return [...map.entries()];
	}, [plan]);

	const hiddenInput = (
		<input
			ref={inputRef}
			type="file"
			accept=".xlsx"
			className="hidden"
			onChange={(e) => handleFiles(e.target.files)}
		/>
	);

	if (!plan) {
		return (
			<section
				className="mt-5"
				onDragOver={(e) => {
					e.preventDefault();
					setDragging(true);
				}}
				onDragLeave={() => setDragging(false)}
				onDrop={onDrop}
			>
				{hiddenInput}
				<div
					className={cx(
						'flex flex-wrap items-center gap-3 rounded-xl border border-dashed px-4 py-3 transition-colors',
						dragging ? 'border-accent bg-accent-soft/50' : 'border-line-strong',
					)}
				>
					<span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent-text">
						<FileSpreadsheet className="size-4" />
					</span>
					<div className="min-w-0 flex-1">
						<div className="text-[13px] font-medium">Plan de PoC (PoC Planner)</div>
						<div className="text-[12px] text-fg-3">Arrastra aquí el .xlsx generado por PoC Planner o impórtalo para seguir fases, prerrequisitos y KPIs.</div>
					</div>
					<Button size="sm" icon={<Upload className="size-3.5" />} disabled={uploading} onClick={() => inputRef.current?.click()}>
						{uploading ? 'Importando…' : 'Importar .xlsx'}
					</Button>
				</div>
			</section>
		);
	}

	const prereqsDone = plan.prereqs.filter((p) => p.status === 'done').length;
	const kpisPass = plan.kpis.filter((k) => k.result === 'pass').length;
	const kpisIssues = plan.kpis.filter((k) => k.result === 'issue').length;

	return (
		<section
			className={cx('mt-5 rounded-2xl border bg-raised p-4 shadow-card transition-colors', dragging ? 'border-accent bg-accent-soft/20' : 'border-line')}
			onDragOver={(e) => {
				e.preventDefault();
				setDragging(true);
			}}
			onDragLeave={() => setDragging(false)}
			onDrop={onDrop}
		>
			{hiddenInput}
			<div className="flex flex-wrap items-start gap-3">
				<span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent-text">
					<FileSpreadsheet className="size-4" />
				</span>
				<div className="min-w-0 flex-1">
					<div className="flex flex-wrap items-center gap-2">
						<h3 className="font-display text-[14.5px] font-semibold">{plan.title ?? 'Plan de PoC'}</h3>
						<Chip tone="neutral">
							Prerreq {prereqsDone}/{plan.prereqs.length}
						</Chip>
						<Chip tone={kpisIssues > 0 ? 'danger' : 'ok'}>
							KPIs {kpisPass}/{plan.kpis.length}
						</Chip>
					</div>
					<div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11.5px] text-fg-3">
						{plan.subtitle && <span>{plan.subtitle}</span>}
						{plan.source_file && <span>· {plan.source_file}</span>}
					</div>
				</div>
				<div className="flex shrink-0 items-center gap-1">
					<Button size="xs" icon={<RefreshCw className="size-3" />} disabled={uploading} onClick={() => inputRef.current?.click()}>
						{uploading ? 'Actualizando…' : 'Actualizar .xlsx'}
					</Button>
					<Menu
						trigger={
							<IconButton label="Opciones del plan">
								<Ellipsis className="size-3.5" />
							</IconButton>
						}
					>
						<MenuItem icon={<RefreshCw />} onSelect={() => inputRef.current?.click()}>
							Re-importar desde .xlsx
						</MenuItem>
						<MenuItem icon={<Trash2 />} danger onSelect={() => setConfirmRemove(true)}>
							Quitar plan de la PoC
						</MenuItem>
					</Menu>
				</div>
			</div>

			<div className="mt-3.5 flex flex-wrap items-center gap-1 border-b border-line pb-2.5">
				{(
					[
						{ id: 'prereqs', label: 'Prerrequisitos', count: `${prereqsDone}/${plan.prereqs.length}`, icon: <ListChecks className="size-3.5" /> },
						{ id: 'events', label: 'Plan y fases', count: String(plan.events.length), icon: <CalendarRange className="size-3.5" /> },
						{ id: 'kpis', label: 'KPIs', count: `${kpisPass}/${plan.kpis.length}`, icon: <Target className="size-3.5" /> },
						{ id: 'summary', label: 'Resumen', count: null, icon: <CheckCircle2 className="size-3.5" /> },
					] as const
				).map((t) => (
					<button
						key={t.id}
						type="button"
						onClick={() => setTab(t.id)}
						className={cx(
							'inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium transition-colors',
							tab === t.id ? 'bg-accent-soft text-accent-text' : 'text-fg-2 hover:bg-hover hover:text-fg',
						)}
					>
						{t.icon}
						<span>{t.label}</span>
						{t.count && <span className="text-[11px] opacity-75 tabular-nums">{t.count}</span>}
					</button>
				))}
			</div>

			<div className="mt-3.5">
				{tab === 'prereqs' && (
					<div className="space-y-2">
						{plan.prereqs.length === 0 ? (
							<div className="py-3 text-[12.5px] text-fg-3">Este plan no incluye hoja de prerrequisitos.</div>
						) : (
							plan.prereqs.map((pr) => <PrereqRow key={pr.id} pocId={poc.id} prereq={pr} today={today} onCreateTask={createTaskFromPlan} />)
						)}
					</div>
				)}

				{tab === 'events' && (
					<div>
						<div className="mb-3 flex flex-wrap items-center justify-between gap-2">
							<div className="inline-flex gap-0.5 rounded-lg bg-hover p-0.5">
								{(
									[
										{ id: 'all', label: 'Todo' },
										{ id: 'milestones', label: 'Hitos y sesiones' },
										{ id: 'pending', label: 'Pendientes' },
									] as const
								).map((f) => (
									<button
										key={f.id}
										type="button"
										onClick={() => setEventFilter(f.id)}
										className={cx(
											'h-6 rounded-md px-2 text-[11.5px] font-medium transition-colors',
											eventFilter === f.id ? 'bg-raised text-fg shadow-sm' : 'text-fg-3 hover:text-fg-2',
										)}
									>
										{f.label}
									</button>
								))}
							</div>
						</div>
						{groupedEvents.length === 0 ? (
							<div className="py-3 text-[12.5px] text-fg-3">Nada que mostrar con este filtro.</div>
						) : (
							<div className="space-y-4">
								{groupedEvents.map((g) => (
									<div key={g.title}>
										<div className="mb-1.5 flex items-center gap-2 px-1">
											<span className="text-[11.5px] font-semibold tracking-wide text-fg-3 uppercase">{g.title}</span>
											{g.active && <Chip tone="accent">En curso</Chip>}
										</div>
										<div className="space-y-0.5">
											{g.events.map((ev) => (
												<EventRow key={ev.id} ev={ev} today={today} onCreateTask={createTaskFromPlan} />
											))}
										</div>
									</div>
								))}
							</div>
						)}
					</div>
				)}

				{tab === 'kpis' && (
					<div className="space-y-4">
						{kpiCategories.length === 0 ? (
							<div className="py-3 text-[12.5px] text-fg-3">Este plan no incluye KPIs.</div>
						) : (
							kpiCategories.map(([cat, list]) => (
								<div key={cat}>
									<SectionTitle right={<span className="text-[11px] text-fg-3">{list.filter((k) => k.result === 'pass').length}/{list.length} correctos</span>}>
										{cat}
									</SectionTitle>
									<div className="space-y-2">
										{list.map((k) => (
											<KpiRow key={k.id} kpi={k} />
										))}
									</div>
								</div>
							))
						)}
					</div>
				)}

				{tab === 'summary' && (
					<div className="space-y-4 text-[12.5px]">
						{plan.summary.key_dates.length > 0 && (
							<div>
								<SectionTitle>Fechas clave</SectionTitle>
								<div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
									{plan.summary.key_dates.map((d) => (
										<div key={d.label} className="rounded-xl bg-hover px-3 py-2">
											<div className="text-[11px] font-medium text-fg-3">{d.label}</div>
											<div className="mt-0.5 font-medium text-fg">{d.value}</div>
										</div>
									))}
								</div>
							</div>
						)}
						{plan.summary.objectives.length > 0 && (
							<div>
								<SectionTitle>Objetivos</SectionTitle>
								<div className="space-y-1.5">
									{plan.summary.objectives.map((o) => (
										<div key={o.label} className="rounded-xl bg-hover px-3 py-2">
											<div className="text-[11px] font-medium text-fg-3">{o.label}</div>
											<div className="mt-0.5 text-fg">{o.value}</div>
										</div>
									))}
								</div>
							</div>
						)}
						{plan.summary.scope.length > 0 && (
							<div>
								<SectionTitle>Alcance y forma de trabajo</SectionTitle>
								<div className="divide-y divide-line rounded-xl border border-line">
									{plan.summary.scope.map((s) => (
										<div key={s.label} className="grid grid-cols-[140px_1fr] gap-2 px-3 py-2">
											<span className="font-medium text-fg-3">{s.label}</span>
											<span className="text-fg-2">{s.value}</span>
										</div>
									))}
								</div>
							</div>
						)}
					</div>
				)}
			</div>

			<Confirm
				open={confirmRemove}
				onOpenChange={setConfirmRemove}
				title="¿Quitar el plan de esta PoC?"
				description="Se borrarán las fases, prerrequisitos y KPIs importados de PoC Planner. Las tareas que creaste en la PoC se mantienen."
				confirm="Quitar plan"
				onConfirm={() => a.deletePocPlan(poc.id)}
			/>
		</section>
	);
}
