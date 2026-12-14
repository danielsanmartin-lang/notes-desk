// Bloqueos y dependencias de una PoC: quién frena la prueba, cuánto tiempo lleva parado y botón para resolverlo.

import { ChevronDown, Plus, RotateCcw, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { daysBetween, formatDay } from '../../shared/dates.js';
import { useActions } from '../api/hooks';
import type { BlockerOwner, Poc, PocBlocker } from '../api/types';
import { cx, plural } from '../lib/format';
import { BLOCKER_OWNER_LABEL, BLOCKER_OWNER_SHORT } from '../lib/pocs';
import { Chip } from './bits';
import { Button, IconButton, inputClass, SectionTitle } from './ui';

const OWNERS: BlockerOwner[] = ['client', 'engineering', 'partner', 'me'];

const OWNER_TONE: Record<BlockerOwner, 'warn' | 'danger' | 'accent' | 'neutral'> = {
	client: 'warn',
	engineering: 'danger',
	partner: 'accent',
	me: 'neutral',
};

function openDaysLabel(createdAt: string, today: string) {
	const d = Math.max(0, daysBetween(createdAt.slice(0, 10), today));
	return d === 0 ? 'hoy' : `hace ${plural(d, 'día', 'días')}`;
}

export function PocBlockers({ poc, blockers, today }: { poc: Poc; blockers: PocBlocker[]; today: string }) {
	const a = useActions();
	const [adding, setAdding] = useState(false);
	const [showResolved, setShowResolved] = useState(false);
	const [title, setTitle] = useState('');
	const [owner, setOwner] = useState<BlockerOwner>('client');
	const [notes, setNotes] = useState('');
	const [busy, setBusy] = useState(false);

	const open = blockers.filter((b) => !b.resolved_at);
	const resolved = blockers.filter((b) => !!b.resolved_at);

	const submit = async (e: FormEvent) => {
		e.preventDefault();
		if (!title.trim() || busy) return;
		setBusy(true);
		try {
			await a.addBlocker(poc.id, { title: title.trim(), owner_kind: owner, notes: notes.trim() || null });
			setTitle('');
			setNotes('');
			setAdding(false);
		} finally {
			setBusy(false);
		}
	};

	const resolve = async (b: PocBlocker) => {
		await a.resolveBlocker(b.id, { resolved: true });
		toast.success('Bloqueo resuelto', {
			description: b.title,
			action: { label: 'Deshacer', onClick: () => a.resolveBlocker(b.id, { resolved: false }) },
		});
	};

	if (!open.length && !resolved.length && !adding) {
		return (
			<div className="mt-4 flex items-center justify-between rounded-xl border border-dashed border-line-strong px-3.5 py-2.5">
				<div className="flex items-center gap-2 text-[12.5px] text-fg-3">
					<ShieldCheck className="size-4 text-ok" />
					<span>Sin bloqueos activos en esta PoC</span>
				</div>
				<Button size="xs" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => setAdding(true)}>
					Registrar bloqueo
				</Button>
			</div>
		);
	}

	return (
		<section className="mt-5">
			<SectionTitle
				right={
					!adding && (
						<Button size="xs" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => setAdding(true)}>
							Registrar bloqueo
						</Button>
					)
				}
			>
				Bloqueos {open.length > 0 ? `(${open.length})` : ''}
			</SectionTitle>

			<AnimatePresence initial={false}>
				{adding && (
					<motion.form
						initial={{ opacity: 0, height: 0 }}
						animate={{ opacity: 1, height: 'auto' }}
						exit={{ opacity: 0, height: 0 }}
						onSubmit={submit}
						className="mb-3 overflow-hidden rounded-xl border border-line bg-raised p-3 shadow-card"
					>
						<div className="space-y-2.5">
							<input
								autoFocus
								value={title}
								onChange={(e) => setTitle(e.target.value)}
								onKeyDown={(e) => e.key === 'Escape' && setAdding(false)}
								placeholder="¿Qué frena la PoC? (ej. Falta whitelisting en Defender)"
								className={inputClass}
							/>
							<div className="flex flex-wrap items-center gap-2">
								<span className="text-[11.5px] font-medium text-fg-3">Responsable:</span>
								<div className="inline-flex gap-0.5 rounded-lg bg-hover p-0.5">
									{OWNERS.map((k) => (
										<button
											key={k}
											type="button"
											onClick={() => setOwner(k)}
											className={cx(
												'h-6 rounded-md px-2 text-[12px] font-medium transition-colors',
												owner === k ? 'bg-raised text-fg shadow-sm' : 'text-fg-3 hover:text-fg-2',
											)}
										>
											{BLOCKER_OWNER_SHORT[k]}
										</button>
									))}
								</div>
							</div>
							<input
								value={notes}
								onChange={(e) => setNotes(e.target.value)}
								placeholder="Detalle o siguiente paso (opcional)"
								className={inputClass}
							/>
							<div className="flex justify-end gap-2">
								<Button
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => {
										setAdding(false);
										setTitle('');
										setNotes('');
									}}
								>
									Cancelar
								</Button>
								<Button type="submit" variant="primary" size="sm" disabled={!title.trim() || busy}>
									Añadir bloqueo
								</Button>
							</div>
						</div>
					</motion.form>
				)}
			</AnimatePresence>

			{open.length > 0 && (
				<div className="space-y-2">
					<AnimatePresence initial={false}>
						{open.map((b) => (
							<motion.div
								key={b.id}
								layout
								initial={{ opacity: 0, y: -4 }}
								animate={{ opacity: 1, y: 0 }}
								exit={{ opacity: 0, height: 0 }}
								className="group flex items-start gap-2.5 rounded-xl border border-danger/25 bg-danger-soft/35 px-3 py-2.5"
							>
								<ShieldAlert className="mt-0.5 size-4 shrink-0 text-danger" />
								<div className="min-w-0 flex-1">
									<div className="flex flex-wrap items-center gap-2">
										<span className="text-[13px] font-medium text-fg">{b.title}</span>
										<Chip tone={OWNER_TONE[b.owner_kind]} title={`Responsable: ${BLOCKER_OWNER_LABEL[b.owner_kind]}`}>
											{BLOCKER_OWNER_SHORT[b.owner_kind]}
										</Chip>
										<span className="text-[11px] text-fg-3">desde {openDaysLabel(b.created_at, today)}</span>
									</div>
									{b.notes && <div className="mt-0.5 text-[12px] text-fg-2">{b.notes}</div>}
								</div>
								<div className="flex shrink-0 items-center gap-1">
									<Button size="xs" icon={<ShieldCheck className="size-3 text-ok" />} onClick={() => resolve(b)}>
										Resolver
									</Button>
									<IconButton
										label="Borrar bloqueo"
										onClick={() => a.deleteBlocker(b.id)}
										className="opacity-0 group-hover:opacity-100 hover:bg-danger-soft hover:text-danger"
									>
										<X className="size-3.5" />
									</IconButton>
								</div>
							</motion.div>
						))}
					</AnimatePresence>
				</div>
			)}

			{resolved.length > 0 && (
				<div className="mt-2.5">
					<button
						type="button"
						onClick={() => setShowResolved(!showResolved)}
						className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[11.5px] text-fg-3 hover:bg-hover hover:text-fg-2"
					>
						<ChevronDown className={cx('size-3.5 transition-transform', !showResolved && '-rotate-90')} />
						Bloqueos resueltos ({resolved.length})
					</button>
					{showResolved && (
						<div className="mt-1 space-y-1">
							{resolved.map((b) => (
								<div key={b.id} className="group flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] text-fg-3 hover:bg-hover">
									<ShieldCheck className="size-3.5 shrink-0 text-ok" />
									<span className="min-w-0 flex-1 truncate line-through">{b.title}</span>
									<Chip tone="ghost">{BLOCKER_OWNER_SHORT[b.owner_kind]}</Chip>
									{b.resolved_at && <span className="text-[11px]">Resuelto {formatDay(b.resolved_at.slice(0, 10), today)}</span>}
									<button
										type="button"
										onClick={() => a.resolveBlocker(b.id, { resolved: false })}
										className="hidden items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-fg-2 group-hover:inline-flex hover:bg-active"
										title="Reabrir bloqueo"
									>
										<RotateCcw className="size-3" /> Reabrir
									</button>
									<IconButton label="Borrar bloqueo" onClick={() => a.deleteBlocker(b.id)} className="hidden size-6 group-hover:flex hover:text-danger">
										<X className="size-3" />
									</IconButton>
								</div>
							))}
						</div>
					)}
				</div>
			)}
		</section>
	);
}
