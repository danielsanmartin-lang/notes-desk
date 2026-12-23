import { Ban, ThumbsDown, Trophy } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { addMonths, formatDay, skipWeekend } from '../../shared/dates.js';
import { useActions, useToday } from '../api/hooks';
import type { OpenTasksChoice, Outcome, Poc } from '../api/types';
import { cx, plural } from '../lib/format';
import { OUTCOME_REASONS, RECONTACT_REASONS } from '../lib/pocs';
import { DatePicker } from './DatePicker';
import { AutoTextarea, Button, Dialog, inputClass } from './ui';

/** Textos de cada desenlace. En una RFP, «ganada» se dice «adjudicada». */
const copy = (outcome: Outcome, rfp: boolean) =>
	({
		won: {
			title: (n: string) => (rfp ? `${n}, adjudicada: ¿por qué?` : `¿Por qué se ha ganado ${n}?`),
			edit: 'Por qué se ganó',
			action: rfp ? 'Marcar como adjudicada' : 'Marcar como ganada',
			rival: '¿Frente a quién? (opcional)',
			done: (n: string) => `¡${n} ${rfp ? 'adjudicada' : 'ganada'}!`,
		},
		lost: {
			title: (n: string) => `¿Por qué se ha perdido ${n}?`,
			edit: 'Por qué se perdió',
			action: 'Marcar como perdida',
			rival: '¿Contra quién? (opcional)',
			done: (n: string) => `${n}: perdida`,
		},
		declined: {
			title: (n: string) => `¿Por qué se descarta ${n}?`,
			edit: 'Por qué se descartó',
			action: 'Descartar RFP',
			rival: '',
			done: (n: string) => `${n}: descartada`,
		},
	})[outcome];

const PICKED: Record<Outcome, string> = {
	won: 'bg-ok-soft font-medium text-ok shadow-[0_0_0_1px_currentColor]',
	lost: 'bg-danger-soft font-medium text-danger shadow-[0_0_0_1px_currentColor]',
	declined: 'bg-active font-medium text-fg shadow-[0_0_0_1px_var(--line-strong)]',
};
const ICON: Record<Outcome, ReactNode> = {
	won: <Trophy className="size-3.5" />,
	lost: <ThumbsDown className="size-3.5" />,
	declined: <Ban className="size-3.5" />,
};

const Label = ({ children, hint }: { children: ReactNode; hint?: ReactNode }) => (
	<div className="mt-4 mb-1.5 text-[12px] font-medium text-fg-2">
		{children}
		{hint && <span className="font-normal text-fg-3"> · {hint}</span>}
	</div>
);

function Choice({ on, onClick, children, className }: { on: boolean; onClick: () => void; children: ReactNode; className?: string }) {
	return (
		<button
			type="button"
			role="radio"
			aria-checked={on}
			onClick={onClick}
			className={cx(
				'flex h-8 items-center justify-center rounded-lg px-2.5 text-[12.5px] whitespace-nowrap transition-colors',
				on ? 'bg-accent-soft font-medium text-accent-text shadow-[0_0_0_1px_currentColor]' : 'bg-hover text-fg-2 hover:text-fg',
				className,
			)}
		>
			{children}
		</button>
	);
}

/**
 * Al ganar, perder o descartar una PoC o RFP (o al cambiar luego las razones): por qué, de una lista fija para poder
 * contarlo en Estadísticas (todas las que apliquen; la primera que se marca es la principal), contra quién y un
 * detalle libre. Al cerrarla pregunta además qué hacer con sus tareas abiertas y, si se perdió por tiempos o
 * presupuesto, propone un follow-up para retomarla.
 */
export function CloseDialog({
	poc,
	outcome,
	mode,
	open,
	onOpenChange,
}: {
	poc: Poc;
	outcome: Outcome;
	/** mark: la cierra; edit: ya lo está y solo cambia por qué. */
	mode: 'mark' | 'edit';
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	const a = useActions();
	const today = useToday();
	const [reasons, setReasons] = useState<string[]>([]);
	const [note, setNote] = useState('');
	const [competitor, setCompetitor] = useState('');
	const [tasks, setTasks] = useState<OpenTasksChoice | null>(null);
	const [recontact, setRecontact] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	const rfp = poc.kind === 'rfp';
	const noun = rfp ? 'RFP' : 'PoC';
	const t = copy(outcome, rfp);
	const openTasks = mode === 'mark' ? poc.total - poc.done : 0;
	const canRecontact = mode === 'mark' && outcome === 'lost' && reasons.some((r) => RECONTACT_REASONS.includes(r));
	// En una perdida el motivo es obligatorio (es lo que se quiere contar); al ganar o descartar, no.
	const ready = (outcome !== 'lost' || reasons.length > 0) && (!openTasks || tasks != null);

	// Solo al abrirlo: un refresco de los datos no debe borrar lo que se está escribiendo.
	useEffect(() => {
		if (!open) return;
		setReasons(mode === 'edit' ? poc.outcome_reasons : []);
		setNote(mode === 'edit' ? (poc.outcome_note ?? '') : '');
		setCompetitor(poc.competitor ?? '');
		setTasks(null);
		setRecontact(null);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open, mode, outcome, poc.id]);

	const toggle = (key: string) => setReasons((rs) => (rs.includes(key) ? rs.filter((r) => r !== key) : [...rs, key]));

	const save = async () => {
		if (!ready || saving) return;
		setSaving(true);
		const why = { reasons, note: note.trim() || null, ...(outcome === 'declined' ? {} : { competitor: competitor.trim() || null }) };
		const date = canRecontact ? recontact : null;
		try {
			if (mode === 'mark') {
				await a.setPocStatus(poc.id, { status: outcome, ...why, open_tasks: openTasks ? tasks : null, recontact_date: date });
				toast.success(t.done(poc.name), { description: date ? `Follow-up para retomarla el ${formatDay(date, today)}` : undefined });
			} else await a.setOutcome(poc.id, why);
			onOpenChange(false);
		} catch {
			// El error ya sale en un toast (useActions); el diálogo sigue abierto para reintentar.
		} finally {
			setSaving(false);
		}
	};

	const months = [3, 6].map((n) => ({ n, date: skipWeekend(addMonths(today, n)) }));
	const otherDate = recontact && !months.some((m) => m.date === recontact) ? recontact : null;

	return (
		<Dialog
			open={open}
			onOpenChange={onOpenChange}
			title={mode === 'mark' ? t.title(poc.name) : t.edit}
			description={`Marca todas las que apliquen; la primera es la principal. Queda en el historial de la ${noun} y en Estadísticas.`}
			width={500}
		>
			<div className="scroll -mx-1 max-h-[calc(84vh-190px)] px-1 py-0.5">
				<div role="group" aria-label="Razones" className="grid grid-cols-2 gap-1.5">
					{OUTCOME_REASONS[outcome].map((r) => {
						const i = reasons.indexOf(r.key);
						return (
							<button
								key={r.key}
								type="button"
								role="checkbox"
								aria-checked={i >= 0}
								onClick={() => toggle(r.key)}
								className={cx(
									'flex min-h-9 items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] transition-colors',
									i >= 0 ? PICKED[outcome] : 'bg-hover text-fg-2 hover:text-fg',
								)}
							>
								<span className="min-w-0 flex-1">{r.label}</span>
								{i === 0 && <span className="shrink-0 text-[10.5px] font-semibold">Principal</span>}
							</button>
						);
					})}
				</div>

				{outcome !== 'declined' && (
					<>
						<Label>{t.rival}</Label>
						<input
							value={competitor}
							onChange={(e) => setCompetitor(e.target.value)}
							list="zd-competitors"
							placeholder="Competidor (si hay varios, sepáralos con comas)"
							aria-label="Competidor"
							className={inputClass}
						/>
					</>
				)}

				<Label>Detalle (opcional)</Label>
				<div className="rounded-lg bg-hover px-2.5 py-1.5 ring-accent/40 focus-within:bg-raised focus-within:ring-2">
					<AutoTextarea
						value={note}
						onChange={(e) => setNote(e.target.value)}
						onKeyDown={(e) => {
							if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save();
						}}
						aria-label="Detalle"
						className="block min-h-5 text-[13px] leading-5 text-fg"
					/>
				</div>

				{openTasks > 0 && (
					<>
						<Label hint="si las dejas, no saldrán en Inicio">
							{openTasks === 1 ? 'Queda 1 tarea abierta' : `Quedan ${openTasks} tareas abiertas`}
						</Label>
						<div role="radiogroup" aria-label="Tareas abiertas" className="flex flex-wrap gap-1.5">
							{(
								[
									['complete', 'Completar'],
									...(poc.company ? [['account', `Pasar a ${poc.company}`]] : []),
									['delete', 'A la papelera'],
									['keep', 'Dejar como están'],
								] as [OpenTasksChoice, string][]
							).map(([value, label]) => (
								<Choice key={value} on={tasks === value} onClick={() => setTasks(value)}>
									<span className="max-w-48 truncate">{label}</span>
								</Choice>
							))}
						</div>
					</>
				)}

				{canRecontact && (
					<>
						<Label hint={recontact ? `follow-up el ${formatDay(recontact, today)}` : 'crea un follow-up en la cuenta'}>¿Lo retomamos más adelante?</Label>
						<div role="radiogroup" aria-label="Retomar" className="flex flex-wrap gap-1.5">
							<Choice on={!recontact} onClick={() => setRecontact(null)}>
								No
							</Choice>
							{months.map((m) => (
								<Choice key={m.n} on={recontact === m.date} onClick={() => setRecontact(m.date)}>
									En {plural(m.n, 'mes', 'meses')}
								</Choice>
							))}
							<DatePicker
								value={otherDate}
								allowClear={false}
								onChange={setRecontact}
								trigger={
									<button
										type="button"
										className={cx(
											'flex h-8 items-center rounded-lg px-2.5 text-[12.5px]',
											otherDate ? 'bg-accent-soft font-medium text-accent-text shadow-[0_0_0_1px_currentColor]' : 'bg-hover text-fg-2 hover:text-fg',
										)}
									>
										{otherDate ? formatDay(otherDate, today) : 'Otra fecha…'}
									</button>
								}
							/>
						</div>
					</>
				)}
			</div>
			<div className="mt-4 flex justify-end gap-2">
				<Button onClick={() => onOpenChange(false)}>Cancelar</Button>
				<Button variant={outcome === 'lost' ? 'danger' : 'primary'} icon={ICON[outcome]} disabled={!ready || saving} onClick={save}>
					{mode === 'mark' ? t.action : 'Guardar'}
				</Button>
			</div>
		</Dialog>
	);
}
