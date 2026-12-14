// Inicio: avisos del plan de PoC (fin previsto cercano/vencido, prerrequisitos próximos ≤3d y hitos de la semana).

import { ArrowUpRight, CalendarClock, Check, ExternalLink, Flag } from 'lucide-react';
import { toast } from 'sonner';
import { formatDay } from '../../shared/dates.js';
import { useActions, usePocPlanAlerts } from '../api/hooks';
import { useUI } from '../lib/store';
import { Chip, PocDot } from './bits';
import { Group } from './TaskList';

const actionClass =
	'inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-fg-3 transition-colors hover:bg-active hover:text-fg';

function whenLabel(days: number) {
	if (days < 0) return `Vencido hace ${-days} ${days === -1 ? 'día' : 'días'}`;
	if (days === 0) return 'Hoy';
	if (days === 1) return 'Mañana';
	return `En ${days} días`;
}

export function PocPlanAlertsGroup({ today }: { today: string }) {
	const { data } = usePocPlanAlerts();
	const a = useActions();
	const go = useUI((s) => s.go);
	const select = useUI((s) => s.select);

	const deadlines = data?.deadlines ?? [];
	const prereqs = data?.prereqs ?? [];
	const milestones = data?.milestones ?? [];
	const urgentCount = deadlines.length + prereqs.length;

	return (
		<>
			{urgentCount > 0 && (
				<Group
					title="PoCs: plazos y prerrequisitos"
					icon={<CalendarClock />}
					count={urgentCount}
					tone="warn"
					right={<span className="text-[11px] text-fg-3">Prerrequisitos en 3 días y fin previsto en 7 días</span>}
				>
					{deadlines.map((d) => (
						<div
							key={`end-${d.poc_id}`}
							role="button"
							onClick={() => go({ kind: 'poc', id: d.poc_id })}
							className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 transition-colors hover:bg-hover"
						>
							<span className="flex size-[18px] shrink-0 items-center justify-center">
								<PocDot color={d.poc_color} className="size-2.5" />
							</span>
							<div className="min-w-0 flex-1">
								<div className="truncate text-[13.5px] leading-5">
									<span className="font-medium">{d.poc_name}</span>
									<span className="text-fg-3"> · Fin previsto de la PoC</span>
								</div>
								<div className="text-[11.5px] text-fg-3">Fecha fin: {formatDay(d.date, today)}</div>
							</div>
							<div className="flex shrink-0 items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
								<button type="button" onClick={() => go({ kind: 'poc', id: d.poc_id })} className={actionClass} title="Abrir la PoC">
									<ExternalLink className="size-3" /> Abrir
								</button>
								<span className="ml-1">
									<Chip tone={d.days <= 0 ? 'danger' : 'warn'}>{whenLabel(d.days)}</Chip>
								</span>
							</div>
						</div>
					))}
					{prereqs.map((pr) => (
						<div
							key={`pr-${pr.id}`}
							role="button"
							onClick={() => go({ kind: 'poc', id: pr.poc_id })}
							className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 transition-colors hover:bg-hover"
						>
							<span className="flex size-[18px] shrink-0 items-center justify-center">
								<PocDot color={pr.poc_color} className="size-2.5" />
							</span>
							<div className="min-w-0 flex-1">
								<div className="truncate text-[13.5px] leading-5">
									<span className="font-medium">{pr.poc_name}</span>
									<span className="text-fg-3"> · </span>
									<span>{pr.title}</span>
								</div>
								<div className="truncate text-[11.5px] text-fg-3">
									Prerrequisito · límite {formatDay(pr.due_date, today)}
									{pr.lead_time && ` · ${pr.lead_time}`}
								</div>
							</div>
							<div className="flex shrink-0 items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
								<button
									type="button"
									onClick={async () => {
										await a.updatePlanPrereq(pr.id, { status: 'done' });
										toast.success(`Prerrequisito hecho: ${pr.title}`, {
											action: { label: 'Deshacer', onClick: () => a.updatePlanPrereq(pr.id, { status: 'pending' }) },
										});
									}}
									className={actionClass}
									title="Marcar prerrequisito como hecho"
								>
									<Check className="size-3" /> Hecho
								</button>
								<button
									type="button"
									onClick={async () => {
										const notes = [pr.client_action && `Cliente: ${pr.client_action}`, pr.vendor_action && `Zepo: ${pr.vendor_action}`]
											.filter(Boolean)
											.join('\n');
										const item = await a.create({
											category: 'poc',
											poc_id: pr.poc_id,
											title: pr.title,
											due_date: pr.due_date,
											notes: notes || null,
										});
										toast.success('Tarea añadida a la PoC', {
											action: { label: 'Abrir', onClick: () => select(item.id) },
										});
									}}
									className={actionClass}
									title="Bajar a tarea de la PoC"
								>
									<ArrowUpRight className="size-3" /> Tarea
								</button>
								<span className="ml-1">
									<Chip tone={pr.days <= 0 ? 'danger' : 'warn'}>{whenLabel(pr.days)}</Chip>
								</span>
							</div>
						</div>
					))}
				</Group>
			)}

			{milestones.length > 0 && (
				<Group
					title="Hitos y sesiones de PoC esta semana"
					icon={<Flag />}
					count={milestones.length}
					tone="accent"
				>
					{milestones.map((m) => (
						<div
							key={`ms-${m.id}`}
							role="button"
							onClick={() => go({ kind: 'poc', id: m.poc_id })}
							className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 transition-colors hover:bg-hover"
						>
							<span className="flex size-[18px] shrink-0 items-center justify-center">
								<PocDot color={m.poc_color} className="size-2.5" />
							</span>
							<div className="min-w-0 flex-1">
								<div className="flex items-center gap-1.5 truncate text-[13.5px] leading-5">
									<span className="font-medium">{m.poc_name}</span>
									<span className="text-fg-3">·</span>
									<span className="truncate">{m.title}</span>
								</div>
								<div className="truncate text-[11.5px] text-fg-3">
									{m.kind} · {formatDay(m.date, today)}
									{m.owner && ` · ${m.owner}`}
									{m.duration && ` · ${m.duration}`}
								</div>
							</div>
							<div className="flex shrink-0 items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
								<button
									type="button"
									onClick={async () => {
										await a.updatePlanEvent(m.id, { done: true });
										toast.success(`Marcado como hecho: ${m.title}`, {
											action: { label: 'Deshacer', onClick: () => a.updatePlanEvent(m.id, { done: false }) },
										});
									}}
									className={actionClass}
									title="Marcar como hecho"
								>
									<Check className="size-3" /> Hecho
								</button>
								<button type="button" onClick={() => go({ kind: 'poc', id: m.poc_id })} className={actionClass} title="Abrir la PoC">
									<ExternalLink className="size-3" /> Abrir
								</button>
								<span className="ml-1">
									<Chip tone={m.days === 0 ? 'accent' : 'neutral'}>{whenLabel(m.days)}</Chip>
								</span>
							</div>
						</div>
					))}
				</Group>
			)}
		</>
	);
}
