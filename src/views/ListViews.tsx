import { AlarmClock, CircleDashed, Coffee, Hand, Hourglass, Inbox, ListTodo, PartyPopper, RotateCcw, Search, Send, SquareCheckBig, Star, Sun, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { daysBetween } from '../../shared/dates.js';
import { fold } from '../../shared/quickparse.js';
import { searchTerms } from '../../shared/search.js';
import { useActions, useItems, useSearchItems, useToday } from '../api/hooks';
import type { Item } from '../api/types';
import { Chip, EmptyState } from '../components/bits';
import { Composer } from '../components/Composer';
import { PendingDecisionsGroup } from '../components/PendingDecisions';
import { PocPlanAlertsGroup } from '../components/PocPlanAlerts';
import { RfpDeadlinesGroup } from '../components/RfpDeadlines';
import { SearchField } from '../components/SearchField';
import { StaleDealsGroup } from '../components/StaleDeals';
import { StalePocsGroup } from '../components/StalePocs';
import { UpcomingHolidays } from '../components/UpcomingHolidays';
import { DoneSection, Group, TaskList } from '../components/TaskList';
import { Button, Confirm } from '../components/ui';
import { capFirst, cx, longDate, plural } from '../lib/format';
import { useUI } from '../lib/store';
import { useListIds, ViewBody, ViewHeader } from './common';

function matchesTerms(i: Item, terms: string[]) {
	if (!terms.length) return true;
	const hay = fold(`${i.title} ${i.notes ?? ''} ${i.company ?? ''} ${i.contact ?? ''} ${i.poc_name ?? ''} ${(i.subs ?? []).map((s) => s.title).join(' ')}`);
	return terms.every((t) => hay.includes(t));
}

/** Espera a que dejes de teclear un momento antes de buscar. */
function useDebounced<T>(value: T, ms = 160) {
	const [v, setV] = useState(value);
	useEffect(() => {
		const t = setTimeout(() => setV(value), ms);
		return () => clearTimeout(t);
	}, [value, ms]);
	return v;
}

export function TodayView() {
	const today = useToday();
	const [query, setQuery] = useState('');
	const q = useDebounced(query.trim());
	const searching = query.trim().length > 0;
	const terms = searchTerms(q);
	const { data: found, isPlaceholderData } = useSearchItems(q);
	// Mientras tecleas o llega la respuesta se dejan los resultados anteriores, sin parpadeos.
	const stale = !found || isPlaceholderData || q !== query.trim();
	const { data, isLoading } = useItems('today');
	const items = data?.items ?? [];
	const chase = items.filter((i) => i.state === 'waiting' && i.due_date && i.due_date <= today);
	const overdue = items.filter((i) => !chase.includes(i) && i.due_date && i.due_date < today);
	const now = items.filter((i) => !chase.includes(i) && i.due_date === today);
	const flagged = items.filter((i) => !chase.includes(i) && !overdue.includes(i) && !now.includes(i));
	const undated = data?.undated ?? [];
	const results = q ? (found?.items ?? []) : [];
	const resultsDone = q ? (found?.done ?? []) : [];
	useListIds((searching ? [...results, ...resultsDone] : [...chase, ...overdue, ...now, ...flagged, ...undated]).map((i) => i.id));
	const opts = { showPoc: true, showCategory: true, sortable: false, listKey: 'today', nested: false };
	const searchOpts = { ...opts, listKey: 'search', highlight: terms };
	const total = results.length + resultsDone.length;

	return (
		<>
			<ViewHeader
				icon={<Sun />}
				iconClass="bg-warn-soft text-warn"
				title="Inicio"
				subtitle={capFirst(longDate(today))}
				right={<SearchField value={query} onChange={setQuery} placeholder="Buscar en tus notas…" />}
			/>
			{/* Dos columnas si cabe: a la izquierda, los festivos; a la derecha, lo de siempre. Si no, los festivos van al final. */}
			<div className="scroll min-h-0 flex-1">
				<div className="@container mx-auto max-w-[1060px] px-8 pb-24">
					<div className="grid gap-6 @min-[52rem]:grid-cols-[220px_minmax(0,780px)] @min-[52rem]:justify-center">
						<aside className="order-2 @min-[52rem]:sticky @min-[52rem]:top-0 @min-[52rem]:order-none @min-[52rem]:self-start">
							<UpcomingHolidays today={today} />
						</aside>
						<div className="min-w-0">
							{searching ? (
								<>
									<div className="mb-3 px-2.5 text-[12.5px] text-fg-2">
										{stale ? 'Buscando…' : total > 0 && `${plural(total, 'resultado', 'resultados')} para «${q}»`}
									</div>
									{!stale && total === 0 && (
										<EmptyState icon={<Search />} title={`Nada coincide con «${q}»`}>
											Se busca en el título, las notas, la empresa, el contacto, la PoC y lo apuntado en el historial de cada tarea.
										</EmptyState>
									)}
									{results.length > 0 && (
										<Group title="Pendientes" icon={<ListTodo />} count={results.length}>
											<TaskList items={results} today={today} options={searchOpts} />
										</Group>
									)}
									<DoneSection key={q} items={resultsDone} today={today} title="Completadas" options={searchOpts} defaultOpen={!results.length} />
								</>
							) : (
								<>
									<Composer defaults={{ category: 'task' }} placeholder="Nueva tarea o follow-up… (elige tipo y fecha al escribir)" />
									{!isLoading && !items.length && !undated.length && (
										<EmptyState icon={(data?.done.length ?? 0) > 0 ? <PartyPopper /> : <Coffee />} title={(data?.done.length ?? 0) > 0 ? 'Todo hecho por hoy' : 'Nada pendiente para hoy'}>
											{(data?.done.length ?? 0) > 0
												? `Has completado ${plural(data!.done.length, 'tarea', 'tareas')} hoy.`
												: 'Aquí aparece lo que vence hoy, los follow-ups que toca perseguir, lo destacado y lo que no tiene fecha.'}
										</EmptyState>
									)}
									<RfpDeadlinesGroup today={today} />
									<PendingDecisionsGroup today={today} />
									<PocPlanAlertsGroup today={today} />
									<StalePocsGroup today={today} />
									<StaleDealsGroup today={today} />
									{chase.length > 0 && (
										<Group title="Toca volver a perseguir" icon={<AlarmClock />} count={chase.length} tone="warn">
											<TaskList items={chase} today={today} options={opts} />
										</Group>
									)}
									{overdue.length > 0 && (
										<Group title="Atrasadas" icon={<Hourglass />} count={overdue.length}>
											<TaskList items={overdue} today={today} options={opts} />
										</Group>
									)}
									{now.length > 0 && (
										<Group title="Para hoy" icon={<Sun />} count={now.length} tone="accent">
											<TaskList items={now} today={today} options={opts} />
										</Group>
									)}
									{flagged.length > 0 && (
										<Group title="Destacadas" icon={<Star />} count={flagged.length}>
											<TaskList items={flagged} today={today} options={opts} />
										</Group>
									)}
									{undated.length > 0 && (
										<Group
											title="Sin fecha"
											icon={<CircleDashed />}
											count={undated.length}
											right={<span className="text-[11px] text-fg-3">Ponles fecha para que salgan cuando toquen</span>}
										>
											<TaskList items={undated} today={today} options={opts} />
										</Group>
									)}
									<DoneSection items={data?.done ?? []} today={today} title="Completadas hoy" options={opts} />
								</>
							)}
						</div>
					</div>
				</div>
			</div>
		</>
	);
}

/** Con subtareas abiertas, una tarea está «esperando» solo si todas sus subtareas lo están. */
function effectiveState(i: Item) {
	const open = (i.subs ?? []).filter((x) => x.state !== 'done');
	if (!open.length) return i.state;
	return open.every((x) => x.state === 'waiting') ? 'waiting' : 'todo';
}

export function FollowUpsView() {
	const today = useToday();
	const [includePoc, setIncludePoc] = useState(false);
	const [query, setQuery] = useState('');
	const terms = searchTerms(query);
	const { data, isLoading } = useItems('followups', { includePoc });
	const allItems = data?.items ?? [];
	const items = terms.length ? allItems.filter((i) => matchesTerms(i, terms)) : allItems;
	const doneItems = terms.length ? (data?.done ?? []).filter((i) => matchesTerms(i, terms)) : (data?.done ?? []);
	const mine = items.filter((i) => effectiveState(i) === 'todo');
	const waiting = items.filter((i) => effectiveState(i) === 'waiting');
	useListIds([...mine, ...waiting].map((i) => i.id));
	const opts = { showPoc: true, sortable: false, listKey: 'followups', highlight: terms };
	const due = items.filter((i) => i.due_date && i.due_date <= today).length;

	return (
		<>
			<ViewHeader
				icon={<Send />}
				iconClass="bg-accent-soft text-accent-text"
				title="Follow-ups"
				subtitle={
					<>
						{plural(mine.length, 'te toca', 'te tocan')} · {waiting.length} esperando respuesta
						{due > 0 && <span className="text-danger"> · {due} para hoy</span>}
					</>
				}
				right={
					<div className="flex items-center gap-2">
						<SearchField value={query} onChange={setQuery} placeholder="Filtrar follow-ups…" className="w-48 focus-within:w-64" />
						<button
							type="button"
							onClick={() => setIncludePoc(!includePoc)}
							className={cx(
								'h-7 rounded-lg px-2.5 text-[12px] font-medium transition-colors',
								includePoc ? 'bg-accent-soft text-accent-text' : 'text-fg-2 hover:bg-hover',
							)}
							title="Muestra también las tareas de PoCs que están esperando respuesta"
						>
							Incluir PoCs en espera
						</button>
					</div>
				}
			/>
			<ViewBody>
				<Composer defaults={{ category: 'followup' }} placeholder="Nuevo follow-up… (prueba «Llamar a Nombre Apellido mañana»)" />
				{!isLoading && !allItems.length && (
					<EmptyState icon={<Send />} title="Sin follow-ups abiertos">
						Apunta a quién tienes que perseguir. Cada vez que le escribas, registra el toque y Notes Desk te recordará cuándo volver.
					</EmptyState>
				)}
				{!isLoading && !!allItems.length && !items.length && !doneItems.length && (
					<div className="px-2.5 py-6 text-[13px] text-fg-3">Ningún follow-up coincide con «{query.trim()}».</div>
				)}
				{mine.length > 0 && (
					<Group title="Me toca" icon={<Hand />} count={mine.length} tone="accent">
						<TaskList items={mine} today={today} options={opts} />
					</Group>
				)}
				{waiting.length > 0 && (
					<Group title="Esperando respuesta" icon={<Hourglass />} count={waiting.length} tone="warn">
						<TaskList items={waiting} today={today} options={opts} />
					</Group>
				)}
				<DoneSection items={doneItems} today={today} options={opts} />
			</ViewBody>
		</>
	);
}

export function TasksView() {
	const today = useToday();
	const [query, setQuery] = useState('');
	const terms = searchTerms(query);
	const { data, isLoading } = useItems('tasks');
	const allItems = data?.items ?? [];
	const items = terms.length ? allItems.filter((i) => matchesTerms(i, terms)) : allItems;
	const doneItems = terms.length ? (data?.done ?? []).filter((i) => matchesTerms(i, terms)) : (data?.done ?? []);
	useListIds(items.map((i) => i.id));
	const opts = { sortable: !terms.length, listKey: 'tasks', queryKey: ['items', 'tasks', {}] as const, highlight: terms };

	return (
		<>
			<ViewHeader
				icon={<SquareCheckBig />}
				iconClass="bg-teal-soft text-teal"
				title="Tareas pendientes"
				subtitle={plural(items.length, 'pendiente', 'pendientes')}
				right={<SearchField value={query} onChange={setQuery} placeholder="Filtrar tareas…" className="w-52 focus-within:w-68" />}
			/>
			<ViewBody>
				<Composer defaults={{ category: 'task' }} placeholder="Nueva tarea… (prueba «Empresa: consultar con Nombre el jueves !»)" />
				{!isLoading && !allItems.length && (
					<EmptyState icon={<Inbox />} title="Bandeja limpia">
						No tienes tareas pendientes. Escribe arriba para añadir una.
					</EmptyState>
				)}
				{!isLoading && !!allItems.length && !items.length && !doneItems.length && (
					<div className="px-2.5 py-6 text-[13px] text-fg-3">Ninguna tarea coincide con «{query.trim()}».</div>
				)}
				<TaskList items={items} today={today} options={opts} />
				<DoneSection items={doneItems} today={today} options={opts} />
			</ViewBody>
		</>
	);
}

export function TrashView() {
	const today = useToday();
	const { data, isLoading } = useItems('trash');
	const a = useActions();
	const select = useUI((s) => s.select);
	const [confirm, setConfirm] = useState<'empty' | Item | null>(null);
	const items = data?.items ?? [];

	return (
		<>
			<ViewHeader
				icon={<Trash2 />}
				iconClass="bg-hover text-fg-2"
				title="Papelera"
				subtitle="Lo borrado se puede recuperar hasta que vacíes la papelera."
				right={
					items.length > 0 && (
						<Button variant="danger" onClick={() => setConfirm('empty')}>
							Vaciar papelera
						</Button>
					)
				}
			/>
			<ViewBody>
				{!isLoading && !items.length && (
					<EmptyState icon={<Trash2 />} title="La papelera está vacía" />
				)}
				<div className="flex flex-col">
					{items.map((i) => (
						<div key={i.id} className="group flex items-center gap-3 rounded-xl px-2.5 py-2 hover:bg-hover" onClick={() => select(i.id)}>
							<div className="min-w-0 flex-1">
								<div className="truncate text-[13.5px] text-fg-2">{i.title}</div>
								<div className="mt-0.5 flex items-center gap-1.5">
									<Chip tone="ghost">{i.poc_name ?? (i.category === 'followup' ? 'Follow-up' : 'Tarea')}</Chip>
									{i.deleted_at && <span className="text-[11px] text-fg-3">Borrada hace {Math.max(0, daysBetween(i.deleted_at.slice(0, 10), today))} días</span>}
								</div>
							</div>
							<Button size="xs" icon={<RotateCcw className="size-3" />} onClick={(e) => (e.stopPropagation(), a.restore(i.id))}>
								Restaurar
							</Button>
							<Button size="xs" variant="ghost" onClick={(e) => (e.stopPropagation(), setConfirm(i))}>
								Borrar del todo
							</Button>
						</div>
					))}
				</div>
			</ViewBody>
			<Confirm
				open={confirm !== null}
				onOpenChange={(o) => !o && setConfirm(null)}
				title={confirm === 'empty' ? '¿Vaciar la papelera?' : '¿Borrar para siempre?'}
				description={
					confirm === 'empty'
						? `Se borrarán ${plural(items.length, 'tarea', 'tareas')} con sus subtareas y su bitácora. No se puede deshacer.`
						: 'La tarea, sus subtareas y su bitácora desaparecen. No se puede deshacer.'
				}
				confirm={confirm === 'empty' ? 'Vaciar' : 'Borrar'}
				onConfirm={() => {
					if (confirm === 'empty') a.emptyTrash();
					else if (confirm) {
						a.purge(confirm.id);
						select(null);
					}
				}}
			/>
		</>
	);
}
