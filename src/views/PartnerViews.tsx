// Partners: los guardados (base local) y los que salen solos del campo partner de las PoCs y RFPs. La ficha junta
// sus deals de HubSpot (en vivo), sus PoCs y RFPs, las cuentas que trae, sus contactos y lo que espera de él.

import {
	Building2,
	CheckSquare,
	ChevronRight,
	CloudDownload,
	ExternalLink,
	FlaskConical,
	Globe,
	Handshake,
	Hourglass,
	Link2,
	Mail,
	MessageSquareText,
	MoreHorizontal,
	Pencil,
	Plus,
	ScrollText,
	Square,
	Trash2,
	Trophy,
	X,
} from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { daysBetween, formatDay } from '../../shared/dates.js';
import { isOpenPoc } from '../../shared/pocs.js';
import { fold } from '../../shared/quickparse.js';
import { useActions, useHubspotPartners, useHubspotStatus, usePartner, usePartnerDeals, usePartners, useToday } from '../api/hooks';
import type { PartnerDeal, PartnerDetail, PartnerSummary, PartnerVia } from '../api/types';
import { Chip, EmptyState, PocDot } from '../components/bits';
import { MarkdownField } from '../components/MarkdownField';
import { Avatar } from '../components/PocDetails';
import { SearchField } from '../components/SearchField';
import { Group, TaskList } from '../components/TaskList';
import { Timeline } from '../components/Timeline';
import { Button, Confirm, Dialog, IconButton, inputClass, Menu, MenuItem, SectionTitle } from '../components/ui';
import { openExternal } from '../lib/bridge';
import { cx, money, plural, VIA_LABEL } from '../lib/format';
import { useUI } from '../lib/store';
import { AccountRow, accountColor } from './AccountViews';
import { useListIds, ViewBody, ViewHeader } from './common';
import { PocCard } from './PocViews';

const live = (p: Pick<PartnerSummary, 'open_pocs' | 'open_rfps'>) => p.open_pocs + p.open_rfps;

const VIA_HINT: Record<PartnerVia | 'hubspot', string> = {
	poc: 'Tiene una PoC o RFP con este partner',
	manual: 'La pusiste a mano en el partner',
	mention: 'Alguna tarea o nota suya nombra al partner',
	hubspot: 'Tiene un deal con este partner en HubSpot',
};

function waitedText(since: string, today: string) {
	const d = daysBetween(since.slice(0, 10), today);
	return d <= 0 ? 'desde hoy' : d === 1 ? 'desde ayer' : `hace ${d} días`;
}

function PartnerRow({ partner, today }: { partner: PartnerSummary; today: string }) {
	const go = useUI((s) => s.go);
	const open = partner.pocs.filter(isOpenPoc);
	return (
		<button
			type="button"
			onClick={() => go({ kind: 'partner', name: partner.name })}
			className="group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-hover"
		>
			<Avatar name={partner.name} color={accountColor(partner.name)} size={32} />
			<div className="min-w-0 flex-1">
				<div className="flex items-center gap-2">
					<span className="truncate text-[13.5px] font-medium">{partner.name}</span>
					{!partner.saved && (
						<Chip tone="neutral" title="Sale porque alguna PoC o RFP lo nombra. Edítalo para guardarlo.">
							Sin guardar
						</Chip>
					)}
					{open.slice(0, 3).map((p) => (
						<Chip key={p.id} tone="neutral" icon={<PocDot color={p.color} className="size-1.5" />}>
							{p.kind === 'rfp' ? `RFP · ${p.name}` : p.name}
						</Chip>
					))}
					{open.length > 3 && <Chip tone="neutral">+{open.length - 3}</Chip>}
				</div>
				<div className="mt-1 flex flex-wrap items-center gap-1.5">
					{partner.open_pocs > 0 && (
						<Chip tone="accent" icon={<FlaskConical />}>
							{plural(partner.open_pocs, 'PoC en curso', 'PoCs en curso')}
						</Chip>
					)}
					{partner.open_rfps > 0 && (
						<Chip tone="accent" icon={<ScrollText />}>
							{plural(partner.open_rfps, 'RFP en curso', 'RFPs en curso')}
						</Chip>
					)}
					{partner.won > 0 && (
						<Chip tone="ok" icon={<Trophy />}>
							{plural(partner.won, 'ganada', 'ganadas')}
						</Chip>
					)}
					{partner.waiting_since && (
						<Chip tone="warn" icon={<Hourglass />}>
							Esperando al partner {waitedText(partner.waiting_since, today)}
						</Chip>
					)}
					{partner.accounts.length > 0 && <Chip tone="neutral">{plural(partner.accounts.length, 'cuenta', 'cuentas')}</Chip>}
					{partner.mentions.items + partner.mentions.notes > 0 && (
						<Chip tone="neutral" icon={<MessageSquareText />} title="Tareas y notas que lo nombran">
							{plural(partner.mentions.items + partner.mentions.notes, 'mención', 'menciones')}
						</Chip>
					)}
					{!partner.pocs.length && <span className="text-[11.5px] text-fg-3">Sin PoCs ni RFPs todavía</span>}
				</div>
			</div>
			{partner.hubspot_url && (
				<span
					role="link"
					tabIndex={0}
					onClick={(e) => {
						e.stopPropagation();
						openExternal(partner.hubspot_url!);
					}}
					title={`Abrir ${partner.name} en HubSpot`}
					className="flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-teal hover:bg-teal-soft"
				>
					<ExternalLink className="size-3" /> HubSpot
				</span>
			)}
			<ChevronRight className="size-4 shrink-0 text-fg-3 opacity-0 transition-opacity group-hover:opacity-100" />
		</button>
	);
}

function Field({ label, children }: { label: string; children: ReactNode }) {
	return (
		<label className="block">
			<span className="mb-1 block text-[12px] font-medium text-fg-2">{label}</span>
			{children}
		</label>
	);
}

/** Alta o edición de un partner: nombre, valor en HubSpot, alias, web y empresa de HubSpot. */
function PartnerDialog({
	open,
	onOpenChange,
	partner,
	initialName = '',
}: {
	open: boolean;
	onOpenChange: (o: boolean) => void;
	partner?: PartnerSummary | PartnerDetail;
	initialName?: string;
}) {
	const a = useActions();
	const go = useUI((s) => s.go);
	const blank = () => ({
		name: partner?.name ?? initialName,
		hubspot_value: partner?.hubspot_value ?? '',
		aliases: (partner?.aliases ?? []).join('\n'),
		website: partner?.website ?? '',
		hubspot: partner?.hubspot_url ?? '',
	});
	const [form, setForm] = useState(blank);
	const [busy, setBusy] = useState(false);
	const set = (k: keyof ReturnType<typeof blank>) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

	const submit = async () => {
		if (!form.name.trim() || busy) return;
		setBusy(true);
		try {
			const data = {
				name: form.name.trim(),
				hubspot_value: form.hubspot_value.trim() || null,
				aliases: form.aliases,
				website: form.website.trim() || null,
				// El enlace solo se manda si cambia (y vacío lo quita).
				...((form.hubspot.trim() || null) !== (partner?.hubspot_url ?? null) ? { hubspot: form.hubspot.trim() || null } : {}),
			};
			const out = partner ? await a.updatePartner(partner.name, data) : await a.createPartner(data);
			onOpenChange(false);
			go({ kind: 'partner', name: out.name });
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
				if (o) setForm(blank());
				onOpenChange(o);
			}}
			title={partner ? (partner.saved ? `Editar ${partner.name}` : `Guardar ${partner.name}`) : 'Nuevo partner'}
			description="Se guarda solo en tu base local."
			width={480}
		>
			<form
				className="space-y-3"
				onSubmit={(e) => {
					e.preventDefault();
					submit();
				}}
			>
				<Field label="Nombre">
					<input
						autoFocus
						value={form.name}
						onChange={set('name')}
						onFocus={(e) => e.target.select()}
						list="zd-partners"
						placeholder="Partner"
						className={inputClass}
					/>
				</Field>
				<Field label="Valor en HubSpot (Partner primary / secondary del deal)">
					<input value={form.hubspot_value} onChange={set('hubspot_value')} placeholder="Tal cual sale en HubSpot" className={inputClass} />
				</Field>
				<Field label="Otras formas de escribirlo en tus PoCs (una por línea)">
					<textarea
						value={form.aliases}
						onChange={set('aliases')}
						rows={2}
						placeholder="Nombre corto, siglas…"
						className={cx(inputClass, 'h-auto resize-none py-1.5 leading-5')}
					/>
				</Field>
				<div className="grid grid-cols-2 gap-2">
					<Field label="Web">
						<input value={form.website} onChange={set('website')} placeholder="https://…" className={inputClass} />
					</Field>
					<Field label="Empresa en HubSpot">
						<input value={form.hubspot} onChange={set('hubspot')} placeholder="Enlace o ID" className={inputClass} />
					</Field>
				</div>
				<div className="flex justify-end gap-2 pt-1">
					<Button type="button" onClick={() => onOpenChange(false)}>
						Cancelar
					</Button>
					<Button type="submit" variant="primary" disabled={!form.name.trim() || busy}>
						{partner ? 'Guardar' : 'Crear partner'}
					</Button>
				</div>
			</form>
		</Dialog>
	);
}

/** Partners de HubSpot por número de deals: se marcan los que quieres y se guardan en la base local. */
function HubspotImportDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
	const a = useActions();
	const { data, isLoading, isError, error } = useHubspotPartners(open);
	const [picked, setPicked] = useState<Set<string> | null>(null);
	const [busy, setBusy] = useState(false);
	const candidates = (data ?? []).filter((p) => !p.saved);
	// Por defecto, los 10 primeros que no tienes.
	const sel = picked ?? new Set(candidates.slice(0, 10).map((p) => p.value));
	const toggle = (v: string) => {
		const next = new Set(sel);
		if (next.has(v)) next.delete(v);
		else next.add(v);
		setPicked(next);
	};
	const submit = async () => {
		setBusy(true);
		try {
			for (const value of sel) await a.createPartner({ name: value, hubspot_value: value });
			onOpenChange(false);
			setPicked(null);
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
				if (!o) setPicked(null);
				onOpenChange(o);
			}}
			title="Partners de HubSpot"
			description="Ordenados por número de deals (como partner principal o secundario) de todo el equipo. Se guardan solo en tu base local."
			width={520}
		>
			{isLoading && <div className="py-6 text-center text-[13px] text-fg-3">Leyendo los deals de HubSpot…</div>}
			{isError && <div className="py-6 text-center text-[13px] text-danger">{(error as Error).message}</div>}
			{data && (
				<>
					<div className="scroll -mx-2 max-h-[340px] px-2">
						{data.map((p) => (
							<button
								key={p.value}
								type="button"
								disabled={p.saved}
								onClick={() => toggle(p.value)}
								className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-hover disabled:opacity-50 disabled:hover:bg-transparent"
							>
								{p.saved || sel.has(p.value) ? (
									<CheckSquare className={cx('size-4', p.saved ? 'text-fg-3' : 'text-accent')} />
								) : (
									<Square className="size-4 text-fg-3" />
								)}
								<span className="flex-1 truncate">{p.value}</span>
								{p.saved && <span className="text-[11.5px] text-fg-3">Ya está</span>}
								{p.mine > 0 && <Chip tone="accent">{plural(p.mine, 'tuyo', 'tuyos')}</Chip>}
								<span className="w-16 text-right text-[12px] text-fg-2 tabular-nums">{plural(p.deals, 'deal', 'deals')}</span>
							</button>
						))}
						{!data.length && <div className="py-6 text-center text-[13px] text-fg-3">Ningún deal tiene partner en HubSpot.</div>}
					</div>
					<div className="mt-4 flex items-center justify-between gap-2">
						<span className="text-[12px] text-fg-3">{plural(sel.size, 'seleccionado', 'seleccionados')}</span>
						<div className="flex gap-2">
							<Button onClick={() => onOpenChange(false)}>Cancelar</Button>
							<Button variant="primary" disabled={!sel.size || busy} onClick={submit}>
								Añadir a Partners
							</Button>
						</div>
					</div>
				</>
			)}
		</Dialog>
	);
}

export function PartnersView() {
	const today = useToday();
	const { data: partners = [], isLoading } = usePartners();
	const { data: hs } = useHubspotStatus();
	const [q, setQ] = useState('');
	const [creating, setCreating] = useState(false);
	const [importing, setImporting] = useState(false);
	useListIds([]);
	const shown = useMemo(() => {
		const fq = fold(q.trim());
		return fq ? partners.filter((p) => fold(`${p.name} ${p.aliases.join(' ')} ${p.hubspot_value ?? ''}`).includes(fq)) : partners;
	}, [partners, q]);
	const active = shown.filter((p) => live(p) > 0);
	const quiet = shown.filter((p) => live(p) === 0);

	return (
		<>
			<ViewHeader
				icon={<Handshake />}
				iconClass="bg-ok-soft text-ok"
				title="Partners"
				subtitle={isLoading ? ' ' : `${plural(partners.length, 'partner', 'partners')} · ${partners.filter((p) => live(p) > 0).length} con algo en curso`}
				right={
					<>
						<SearchField value={q} onChange={setQ} placeholder="Filtrar partners…" className="w-48 focus-within:w-64" />
						{hs?.connected && (
							<Button icon={<CloudDownload className="size-3.5" />} onClick={() => setImporting(true)}>
								Desde HubSpot
							</Button>
						)}
						<Button variant="primary" icon={<Plus className="size-3.5" />} onClick={() => setCreating(true)}>
							Nuevo partner
						</Button>
					</>
				}
			/>
			<PartnerDialog open={creating} onOpenChange={setCreating} initialName={shown.length ? '' : q.trim()} />
			<HubspotImportDialog open={importing} onOpenChange={setImporting} />
			<ViewBody>
				{!isLoading && !partners.length && (
					<EmptyState icon={<Handshake />} title="Todavía no hay partners">
						Salen solos cuando una PoC o RFP tiene partner. También puedes crearlos a mano o traer los principales de HubSpot.
					</EmptyState>
				)}
				{active.length > 0 && (
					<Group title="Con PoCs o RFPs en curso" count={active.length}>
						{active.map((p) => (
							<PartnerRow key={p.key} partner={p} today={today} />
						))}
					</Group>
				)}
				{quiet.length > 0 && (
					<Group title="Sin nada en curso" count={quiet.length}>
						{quiet.map((p) => (
							<PartnerRow key={p.key} partner={p} today={today} />
						))}
					</Group>
				)}
				{partners.length > 0 && !shown.length && (
					<div className="flex items-center gap-3 px-3 py-6 text-[13px] text-fg-3">
						Ningún partner coincide con «{q}».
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

function DealRow({ deal, today }: { deal: PartnerDeal; today: string }) {
	const go = useUI((s) => s.go);
	return (
		<div className="group flex items-center gap-3 rounded-xl px-2.5 py-2 hover:bg-hover">
			<div className="min-w-0 flex-1">
				<div className="flex items-center gap-2">
					<span className="truncate text-[13px] font-medium">{deal.name ?? `Deal ${deal.id}`}</span>
					{deal.mine && <Chip tone="accent">Tuyo</Chip>}
					{deal.role === 'secondary' && <Chip tone="neutral">Partner secundario</Chip>}
					{deal.poc && (
						<button type="button" onClick={() => go({ kind: 'poc', id: deal.poc!.id })} title="Abrir su ficha">
							<Chip tone="teal" icon={deal.poc.kind === 'rfp' ? <ScrollText /> : <FlaskConical />}>
								{deal.poc.kind === 'rfp' ? 'RFP' : 'PoC'}
							</Chip>
						</button>
					)}
				</div>
				<div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-fg-3">
					{deal.stage && <Chip tone={deal.won ? 'ok' : deal.closed ? 'danger' : 'neutral'}>{deal.stage}</Chip>}
					{deal.company?.name && <span>{deal.company.name}</span>}
					{deal.closeDate && <span>Cierre {formatDay(deal.closeDate, today)}</span>}
				</div>
			</div>
			{deal.amount != null && <span className="shrink-0 text-[12.5px] font-medium tabular-nums">{money(deal.amount, deal.currency)}</span>}
			{deal.url && (
				<IconButton label="Abrir en HubSpot" onClick={() => openExternal(deal.url!)}>
					<ExternalLink className="size-3.5" />
				</IconButton>
			)}
		</div>
	);
}

/** Deals de HubSpot con el partner: abiertos y cerrados, tuyos o de todo el equipo. */
function PartnerDeals({ partner, onEdit, today }: { partner: PartnerDetail; onEdit: () => void; today: string }) {
	const { data: hs } = useHubspotStatus();
	const { data: deals, isLoading, isError, error } = usePartnerDeals(partner.name, hs?.connected ? partner.hubspot_value : null);
	const [onlyMine, setOnlyMine] = useState(false);
	const [showClosed, setShowClosed] = useState(false);

	let body: ReactNode;
	if (!partner.hubspot_value) {
		body = (
			<div className="flex items-center gap-3 px-2.5 text-[12.5px] text-fg-3">
				Pon su valor de HubSpot para ver aquí sus deals.
				<Button size="xs" variant="soft" icon={<Pencil className="size-3" />} onClick={onEdit}>
					Editar
				</Button>
			</div>
		);
	} else if (!hs?.connected) {
		body = <div className="px-2.5 text-[12.5px] text-fg-3">Sin conexión con HubSpot (falta HUBSPOT_TOKEN).</div>;
	} else if (isLoading) {
		body = <div className="px-2.5 text-[12.5px] text-fg-3">Leyendo deals de HubSpot…</div>;
	} else if (isError) {
		body = <div className="px-2.5 text-[12.5px] text-danger">{(error as Error).message}</div>;
	} else {
		const list = (deals ?? []).filter((d) => !onlyMine || d.mine);
		const open = list.filter((d) => !d.closed);
		const closed = list.filter((d) => d.closed);
		body = (
			<>
				{open.map((d) => (
					<DealRow key={d.id} deal={d} today={today} />
				))}
				{!open.length && <div className="px-2.5 py-1 text-[12.5px] text-fg-3">Ningún deal abierto{onlyMine ? ' tuyo' : ''}.</div>}
				{closed.length > 0 && (
					<button type="button" onClick={() => setShowClosed(!showClosed)} className="mt-1 px-2.5 text-[12px] font-medium text-fg-3 hover:text-fg-2">
						{showClosed ? 'Ocultar' : 'Ver'} {plural(closed.length, 'deal cerrado', 'deals cerrados')} ({closed.filter((d) => d.won).length} ganados)
					</button>
				)}
				{showClosed && closed.map((d) => <DealRow key={d.id} deal={d} today={today} />)}
			</>
		);
	}

	return (
		<section className="mb-6">
			<SectionTitle
				right={
					partner.hubspot_value &&
					hs?.connected &&
					deals && (
						<div className="flex rounded-lg bg-hover p-0.5 text-[11.5px] font-medium">
							{[
								[false, `Equipo · ${deals.length}`],
								[true, `Tuyos · ${deals.filter((d) => d.mine).length}`],
							].map(([v, label]) => (
								<button
									key={String(v)}
									type="button"
									onClick={() => setOnlyMine(v as boolean)}
									className={cx('rounded-md px-2 py-0.5', onlyMine === v ? 'bg-raised text-fg shadow-sm' : 'text-fg-3 hover:text-fg-2')}
								>
									{label as string}
								</button>
							))}
						</div>
					)
				}
			>
				Deals en HubSpot
			</SectionTitle>
			{body}
		</section>
	);
}

/**
 * Clientes del partner: los de sus PoCs y RFPs, los que lo nombran, los puestos a mano y las empresas de sus deals
 * en HubSpot (las que aún no están en Cuentas se pueden añadir).
 */
function PartnerAccounts({ partner, deals, today }: { partner: PartnerDetail; deals: PartnerDeal[] | undefined; today: string }) {
	const a = useActions();
	const [adding, setAdding] = useState('');
	const local = new Set(partner.accounts.map((x) => x.key));
	const hubspot = new Map<string, { name: string; url: string | null; deals: number }>();
	for (const d of deals ?? []) {
		if (!d.company?.name) continue;
		const k = fold(d.company.name).replace(/\s+/g, ' ').trim();
		const prev = hubspot.get(k);
		hubspot.set(k, { name: d.company.name, url: d.company.url, deals: (prev?.deals ?? 0) + 1 });
	}
	const hubspotOnly = [...hubspot].filter(([k]) => !local.has(k));
	const add = async (name: string) => {
		if (!name.trim()) return;
		await a.linkPartnerAccount(partner.name, name.trim()).catch(() => null);
		setAdding('');
	};

	return (
		<section className="mb-6">
			<SectionTitle
				right={
					<form
						className="flex items-center gap-1.5"
						onSubmit={(e) => {
							e.preventDefault();
							add(adding);
						}}
					>
						<input
							value={adding}
							onChange={(e) => setAdding(e.target.value)}
							list="zd-companies"
							placeholder="Añadir una cuenta a mano…"
							className={cx(inputClass, 'h-7 w-52 text-[12.5px]')}
						/>
						<Button type="submit" size="sm" disabled={!adding.trim()} icon={<Plus className="size-3.5" />}>
							Añadir
						</Button>
					</form>
				}
			>
				Clientes con este partner
			</SectionTitle>
			{partner.accounts.map((acc) => {
				const via: (PartnerVia | 'hubspot')[] = [...acc.partner_via, ...(hubspot.has(acc.key) ? (['hubspot'] as const) : [])];
				return (
					<div key={acc.key} className="group/acc flex items-center gap-1">
						<div className="min-w-0 flex-1">
							<AccountRow account={acc} today={today} />
						</div>
						<div className="flex shrink-0 gap-1">
							{via.map((v) => (
								<Chip key={v} tone={v === 'manual' ? 'accent' : v === 'hubspot' ? 'teal' : 'neutral'} title={VIA_HINT[v]}>
									{VIA_LABEL[v]}
								</Chip>
							))}
						</div>
						<IconButton
							label="Quitar del partner"
							disabled={!acc.partner_via.includes('manual')}
							onClick={() => a.unlinkPartnerAccount(partner.name, acc.name)}
							className={cx('opacity-0 group-hover/acc:opacity-100', !acc.partner_via.includes('manual') && 'invisible')}
						>
							<X className="size-3.5" />
						</IconButton>
					</div>
				);
			})}
			{hubspotOnly.map(([k, c]) => (
				<div key={k} className="flex items-center gap-3 rounded-xl px-3 py-2">
					<Avatar name={c.name} color={accountColor(c.name)} size={32} />
					<div className="min-w-0 flex-1">
						<div className="truncate text-[13.5px] font-medium">{c.name}</div>
						<div className="text-[11.5px] text-fg-3">Solo en HubSpot · {plural(c.deals, 'deal', 'deals')} con el partner</div>
					</div>
					{c.url && (
						<IconButton label="Abrir en HubSpot" onClick={() => openExternal(c.url!)}>
							<ExternalLink className="size-3.5" />
						</IconButton>
					)}
					<Button size="xs" variant="soft" icon={<Plus className="size-3" />} onClick={() => add(c.name)}>
						Añadir a Cuentas
					</Button>
				</div>
			))}
			{!partner.accounts.length && !hubspotOnly.length && (
				<div className="px-2.5 text-[12.5px] text-fg-3">
					Ninguna todavía. Salen solas con sus PoCs o al nombrar a {partner.name} en una tarea o nota de la cuenta; también puedes añadirlas a mano.
				</div>
			)}
		</section>
	);
}

export function PartnerView({ name }: { name: string }) {
	const today = useToday();
	const a = useActions();
	const go = useUI((s) => s.go);
	const { data, isError } = usePartner(name);
	const { data: hs } = useHubspotStatus();
	const { data: deals } = usePartnerDeals(name, hs?.connected ? (data?.hubspot_value ?? null) : null);
	const [editing, setEditing] = useState(false);
	const [removing, setRemoving] = useState(false);
	useListIds([...(data?.partner_items ?? []), ...(data?.mentioned_items ?? [])].map((i) => i.id));

	if (isError)
		return (
			<ViewBody>
				<EmptyState icon={<Handshake />} title="Este partner ya no está">
					Puede que lo hayas quitado o cambiado de nombre en sus PoCs.
				</EmptyState>
			</ViewBody>
		);
	if (!data) return null;

	const openPocs = data.pocs.filter((p) => isOpenPoc(p));
	const closedPocs = data.pocs.filter((p) => !isOpenPoc(p));
	const openDeals = (deals ?? []).filter((d) => !d.closed);
	const subtitle = [
		data.saved ? null : 'Sale de tus PoCs · sin guardar',
		data.hubspot_value && data.hubspot_value !== data.name ? `En HubSpot: ${data.hubspot_value}` : null,
		data.aliases.length ? `También: ${data.aliases.join(', ')}` : null,
	]
		.filter(Boolean)
		.join(' · ');

	return (
		<>
			<ViewHeader
				icon={<Avatar name={data.name} color={accountColor(data.name)} size={32} />}
				title={data.name}
				subtitle={subtitle || (data.last_activity_at ? `Último movimiento ${formatDay(data.last_activity_at.slice(0, 10), today)}` : 'Partner')}
				right={
					<>
						{data.website && (
							<IconButton label={`Abrir ${data.website}`} onClick={() => openExternal(data.website!)}>
								<Globe className="size-3.5" />
							</IconButton>
						)}
						{data.hubspot_url ? (
							<Button size="sm" icon={<ExternalLink className="size-3.5" />} onClick={() => openExternal(data.hubspot_url!)}>
								Abrir en HubSpot
							</Button>
						) : null}
						<Button size="sm" variant={data.saved ? 'secondary' : 'primary'} icon={data.saved ? <Pencil className="size-3.5" /> : <Link2 className="size-3.5" />} onClick={() => setEditing(true)}>
							{data.saved ? 'Editar' : 'Guardar partner'}
						</Button>
						{data.saved && (
							<Menu
								trigger={
									<IconButton label="Más">
										<MoreHorizontal className="size-4" />
									</IconButton>
								}
							>
								<MenuItem icon={<Trash2 />} danger onSelect={() => setRemoving(true)}>
									Quitar de Partners
								</MenuItem>
							</Menu>
						)}
					</>
				}
			/>
			<PartnerDialog open={editing} onOpenChange={setEditing} partner={data} />
			<Confirm
				open={removing}
				onOpenChange={setRemoving}
				title={`¿Quitar ${data.name}?`}
				description="Se borran sus datos y notas de tu base local. Sus PoCs y RFPs no cambian: si alguna lo nombra, seguirá saliendo sin guardar."
				confirm="Quitar"
				onConfirm={async () => {
					await a.deletePartner(data.name);
					go({ kind: 'partners' });
				}}
			/>
			<ViewBody>
				<div className="mb-5 grid grid-cols-4 gap-2.5">
					<Tile icon={<FlaskConical />} label="PoCs en curso" value={data.open_pocs} hint={data.won ? plural(data.won, 'ganada', 'ganadas') : undefined} />
					<Tile icon={<ScrollText />} label="RFPs en curso" value={data.open_rfps} />
					<Tile icon={<Building2 />} label="Cuentas" value={data.accounts.length} />
					<Tile
						icon={<Handshake />}
						label="Deals abiertos"
						value={deals ? openDeals.length : '—'}
						hint={deals ? `${openDeals.filter((d) => d.mine).length} tuyos en HubSpot` : data.hubspot_value ? 'HubSpot' : 'sin valor de HubSpot'}
					/>
				</div>

				{data.partner_items.length > 0 && (
					<Group title="Esperando al partner" icon={<Hourglass />} count={data.partner_items.length} tone="warn">
						<TaskList items={data.partner_items} today={today} options={{ showPoc: true, showCategory: false, sortable: false, listKey: `partner-${data.key}` }} />
					</Group>
				)}

				<PartnerDeals partner={data} onEdit={() => setEditing(true)} today={today} />

				{openPocs.length > 0 && (
					<section className="mb-6">
						<SectionTitle>PoCs y RFPs en curso</SectionTitle>
						<div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-3">
							{openPocs.map((p) => (
								<PocCard key={p.id} poc={p} today={today} />
							))}
						</div>
					</section>
				)}
				{closedPocs.length > 0 && (
					<section className="mb-6">
						<SectionTitle>PoCs y RFPs concluidas</SectionTitle>
						<div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-3">
							{closedPocs.map((p) => (
								<PocCard key={p.id} poc={p} today={today} />
							))}
						</div>
					</section>
				)}
				{!data.pocs.length && (
					<div className="mb-6 px-2.5 text-[12.5px] text-fg-3">
						Ninguna PoC ni RFP con este partner. Se enlazan solas al poner «{data.name}» (o uno de sus alias) como partner en la ficha de la PoC.
					</div>
				)}

				<PartnerAccounts partner={data} deals={deals} today={today} />

				{data.mentioned_items.length > 0 && (
					<Group title="Tareas que lo mencionan" icon={<MessageSquareText />} count={data.mentioned_items.length}>
						<TaskList
							items={data.mentioned_items}
							today={today}
							options={{ showPoc: true, showCategory: true, sortable: false, listKey: `partner-mentions-${data.key}` }}
						/>
					</Group>
				)}

				{data.contacts.length > 0 && (
					<section className="mb-6">
						<SectionTitle>Contactos en {data.name}</SectionTitle>
						{data.contacts.map((c) => (
							<div key={`${c.name}-${c.email}`} className="group flex items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-hover">
								<Avatar name={c.name} color={accountColor(data.name)} size={28} />
								<div className="min-w-0 flex-1">
									<div className="flex items-center gap-2 text-[13px] font-medium">
										<span className="truncate">{c.name}</span>
										{c.pocs.map((p) => (
											<button key={p.id} type="button" onClick={() => go({ kind: 'poc', id: p.id })}>
												<Chip tone="neutral">{p.kind === 'rfp' ? `RFP · ${p.name}` : p.name}</Chip>
											</button>
										))}
									</div>
									<div className="truncate text-[11.5px] text-fg-3">{[c.role, c.email].filter(Boolean).join(' · ') || '—'}</div>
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

				{data.activity.length > 0 && (
					<section className="mt-8">
						<SectionTitle>Historial donde se le nombra</SectionTitle>
						<Timeline entries={data.activity} today={today} showItem />
					</section>
				)}

				<section className="mt-8">
					<SectionTitle>Notas</SectionTitle>
					<MarkdownField
						value={data.notes}
						onSave={(notes) => a.updatePartner(data.name, { notes })}
						placeholder="Acuerdos, márgenes, con quién hablar, cómo trabajan…"
						className="rounded-xl bg-hover px-3 py-2.5"
						minHeightClass="min-h-[72px]"
					/>
				</section>
			</ViewBody>
		</>
	);
}
