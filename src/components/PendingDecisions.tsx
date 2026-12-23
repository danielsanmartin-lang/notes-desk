// Inicio: lo que ya debería estar decidido. PoCs finalizadas hace días sin respuesta del cliente y RFPs presentadas cuya
// adjudicación prevista ya ha pasado. Se cierran desde aquí, o se silencian una semana.

import { BellOff, CalendarDays, Gavel, ThumbsDown, Trophy } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { addDays, formatDay } from '../../shared/dates.js';
import { useActions, usePendingDecisions, usePocs } from '../api/hooks';
import type { Outcome, PendingDecision } from '../api/types';
import { plural } from '../lib/format';
import { useUI } from '../lib/store';
import { Chip, PocDot } from './bits';
import { CloseDialog } from './CloseDialog';
import { DatePicker } from './DatePicker';
import { Group } from './TaskList';

const actionClass =
	'inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-fg-3 transition-colors hover:bg-active hover:text-fg';

function DecisionRow({ d, today, onClose }: { d: PendingDecision; today: string; onClose: (outcome: Outcome) => void }) {
	const a = useActions();
	const go = useUI((s) => s.go);
	const rfp = d.kind === 'rfp';
	const showCompany = d.company && d.company.trim().toLowerCase() !== d.name.trim().toLowerCase();

	const snooze = async () => {
		const until = addDays(today, 7);
		await a.snoozeStale(d.id, until).catch(() => null);
		toast(`${d.name}: aviso silenciado hasta el ${formatDay(until, today)}`, {
			action: { label: 'Deshacer', onClick: () => a.snoozeStale(d.id, null) },
		});
	};

	return (
		<div role="button" onClick={() => go({ kind: 'poc', id: d.id })} className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 transition-colors hover:bg-hover">
			<span className="flex size-[18px] shrink-0 items-center justify-center">
				<PocDot color={d.color} className="size-2.5" />
			</span>
			<div className="min-w-0 flex-1">
				<div className="truncate text-[13.5px] leading-5">
					<span className="font-medium">{d.name}</span>
					{rfp && <span className="text-fg-3"> · RFP</span>}
					{showCompany && <span className="text-fg-3"> · {d.company}</span>}
				</div>
				<div className="text-[11.5px] text-fg-3">
					{rfp ? 'La adjudicación estaba prevista para el' : 'La prueba terminó el'} {formatDay(d.since, today)}
				</div>
			</div>
			<div className="flex shrink-0 items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
				<button type="button" onClick={() => onClose('won')} className={actionClass}>
					<Trophy className="size-3" /> {rfp ? 'Adjudicada' : 'Ganada'}
				</button>
				<button type="button" onClick={() => onClose('lost')} className={actionClass}>
					<ThumbsDown className="size-3" /> Perdida
				</button>
				{rfp && (
					<DatePicker
						value={d.since}
						allowClear={false}
						title="Nueva fecha de adjudicación"
						onChange={(v) => v && a.updatePoc(d.id, { award_date: v })}
						trigger={
							<button type="button" className={actionClass} title="Cambiar la fecha de adjudicación prevista">
								<CalendarDays className="size-3" /> Se retrasa
							</button>
						}
					/>
				)}
				<button type="button" onClick={snooze} className={actionClass} title="No avisar hasta dentro de una semana">
					<BellOff className="size-3" /> Silenciar
				</button>
				<span className="ml-1">
					<Chip tone="warn">Hace {plural(d.days, 'día', 'días')}</Chip>
				</span>
			</div>
		</div>
	);
}

export function PendingDecisionsGroup({ today }: { today: string }) {
	const { data = [] } = usePendingDecisions();
	const { data: pocs = [] } = usePocs();
	const [closing, setClosing] = useState<{ id: number; outcome: Outcome } | null>(null);
	const poc = closing && pocs.find((p) => p.id === closing.id);
	return (
		<>
			{data.length > 0 && (
				<Group
					title="Decisiones pendientes"
					icon={<Gavel />}
					count={data.length}
					tone="warn"
					right={<span className="text-[11px] text-fg-3">Terminadas o presentadas, sin respuesta del cliente</span>}
				>
					{data.map((d) => (
						<DecisionRow key={d.id} d={d} today={today} onClose={(outcome) => setClosing({ id: d.id, outcome })} />
					))}
				</Group>
			)}
			{poc && <CloseDialog poc={poc} outcome={closing.outcome} mode="mark" open onOpenChange={(o) => !o && setClosing(null)} />}
		</>
	);
}
