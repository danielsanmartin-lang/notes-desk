import { ThumbsDown } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useActions } from '../api/hooks';
import type { Poc } from '../api/types';
import { cx } from '../lib/format';
import { LOST_REASONS } from '../lib/pocs';
import { AutoTextarea, Button, Dialog } from './ui';

/**
 * Al marcar una PoC o RFP como perdida (o al cambiar luego el motivo): por qué se perdió, de una lista fija para
 * poder contarlo en Estadísticas, y un detalle libre opcional.
 */
export function LostReasonDialog({
	poc,
	open,
	onOpenChange,
	mode,
}: {
	poc: Pick<Poc, 'id' | 'kind' | 'name' | 'lost_reason' | 'lost_reason_note'>;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	/** mark: la marca como perdida; edit: ya lo está y solo cambia el motivo. */
	mode: 'mark' | 'edit';
}) {
	const a = useActions();
	const [reason, setReason] = useState<string | null>(null);
	const [note, setNote] = useState('');
	const [saving, setSaving] = useState(false);
	const noun = poc.kind === 'rfp' ? 'RFP' : 'PoC';

	useEffect(() => {
		if (!open) return;
		setReason(mode === 'edit' ? poc.lost_reason : null);
		setNote(mode === 'edit' ? (poc.lost_reason_note ?? '') : '');
	}, [open, mode, poc.lost_reason, poc.lost_reason_note]);

	const save = async () => {
		if (!reason || saving) return;
		setSaving(true);
		const body = { lost_reason: reason, lost_reason_note: note.trim() || null };
		try {
			if (mode === 'mark') await a.setPocStatus(poc.id, { status: 'lost', ...body });
			else await a.setLostReason(poc.id, body);
			onOpenChange(false);
		} catch {
			// El error ya sale en un toast (useActions); el diálogo sigue abierto para reintentar.
		} finally {
			setSaving(false);
		}
	};

	return (
		<Dialog
			open={open}
			onOpenChange={onOpenChange}
			title={mode === 'mark' ? `¿Por qué se ha perdido ${poc.name}?` : 'Motivo de la pérdida'}
			description={`Queda en el historial de la ${noun} y en Estadísticas, para ver por qué se pierden.`}
			width={460}
		>
			<div role="radiogroup" aria-label="Motivo" className="grid grid-cols-2 gap-1.5">
				{LOST_REASONS.map((r) => (
					<button
						key={r.key}
						type="button"
						role="radio"
						aria-checked={reason === r.key}
						onClick={() => setReason(r.key)}
						className={cx(
							'flex min-h-9 items-center rounded-lg px-2.5 py-1.5 text-left text-[12.5px] transition-colors',
							reason === r.key
								? 'bg-danger-soft font-medium text-danger shadow-[0_0_0_1px_currentColor]'
								: 'bg-hover text-fg-2 hover:text-fg',
						)}
					>
						{r.label}
					</button>
				))}
			</div>
			<AutoTextarea
				value={note}
				onChange={(e) => setNote(e.target.value)}
				onKeyDown={(e) => {
					if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save();
				}}
				placeholder={reason === 'competitor' ? 'Detalle (opcional): ¿con quién se han ido?' : 'Detalle (opcional)'}
				rows={2}
				className="mt-3 min-h-14 w-full resize-none rounded-lg bg-hover px-2.5 py-2 text-[13px] text-fg outline-none ring-accent/40 placeholder:text-fg-3 focus:bg-raised focus:ring-2"
			/>
			<div className="mt-4 flex justify-end gap-2">
				<Button onClick={() => onOpenChange(false)}>Cancelar</Button>
				<Button variant="danger" icon={<ThumbsDown className="size-3.5" />} disabled={!reason || saving} onClick={save}>
					{mode === 'mark' ? 'Marcar como perdida' : 'Guardar motivo'}
				</Button>
			</div>
		</Dialog>
	);
}
