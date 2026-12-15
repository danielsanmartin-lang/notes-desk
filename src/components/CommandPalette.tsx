import { Command } from 'cmdk';
import {
	Archive,
	Award,
	BarChart3,
	Building2,
	CalendarDays,
	CalendarRange,
	CircleCheck,
	FileText,
	FlaskConical,
	History,
	Link2,
	ListChecks,
	Plus,
	ScrollText,
	Search,
	Send,
	Settings,
	ShieldAlert,
	SquareCheckBig,
	StickyNote,
	Sun,
	Target,
	Trash2,
	Trophy,
	Handshake,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { fold } from '../../shared/quickparse.js';
import { useSearch } from '../api/hooks';
import { CATEGORY_LABEL } from '../lib/format';
import { useUI, type View } from '../lib/store';
import { PocDot } from './bits';
import { Kbd } from './ui';

interface Action {
	id: string;
	label: string;
	icon: ReactNode;
	hint?: string;
	run: () => void;
}

const itemClass =
	'flex h-9 cursor-default items-center gap-2.5 rounded-lg px-2.5 text-[13px] text-fg data-[selected=true]:bg-active [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-fg-3';

export function CommandPalette() {
	const { paletteOpen, setPaletteOpen, go, select, focusComposer, setNewPocOpen } = useUI();
	const [q, setQ] = useState('');
	const { data } = useSearch(q);

	const close = () => {
		setPaletteOpen(false);
		setQ('');
	};
	const nav = (view: View) => () => go(view);
	const create = (view: View) => () => {
		go(view);
		setTimeout(focusComposer, 50);
	};

	const actions: Action[] = [
		{ id: 'new-fup', label: 'Nuevo follow-up', icon: <Plus />, run: create({ kind: 'followups' }) },
		{ id: 'new-task', label: 'Nueva tarea', icon: <Plus />, hint: '⌘N', run: create({ kind: 'tasks' }) },
		{ id: 'new-poc', label: 'Nueva PoC', icon: <Plus />, run: () => setNewPocOpen('poc') },
		{ id: 'new-rfp', label: 'Nueva RFP', icon: <Plus />, run: () => setNewPocOpen('rfp') },
		{ id: 'go-today', label: 'Ir a Inicio', icon: <Sun />, hint: '⌘1', run: nav({ kind: 'today' }) },
		{ id: 'go-upcoming', label: 'Ir a Agenda', icon: <CalendarDays />, hint: '⌘2', run: nav({ kind: 'upcoming' }) },
		{ id: 'go-fup', label: 'Ir a Follow-ups', icon: <Send />, hint: '⌘3', run: nav({ kind: 'followups' }) },
		{ id: 'go-tasks', label: 'Ir a Tareas pendientes', icon: <SquareCheckBig />, hint: '⌘4', run: nav({ kind: 'tasks' }) },
		{ id: 'go-pocs', label: 'Ir a PoCs en curso', icon: <FlaskConical />, hint: '⌘5', run: nav({ kind: 'pocs' }) },
		{ id: 'go-pocs-closed', label: 'Ir a PoCs concluidas', icon: <Trophy />, run: nav({ kind: 'pocs-closed' }) },
		{ id: 'go-rfps', label: 'Ir a RFPs en curso', icon: <ScrollText />, run: nav({ kind: 'rfps' }) },
		{ id: 'go-rfps-closed', label: 'Ir a RFPs concluidas', icon: <Award />, run: nav({ kind: 'rfps-closed' }) },
		{ id: 'go-accounts', label: 'Ir a Cuentas', icon: <Building2 />, hint: '⌘6', run: nav({ kind: 'accounts' }) },
		{ id: 'go-partners', label: 'Ir a Partners', icon: <Handshake />, run: nav({ kind: 'partners' }) },
		{ id: 'go-stats', label: 'Ir a Estadísticas', icon: <BarChart3 />, hint: '⌘7', run: nav({ kind: 'stats' }) },
		{ id: 'go-weeks', label: 'Ir a Semanas', icon: <Archive />, hint: '⌘8', run: nav({ kind: 'weeks' }) },
		{ id: 'go-trash', label: 'Ir a la Papelera', icon: <Trash2 />, hint: '⌘9', run: nav({ kind: 'trash' }) },
		{ id: 'go-versions', label: 'Ir a Historial de versiones', icon: <History />, run: nav({ kind: 'versions' }) },
		{ id: 'go-settings', label: 'Ajustes', icon: <Settings />, hint: '⌘,', run: nav({ kind: 'settings' }) },
	];
	const fq = fold(q.trim());
	const shownActions = fq ? actions.filter((a) => fold(a.label).includes(fq)) : actions;
	const items = q.trim() ? (data?.items ?? []) : [];
	const found = q.trim() ? (data?.pocs ?? []) : [];
	const groups = [
		{ heading: 'PoCs', list: found.filter((p) => p.kind !== 'rfp') },
		{ heading: 'RFPs', list: found.filter((p) => p.kind === 'rfp') },
	].filter((g) => g.list.length);
	const accounts = q.trim() ? (data?.accounts ?? []) : [];
	const partners = q.trim() ? (data?.partners ?? []) : [];
	const planHits = q.trim() ? (data?.plan_hits ?? []) : [];
	const blockers = q.trim() ? (data?.blockers ?? []) : [];
	const documents = q.trim() ? (data?.documents ?? []) : [];
	const notes = q.trim() ? (data?.notes ?? []) : [];

	return (
		<Command.Dialog
			open={paletteOpen}
			onOpenChange={(o) => (o ? setPaletteOpen(true) : close())}
			label="Buscar"
			shouldFilter={false}
			loop
			overlayClassName="fixed inset-0 z-50 bg-[rgb(7_14_52/0.25)] backdrop-blur-[2px]"
			contentClassName="fixed top-[14%] left-1/2 z-50 w-[600px] max-w-[92vw] -translate-x-1/2 overflow-hidden rounded-2xl border border-line bg-raised text-fg shadow-float animate-[pop_.14s_ease-out]"
		>
			<div className="flex h-12 items-center gap-2.5 border-b border-line px-4">
				<Search className="size-4 text-fg-3" />
				<Command.Input
					value={q}
					onValueChange={setQ}
					placeholder="Busca tareas, empresas, contactos, PoCs, RFPs… o una acción"
					className="h-full flex-1 bg-transparent text-[14px] outline-none placeholder:text-fg-3"
				/>
				<Kbd>Esc</Kbd>
			</div>
			<Command.List className="scroll max-h-[380px] p-2">
				<Command.Empty className="px-3 py-6 text-center text-[13px] text-fg-3">Sin resultados para «{q}»</Command.Empty>
				{groups.map(({ heading, list }) => (
					<Command.Group key={heading} heading={heading} className="mb-1 [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-fg-3">
						{list.map((p) => (
							<Command.Item
								key={`poc-${p.id}`}
								value={`poc-${p.id}`}
								onSelect={() => {
									go({ kind: 'poc', id: p.id });
									close();
								}}
								className={itemClass}
							>
								<PocDot color={p.color} />
								<span className="flex-1 truncate">{p.name}</span>
								<span className="text-[11.5px] text-fg-3">{p.company}</span>
							</Command.Item>
						))}
					</Command.Group>
				))}
				{accounts.length > 0 && (
					<Command.Group heading="Cuentas" className="mb-1 [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-fg-3">
						{accounts.map((name) => (
							<Command.Item
								key={`account-${name}`}
								value={`account-${name}`}
								onSelect={() => {
									go({ kind: 'account', name });
									close();
								}}
								className={itemClass}
							>
								<Building2 />
								<span className="flex-1 truncate">{name}</span>
							</Command.Item>
						))}
					</Command.Group>
				)}
				{partners.length > 0 && (
					<Command.Group heading="Partners" className="mb-1 [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-fg-3">
						{partners.map((name) => (
							<Command.Item
								key={`partner-${name}`}
								value={`partner-${name}`}
								onSelect={() => {
									go({ kind: 'partner', name });
									close();
								}}
								className={itemClass}
							>
								<Handshake />
								<span className="flex-1 truncate">{name}</span>
							</Command.Item>
						))}
					</Command.Group>
				)}
				{items.length > 0 && (
					<Command.Group heading="Tareas" className="mb-1 [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-fg-3">
						{items.map((i) => (
							<Command.Item
								key={`item-${i.id}`}
								value={`item-${i.id}`}
								onSelect={() => {
									select(i.id);
									close();
								}}
								className={itemClass}
							>
								{i.state === 'done' ? <CircleCheck /> : i.category === 'followup' ? <Send /> : i.category === 'poc' ? i.poc_kind === 'rfp' ? <ScrollText /> : <FlaskConical /> : <SquareCheckBig />}
								<span className={i.state === 'done' ? 'flex-1 truncate text-fg-3 line-through' : 'flex-1 truncate'}>{i.title}</span>
								<span className="shrink-0 text-[11.5px] text-fg-3">{i.poc_name ?? i.company ?? CATEGORY_LABEL[i.category]}</span>
							</Command.Item>
						))}
					</Command.Group>
				)}
				{planHits.length > 0 && (
					<Command.Group heading="Plan de PoC" className="mb-1 [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-fg-3">
						{planHits.map((h) => (
							<Command.Item
								key={`plan-${h.kind}-${h.id}`}
								value={`plan-${h.kind}-${h.id}`}
								onSelect={() => {
									go({ kind: 'poc', id: h.poc_id });
									close();
								}}
								className={itemClass}
							>
								{h.kind === 'prereq' ? <ListChecks /> : h.kind === 'event' ? <CalendarRange /> : <Target />}
								<span className="flex-1 truncate">{h.title}</span>
								<span className="shrink-0 text-[11.5px] text-fg-3">
									{h.poc_name} · {h.subtitle}
								</span>
							</Command.Item>
						))}
					</Command.Group>
				)}
				{blockers.length > 0 && (
					<Command.Group heading="Bloqueos" className="mb-1 [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-fg-3">
						{blockers.map((b) => (
							<Command.Item
								key={`blocker-${b.id}`}
								value={`blocker-${b.id}`}
								onSelect={() => {
									go({ kind: 'poc', id: b.poc_id });
									close();
								}}
								className={itemClass}
							>
								<ShieldAlert />
								<span className={b.resolved_at ? 'flex-1 truncate text-fg-3 line-through' : 'flex-1 truncate'}>{b.title}</span>
								<span className="shrink-0 text-[11.5px] text-fg-3">{b.poc_name}</span>
							</Command.Item>
						))}
					</Command.Group>
				)}
				{documents.length > 0 && (
					<Command.Group heading="Documentos y enlaces" className="mb-1 [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-fg-3">
						{documents.map((d) => (
							<Command.Item
								key={`doc-${d.poc_id}-${d.name}`}
								value={`doc-${d.poc_id}-${d.name}`}
								onSelect={() => {
									go({ kind: 'poc', id: d.poc_id });
									close();
								}}
								className={itemClass}
							>
								{d.url ? <Link2 /> : <FileText />}
								<span className="flex-1 truncate">{d.url ? d.name.replace(/\.(webloc|url)$/i, '') : d.name}</span>
								<span className="shrink-0 text-[11.5px] text-fg-3">{d.poc_name}</span>
							</Command.Item>
						))}
					</Command.Group>
				)}
				{notes.length > 0 && (
					<Command.Group heading="Notas" className="mb-1 [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-fg-3">
						{notes.map((n) => (
							<Command.Item
								key={`note-${n.id}`}
								value={`note-${n.id}`}
								onSelect={() => {
									if (n.poc_id) go({ kind: 'poc', id: n.poc_id });
									else if (n.company) go({ kind: 'account', name: n.company });
									close();
								}}
								className={itemClass}
							>
								<StickyNote />
								<span className="flex-1 truncate">{n.body}</span>
								<span className="shrink-0 text-[11.5px] text-fg-3">{n.poc_name ?? n.company}</span>
							</Command.Item>
						))}
					</Command.Group>
				)}
				{shownActions.length > 0 && (
					<Command.Group heading="Acciones" className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-fg-3">
						{shownActions.map((a) => (
							<Command.Item
								key={a.id}
								value={a.id}
								onSelect={() => {
									a.run();
									close();
								}}
								className={itemClass}
							>
								{a.icon}
								<span className="flex-1">{a.label}</span>
								{a.hint && <Kbd>{a.hint}</Kbd>}
							</Command.Item>
						))}
					</Command.Group>
				)}
			</Command.List>
		</Command.Dialog>
	);
}
