// Vista por cuenta: cada empresa con todo lo suyo (follow-ups, tareas, PoCs, contactos e historial).
// Las cuentas salen solas de la empresa de cada tarea y de cada PoC; también se pueden crear a mano (antes de tener nada).

import { Briefcase, Building2, ChevronRight, ExternalLink, Hand, Handshake, Hourglass, Link2, Mail, Plus, Send, Timer, Trash2 } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { daysBetween, formatDay } from '../../shared/dates.js';
import { fold } from '../../shared/quickparse.js';
import { useAccount, useAccounts, useActions, useToday } from '../api/hooks';
import { useQueryClient } from '@tanstack/react-query';
import type { AccountSummary } from '../api/types';
import { Chip, EmptyState, PocDot } from '../components/bits';
import { AccountLocationButton } from '../components/AccountLocation';
import { Composer } from '../components/Composer';
import { DealToggle } from '../components/DealToggle';
import { Avatar } from '../components/PocDetails';
import { SearchField } from '../components/SearchField';
import { DoneSection, Group, TaskList } from '../components/TaskList';
import { Timeline } from '../components/Timeline';
import { Button, Confirm, Dialog, IconButton, inputClass, Popover, SectionTitle } from '../components/ui';
import { openExternal } from '../lib/bridge';
import { plural, VIA_LABEL } from '../lib/format';
import { useUI } from '../lib/store';
import { useListIds, ViewBody, ViewHeader } from './common';
import { PocCard } from './PocViews';

const ACCOUNT_COLORS = ['#142CD1', '#1D9E75', '#D85A30', '#7F77DD', '#D4537E', '#BA7517', '#0E9AA7', '#639922'];

export function accountColor(name: string) {
	let h = 0;
	for (const c of fold(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
	return ACCOUNT_COLORS[h % ACCOUNT_COLORS.length];
}

const openCount = (a: AccountSummary) => a.followups + a.waiting + a.tasks + a.poc_items;

function idleText(last: string | null, today: string) {
	if (!last) return 'Sin movimientos';
	const d = daysBetween(last.slice(0, 10), today);
	return d === 0 ? 'Movimiento hoy' : d === 1 ? 'Movimiento ayer' : `Último movimiento hace ${d} días`;
}

export function AccountRow({ account, today }: { account: AccountSummary; today: string }) {
	const go = useUI((s) => s.go);
	return (
		<button
			type="button"
			onClick={() => go({ kind: 'account', name: account.name })}
			className="group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-hover"
		>
			<Avatar name={account.name} color={accountColor(account.name)} size={32} />
			<div className="min-w-0 flex-1">
				<div className="flex items-center gap-2">
					<span className="truncate text-[13.5px] font-medium">{account.name}</span>
					{account.deal_open && (
						<Chip tone="accent" icon={<Briefcase />}>
							Deal abierto
						</Chip>
					)}
					{account.pocs.map((p) => (
						<Chip key={p.id} tone="neutral" icon={<PocDot color={p.color} className="size-1.5" />}>
							{p.kind === 'rfp' ? `RFP · ${p.name}` : p.name}
						</Chip>
					))}
				</div>
				<div className="mt-1 flex flex-wrap items-center gap-1.5">
					{account.followups + account.poc_items > 0 && (
						<Chip tone="accent" icon={<Hand />}>
							{account.followups + account.poc_items} me toca
						</Chip>
					)}
					{account.waiting > 0 && (
						<Chip tone="warn" icon={<Hourglass />}>
							{account.waiting} esperando
						</Chip>
					)}
					{account.tasks > 0 && <Chip tone="neutral">{plural(account.tasks, 'tarea', 'tareas')}</Chip>}
					{account.overdue > 0 && <Chip tone="danger">{plural(account.overdue, 'atrasada', 'atrasadas')}</Chip>}
					{!openCount(account) && <span className="text-[11.5px] text-fg-3">Nada abierto</span>}
				</div>
			</div>
			<div className="hidden shrink-0 flex-col items-end gap-0.5 text-[11.5px] sm:flex">
				{account.next_due && <span className="text-fg-2">Próximo: {formatDay(account.next_due, today)}</span>}
				<span className="text-fg-3">{idleText(account.last_activity_at, today)}</span>
			</div>
			{account.hubspot_url && (
				<span
					role="link"
					tabIndex={0}
					onClick={(e) => {
						e.stopPropagation();
						openExternal(account.hubspot_url!);
					}}
					title={`Abrir ${account.name} en HubSpot`}
					className="flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-teal hover:bg-teal-soft"
				>
					<ExternalLink className="size-3" /> HubSpot
				</span>
			)}
			<ChevronRight className="size-4 shrink-0 text-fg-3 opacity-0 transition-opacity group-hover:opacity-100" />
		</button>
	);
}

/** Alta de una cuenta a mano: nombre y, si quieres, su empresa en HubSpot. Al crearla se abre su ficha. */
export function NewAccountDialog({ open, onOpenChange, initialName = '' }: { open: boolean; onOpenChange: (o: boolean) => void; initialName?: string }) {
	const a = useActions();
	const go = useUI((s) => s.go);
	const [name, setName] = useState(initialName);
	const [hubspot, setHubspot] = useState('');
	const [busy, setBusy] = useState(false);
	const reset = () => {
		setName(initialName);
		setHubspot('');
	};
	const submit = async () => {
		if (!name.trim() || busy) return;
		setBusy(true);
		try {
			const acc = await a.createAccount({ name: name.trim(), ...(hubspot.trim() ? { hubspot: hubspot.trim() } : {}) });
			onOpenChange(false);
			reset();
			go({ kind: 'account', name: acc.name });
		} catch {
			// El error ya sale en un toast.
		} finally {
			setBusy(false);
		}
	};
	return (
		<Dialog
			open={open}
			onOpenChange={(o) => {
				if (o) setName(initialName);
				onOpenChange(o);
			}}
			title="Nueva cuenta"
			description="Para tenerla antes de su primera tarea o PoC. Lo demás (ubicación, deal), en su ficha."
		>
			<form
				className="space-y-3"
				onSubmit={(e) => {
					e.preventDefault();
					submit();
				}}
			>
				<label className="block">
					<span className="mb-1 block text-[12px] font-medium text-fg-2">Nombre</span>
					<input autoFocus value={name} onChange={(e) => setName(e.target.value)} list="zd-companies" placeholder="Empresa" className={inputClass} />
				</label>
				<label className="block">
					<span className="mb-1 block text-[12px] font-medium text-fg-2">Empresa en HubSpot (opcional)</span>
					<input value={hubspot} onChange={(e) => setHubspot(e.target.value)} placeholder="Enlace de la empresa o su ID" className={inputClass} />
				</label>
				<div className="flex justify-end gap-2 pt-1">
					<Button type="button" onClick={() => onOpenChange(false)}>
						Cancelar
					</Button>
					<Button type="submit" variant="primary" disabled={!name.trim() || busy}>
						Crear cuenta
					</Button>
				</div>
			</form>
		</Dialog>
	);
}

export function AccountsView() {
	const today = useToday();
	const { data: accounts = [], isLoading } = useAccounts();
	const [q, setQ] = useState('');
	const [creating, setCreating] = useState(false);
	useListIds([]);
	const shown = useMemo(() => {
		const fq = fold(q.trim());
		return fq ? accounts.filter((a) => fold(a.name).includes(fq)) : accounts;
	}, [accounts, q]);
	const active = shown.filter((a) => openCount(a) > 0);
	const quiet = shown.filter((a) => openCount(a) === 0);

	return (
		<>
			<ViewHeader
				icon={<Building2 />}
				iconClass="bg-accent-soft text-accent-text"
				title="Cuentas"
				subtitle={
					isLoading ? ' ' : `${plural(accounts.length, 'cuenta', 'cuentas')} · ${accounts.filter((a) => openCount(a) > 0).length} con algo abierto`
				}
				right={
					<>
						<SearchField value={q} onChange={setQ} placeholder="Filtrar cuentas…" className="w-52 focus-within:w-68" />
						<Button variant="primary" icon={<Plus className="size-3.5" />} onClick={() => setCreating(true)}>
							Nueva cuenta
						</Button>
					</>
				}
			/>
			<NewAccountDialog open={creating} onOpenChange={setCreating} initialName={shown.length ? '' : q.trim()} />
			<ViewBody>
				{!isLoading && !accounts.length && (
					<EmptyState icon={<Building2 />} title="Todavía no hay cuentas">
						Las cuentas salen solas: cada vez que pones la empresa en una tarea o creas una PoC, aparece aquí con todo lo suyo. También
						puedes crear una con «Nueva cuenta».
					</EmptyState>
				)}
				{active.length > 0 && (
					<Group title="Con algo abierto" count={active.length}>
						{active.map((a) => (
							<AccountRow key={a.key} account={a} today={today} />
						))}
					</Group>
				)}
				{quiet.length > 0 && (
					<Group title="Sin nada abierto" count={quiet.length}>
						{quiet.map((a) => (
							<AccountRow key={a.key} account={a} today={today} />
						))}
					</Group>
				)}
				{accounts.length > 0 && !shown.length && (
					<div className="flex items-center gap-3 px-3 py-6 text-[13px] text-fg-3">
						Ninguna cuenta coincide con «{q}».
						<Button size="xs" variant="soft" icon={<Plus className="size-3" />} onClick={() => setCreating(true)}>
							Crear «{q.trim()}»
						</Button>
					</div>
				)}
			</ViewBody>
		</>
	);
}

function Tile({ icon, label, value, hint }: { icon: ReactNode; label: string; value: ReactNode; hint?: string }) {
	return (
		<div className="rounded-xl bg-hover px-3.5 py-3">
			<div className="flex items-center gap-1.5 text-[11.5px] text-fg-3 [&>svg]:size-3.5">
				{icon}
				{label}
			</div>
			<div className="mt-1 text-[22px] leading-7 font-semibold">{value}</div>
			{hint && <div className="text-[11px] text-fg-3">{hint}</div>}
		</div>
	);
}

/** Enlace de la cuenta a su empresa en HubSpot: abrirlo, cambiarlo o pegarlo por primera vez. */
function AccountHubspot({ name, url }: { name: string; url: string | null }) {
	const a = useActions();
	const [open, setOpen] = useState(false);
	const [value, setValue] = useState('');
	const save = async (v: string | null) => {
		await a.setAccountHubspot(name, v);
		setOpen(false);
		setValue('');
	};
	const editor = (
		<div className="w-80">
			<div className="mb-2 text-[13px] font-semibold">Empresa en HubSpot</div>
			<input
				autoFocus
				value={value}
				onChange={(e) => setValue(e.target.value)}
				onKeyDown={(e) => e.key === 'Enter' && value.trim() && save(value)}
				placeholder="Pega el enlace de la empresa o su ID"
				className={inputClass}
			/>
			<div className="mt-3 flex justify-between gap-2">
				{url ? (
					<Button variant="ghost" size="sm" onClick={() => save(null)}>
						Quitar enlace
					</Button>
				) : (
					<span />
				)}
				<Button variant="primary" size="sm" disabled={!value.trim()} onClick={() => save(value)}>
					Guardar
				</Button>
			</div>
		</div>
	);
	return (
		<div className="flex items-center gap-1.5">
			{url && (
				<Button size="sm" icon={<ExternalLink className="size-3.5" />} onClick={() => openExternal(url)}>
					Abrir en HubSpot
				</Button>
			)}
			<Popover
				open={open}
				onOpenChange={setOpen}
				align="end"
				trigger={
					url ? (
						<IconButton label="Cambiar el enlace de HubSpot">
							<Link2 className="size-3.5" />
						</IconButton>
					) : (
						<Button size="sm" icon={<Link2 className="size-3.5" />}>
							Enlazar con HubSpot
						</Button>
					)
				}
			>
				{editor}
			</Popover>
		</div>
	);
}

/**
 * Nombre de la cuenta, editable en la cabecera (clic, escribir, ↩). Cambia en todas sus tareas, PoCs y notas. Si ya
 * hay otra cuenta con ese nombre, pregunta antes de juntarlas.
 */
function AccountName({ name }: { name: string }) {
	const a = useActions();
	const go = useUI((s) => s.go);
	const qc = useQueryClient();
	const [draft, setDraft] = useState(name);
	const [merge, setMerge] = useState<string | null>(null);
	const rename = async (next: string, withMerge = false) => {
		try {
			const acc = await a.renameAccount(name, next, withMerge);
			go({ kind: 'account', name: acc.name });
		} catch {
			setDraft(name);
		}
	};
	const commit = () => {
		const next = draft.trim();
		if (!next || next === name) return setDraft(name);
		const other = (qc.getQueryData<AccountSummary[]>(['accounts']) ?? []).find((x) => x.key === fold(next).trim() && x.key !== fold(name).trim());
		if (other) setMerge(other.name);
		else rename(next);
	};
	return (
		<>
			<input
				value={draft}
				onChange={(e) => setDraft(e.target.value)}
				onBlur={commit}
				onKeyDown={(e) => {
					if (e.key === 'Enter') {
						// Sin preventDefault, la misma pulsación activaría el botón del aviso de juntar cuentas.
						e.preventDefault();
						(e.target as HTMLInputElement).blur();
					}
					if (e.key === 'Escape') {
						setDraft(name);
						setTimeout(() => (e.target as HTMLInputElement).blur());
					}
				}}
				title="Clic para cambiar el nombre"
				aria-label="Nombre de la cuenta"
				className="no-drag -mx-1.5 w-full min-w-0 rounded-lg bg-transparent px-1.5 font-display text-[26px] leading-8 font-bold tracking-tight outline-none hover:bg-hover focus:bg-hover"
			/>
			<Confirm
				open={!!merge}
				onOpenChange={(o) => {
					if (!o) {
						setMerge(null);
						setDraft(name);
					}
				}}
				title={`¿Juntar con ${merge}?`}
				description={`Ya hay una cuenta que se llama ${merge}. Todo lo de ${name} (tareas, PoCs, notas) pasará a ella y quedará una sola cuenta.`}
				confirm="Juntar cuentas"
				onConfirm={() => rename(draft.trim(), true)}
			/>
		</>
	);
}

/** Quitar una cuenta creada a mano mientras no tenga nada (las demás se van solas al quedarse sin tareas). */
function RemoveAccountButton({ name }: { name: string }) {
	const a = useActions();
	const go = useUI((s) => s.go);
	const [open, setOpen] = useState(false);
	return (
		<>
			<IconButton label="Quitar cuenta" onClick={() => setOpen(true)}>
				<Trash2 className="size-3.5" />
			</IconButton>
			<Confirm
				open={open}
				onOpenChange={setOpen}
				title={`¿Quitar ${name}?`}
				description="Todavía no tiene tareas, PoCs ni notas. Se borran su enlace de HubSpot y su ubicación."
				confirm="Quitar cuenta"
				onConfirm={async () => {
					await a.deleteAccount(name);
					go({ kind: 'accounts' });
				}}
			/>
		</>
	);
}

export function AccountView({ name }: { name: string }) {
	const today = useToday();
	const go = useUI((s) => s.go);
	const { data, isError } = useAccount(name);
	useListIds((data?.open ?? []).map((i) => i.id));

	if (isError)
		return (
			<ViewBody>
				<EmptyState icon={<Building2 />} title="Esta cuenta ya no tiene nada">
					Puede que hayas cambiado el nombre de la empresa en sus tareas.
				</EmptyState>
			</ViewBody>
		);
	if (!data) return null;

	const mine = data.open.filter((i) => i.state === 'todo');
	const waiting = data.open.filter((i) => i.state === 'waiting');
	const opts = {
		showPoc: true,
		showCategory: true,
		sortable: false,
		listKey: `account-${data.key}`,
		movePocs: data.pocs.filter((p) => p.status === 'active'),
	};

	return (
		<>
			<ViewHeader
				icon={<Avatar name={data.name} color={accountColor(data.name)} size={32} />}
				title={<AccountName key={data.name} name={data.name} />}
				subtitle={idleText(data.last_activity_at, today)}
				right={
					<div className="flex items-center gap-3">
						<div className="flex items-center gap-1.5 text-[12px] text-fg-3">
							<Briefcase className="size-3.5" /> Deal abierto
							<DealToggle account={data.name} open={data.deal_open} />
						</div>
						<AccountLocationButton account={data} />
						<AccountHubspot name={data.name} url={data.hubspot_url} />
						{data.manual && !data.pocs.length && !data.open.length && !data.done.length && !data.activity.length && (
							<RemoveAccountButton name={data.name} />
						)}
					</div>
				}
			/>
			<ViewBody>
				<div className="mb-5 grid grid-cols-4 gap-2.5">
					<Tile icon={<Hand />} label="Te toca" value={mine.length} />
					<Tile icon={<Hourglass />} label="Esperando" value={waiting.length} />
					<Tile icon={<Send />} label="Toques" value={data.stats.touches_30d} hint="últimos 30 días" />
					<Tile
						icon={<Timer />}
						label="Tardan en responder"
						value={data.stats.avg_response_days == null ? '—' : `${data.stats.avg_response_days.toLocaleString('es-ES')} d`}
						hint={data.stats.avg_response_days == null ? 'sin respuestas todavía' : 'de media'}
					/>
				</div>

				{data.partners.length > 0 && (
					<div className="-mt-1 mb-4 flex flex-wrap items-center gap-1.5 px-1 text-[12px] text-fg-3">
						<Handshake className="size-3.5" /> Trabaja con
						{data.partners.map((p) => (
							<button
								key={p.key}
								type="button"
								onClick={() => go({ kind: 'partner', name: p.name })}
								title={p.via.map((v) => VIA_LABEL[v]).join(' · ')}
								className="inline-flex h-6 items-center rounded-md bg-ok-soft px-2 text-[12px] font-medium text-ok hover:brightness-95"
							>
								{p.name}
							</button>
						))}
					</div>
				)}

				<Composer defaults={{ category: 'followup', company: data.name }} placeholder={`Nuevo follow-up o tarea para ${data.name}…`} />

				{data.pocs.length > 0 && (
					<section className="mb-6">
						<SectionTitle>
							{data.pocs.every((p) => p.kind === 'rfp') ? 'RFPs' : data.pocs.some((p) => p.kind === 'rfp') ? 'PoCs y RFPs' : 'PoCs'}
						</SectionTitle>
						<div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-3">
							{data.pocs.map((p) => (
								<PocCard key={p.id} poc={p} today={today} />
							))}
						</div>
					</section>
				)}

				{mine.length > 0 && (
					<Group title="Te toca" icon={<Hand />} count={mine.length} tone="accent">
						<TaskList items={mine} today={today} options={opts} />
					</Group>
				)}
				{waiting.length > 0 && (
					<Group title="Esperando respuesta" icon={<Hourglass />} count={waiting.length} tone="warn">
						<TaskList items={waiting} today={today} options={opts} />
					</Group>
				)}
				{!data.open.length && <div className="mb-5 px-2.5 text-[12.5px] text-fg-3">Nada abierto con esta cuenta.</div>}
				<DoneSection items={data.done} today={today} title="Completadas en los últimos 30 días" options={opts} />

				{data.contacts.length > 0 && (
					<section className="mt-8">
						<SectionTitle>Contactos</SectionTitle>
						{data.contacts.map((c) => (
							<div key={c.name} className="group flex items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-hover">
								<Avatar name={c.name} color={accountColor(data.name)} size={28} />
								<div className="min-w-0 flex-1">
									<div className="flex items-center gap-2 text-[13px] font-medium">
										<span className="truncate">{c.name}</span>
										{c.poc && (
											<Chip tone="neutral">
												{c.kind === 'main' ? `Contacto principal · ${c.poc}` : c.kind === 'partner' ? `Partner ${c.partner ?? ''} · ${c.poc}` : `Admin en ${c.poc}`}
											</Chip>
										)}
									</div>
									<div className="truncate text-[11.5px] text-fg-3">
										{[c.role, c.email, c.tasks ? plural(c.tasks, 'tarea', 'tareas') : null].filter(Boolean).join(' · ') || '—'}
									</div>
								</div>
								{c.email && (
									<button
										type="button"
										onClick={() => openExternal(`mailto:${c.email}`)}
										aria-label={`Escribir a ${c.email}`}
										className="flex size-7 items-center justify-center rounded-md text-fg-3 opacity-0 group-hover:opacity-100 hover:bg-hover hover:text-fg"
									>
										<Mail className="size-3.5" />
									</button>
								)}
							</div>
						))}
					</section>
				)}

				<section className="mt-8">
					<SectionTitle>Historial</SectionTitle>
					<Timeline entries={data.activity} today={today} showItem />
				</section>
			</ViewBody>
		</>
	);
}
