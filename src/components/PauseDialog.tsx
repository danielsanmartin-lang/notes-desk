import { Pause } from 'lucide-react';
import { useEffect, useState } from 'react';
import { addDays, addMonths, formatDay, skipWeekend } from '../../shared/dates.js';
import { useActions, useToday } from '../api/hooks';
import type { Poc } from '../api/types';
import { cx } from '../lib/format';
import { Button, Dialog, inputClass } from './ui';

/** Pausar una PoC hasta una fecha (ese día se reactiva sola) o sin fecha. Si ya está en pausa, cambia la fecha. */
export function PauseDialog({ poc, open, onOpenChange }: { poc: Poc; open: boolean; onOpenChange: (open: boolean) => void }) {
	const a = useActions();
	const today = useToday();
	const [until, setUntil] = useState<string | null>(null);
	const [note, setNote] = useState('');
	const [saving, setSaving] = useState(false);
	const paused = poc.status === 'paused';

	useEffect(() => {
		if (!open) return;
		setUntil(paused ? poc.paused_until : null);
		setNote('');
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open, poc.id]);

	const save = async () => {
		if (saving) return;
		setSaving(true);
		try {
			await a.setPocStatus(poc.id, { status: 'paused', paused_until: until, body: note.trim() || undefined });
			onOpenChange(false);
		} catch {
			// El error ya sale en un toast (useActions).
		} finally {
			setSaving(false);
		}
	};

	const options = [
		{ label: 'Sin fecha', value: null },
		{ label: '2 semanas', value: skipWeekend(addDays(today, 14)) },
		{ label: '1 mes', value: skipWeekend(addMonths(today, 1)) },
		{ label: '3 meses', value: skipWeekend(addMonths(today, 3)) },
	];

	return (
		<Dialog
			open={open}
			onOpenChange={onOpenChange}
			title={paused ? 'Cambiar la pausa' : `¿Hasta cuándo se pausa ${poc.name}?`}
			description="Mientras esté en pausa, sus tareas no salen en Inicio ni en Agenda."
			width={440}
		>
			<div role="radiogroup" aria-label="Hasta cuándo" className="grid grid-cols-4 gap-1.5">
				{options.map((o) => (
					<button
						key={o.label}
						type="button"
						role="radio"
						aria-checked={until === o.value}
						onClick={() => setUntil(o.value)}
						className={cx(
							'flex flex-col items-center rounded-lg px-2 py-1.5 text-[12.5px] transition-colors',
							until === o.value ? 'bg-warn-soft font-medium text-warn shadow-[0_0_0_1px_currentColor]' : 'bg-hover text-fg-2 hover:text-fg',
						)}
					>
						{o.label}
						<span className="text-[11px] font-normal opacity-80">{o.value ? formatDay(o.value, today) : 'a mano'}</span>
					</button>
				))}
			</div>
			<div className="mt-2 grid grid-cols-[150px_1fr] gap-2">
				<input
					type="date"
					value={until ?? ''}
					min={addDays(today, 1)}
					onChange={(e) => setUntil(e.target.value || null)}
					aria-label="Fecha para retomarla"
					className={inputClass}
				/>
				<input
					value={note}
					onChange={(e) => setNote(e.target.value)}
					onKeyDown={(e) => e.key === 'Enter' && save()}
					placeholder="Motivo (opcional)"
					aria-label="Motivo de la pausa"
					className={inputClass}
				/>
			</div>
			<p className="mt-2.5 text-[12px] text-fg-3">{until ? `Se reactivará sola el ${formatDay(until, today)}.` : 'Seguirá en pausa hasta que la reactives.'}</p>
			<div className="mt-4 flex justify-end gap-2">
				<Button onClick={() => onOpenChange(false)}>Cancelar</Button>
				<Button variant="primary" icon={<Pause className="size-3.5" />} disabled={saving} onClick={save}>
					{paused ? 'Guardar' : 'Pausar'}
				</Button>
			</div>
		</Dialog>
	);
}
