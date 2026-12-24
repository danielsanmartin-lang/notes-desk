// Barra de filtros de las PoCs: buscador, estado, región, país, owner, orden y vista (panel o lista).

import { ArrowDownWideNarrow, ArrowUpNarrowWide, Check, LayoutGrid, List, X } from 'lucide-react';
import { formatDayMonth } from '../../shared/dates.js';
import type { Outcome, Poc, PocKind } from '../api/types';
import { cx, flagEmoji } from '../lib/format';
import {
	countryName,
	DEFAULT_DIR,
	EMPTY_FILTERS,
	hasFilters,
	OUTCOME_REASONS,
	outcomeOf,
	region,
	REGION_ICON,
	REGION_LABEL,
	REGIONS,
	SORT_LABEL,
	SORTS,
	type PocFilterState,
	type PocSort,
	type SortKey,
	type StatusFilter,
} from '../lib/pocs';
import type { ReactNode } from 'react';
import { Button, Menu, MenuItem } from './ui';
import { SearchField } from './SearchField';

export type PocViewMode = 'cards' | 'list';

const selectClass = 'h-8 max-w-44 rounded-lg bg-hover px-2 text-[12.5px] text-fg outline-none focus:ring-2 focus:ring-accent/40';

const OUTCOME_GROUP: Record<Outcome, (kind: PocKind) => string> = {
	lost: () => 'Perdidas',
	won: () => 'Ganadas',
	declined: () => 'Descartadas',
};

/** Las razones que tiene alguna de las concluidas (y la elegida), agrupadas por desenlace. */
function reasonOptions(pocs: Poc[], f: PocFilterState, kind: PocKind) {
	return (['lost', 'won', 'declined'] as const)
		.filter((o) => f.status === 'all' || f.status === o)
		.map((outcome) => {
			const list = pocs.filter((p) => outcomeOf(p) === outcome);
			const used = new Set(list.flatMap((p) => (p.outcome_reasons.length ? p.outcome_reasons : ['none'])));
			const reasons = [...OUTCOME_REASONS[outcome], { key: 'none', label: 'Sin razones' }].filter((x) => used.has(x.key) || f.reason === `${outcome}:${x.key}`);
			return { outcome, label: OUTCOME_GROUP[outcome](kind), reasons };
		})
		.filter((o) => o.reasons.length);
}

/** Filtro que viene de Estadísticas: se ve y se quita, pero no se elige aquí. */
const FilterChip = ({ onClear, children }: { onClear: () => void; children: ReactNode }) => (
	<button type="button" onClick={onClear} title="Quitar este filtro" className="flex h-8 items-center gap-1.5 rounded-lg bg-accent-soft px-2.5 text-[12px] font-medium text-accent-text">
		{children}
		<X className="size-3" />
	</button>
);

export function PocFilters({
	pocs,
	filters,
	onFilters,
	sort,
	onSort,
	mode,
	onMode,
	statuses,
	kind = 'poc',
	closed = false,
}: {
	/** Tablero de concluidas: se puede filtrar además por la razón. */
	closed?: boolean;
	kind?: PocKind;
	pocs: Poc[];
	filters: PocFilterState;
	onFilters: (f: PocFilterState) => void;
	sort: PocSort;
	onSort: (s: PocSort) => void;
	mode: PocViewMode;
	onMode: (m: PocViewMode) => void;
	statuses: { value: StatusFilter; label: string }[];
}) {
	const regions = REGIONS.filter((r) => r !== 'none' || filters.region === 'none' || pocs.some((p) => !p.country));
	const countries = [...new Set(pocs.filter((p) => !filters.region || region(p.country) === filters.region).map((p) => p.country).filter(Boolean) as string[])].sort((a, b) =>
		countryName(a).localeCompare(countryName(b)),
	);
	const owners = [...new Set(pocs.map((p) => p.owner).filter(Boolean) as string[])].sort();
	const partners = [...new Set(pocs.map((p) => p.partner).filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b));
	const set = (patch: Partial<PocFilterState>) => onFilters({ ...filters, ...patch });
	const outcomes = closed ? reasonOptions(pocs, filters, kind) : [];
	const period = filters.from;

	return (
		<div className="no-drag mb-5 flex flex-wrap items-center gap-2">
			<SearchField
				value={filters.q}
				onChange={(q) => set({ q })}
				placeholder={kind === 'rfp' ? 'Buscar RFP…' : 'Buscar PoC…'}
				className="w-44! focus-within:w-44!"
			/>
			{statuses.length > 1 && (
				<div className="flex gap-0.5 rounded-lg bg-hover p-0.5">
					{statuses.map((s) => (
						<button
							key={s.value}
							type="button"
							onClick={() =>
								// Una razón de perdidas no pinta nada mirando las ganadas.
								set({ status: s.value, ...(filters.reason && s.value !== 'all' && !filters.reason.startsWith(`${s.value}:`) ? { reason: '' } : {}) })
							}
							className={cx(
								'h-7 rounded-md px-2.5 text-[12px] font-medium transition-colors',
								filters.status === s.value ? 'bg-raised text-fg shadow-sm' : 'text-fg-3 hover:text-fg-2',
							)}
						>
							{s.label}
						</button>
					))}
				</div>
			)}
			<select
				value={filters.region}
				onChange={(e) => {
					const r = e.target.value as PocFilterState['region'];
					// Un país de otra región dejaría el tablero vacío.
					set({ region: r, ...(r && filters.country && region(filters.country) !== r ? { country: '' } : {}) });
				}}
				className={selectClass}
				aria-label="Región"
			>
				<option value="">Todas las regiones</option>
				{regions.map((r) => (
					<option key={r} value={r}>
						{REGION_ICON[r]} {REGION_LABEL[r]}
					</option>
				))}
			</select>
			<select value={filters.country} onChange={(e) => set({ country: e.target.value })} className={selectClass} aria-label="País">
				<option value="">Todos los países</option>
				{countries.map((c) => (
					<option key={c} value={c}>
						{flagEmoji(c)} {countryName(c)}
					</option>
				))}
			</select>
			{owners.length > 0 && (
				<select value={filters.owner} onChange={(e) => set({ owner: e.target.value })} className={selectClass} aria-label="Owner">
					<option value="">Todos los owners</option>
					{owners.map((o) => (
						<option key={o} value={o}>
							{o}
						</option>
					))}
				</select>
			)}
			{partners.length > 0 && (
				<select value={filters.partner} onChange={(e) => set({ partner: e.target.value })} className={selectClass} aria-label="Partner">
					<option value="">Todos los partners</option>
					{partners.map((x) => (
						<option key={x} value={x}>
							{x}
						</option>
					))}
				</select>
			)}
			{outcomes.length > 0 && (
				<select value={filters.reason} onChange={(e) => set({ reason: e.target.value })} className={selectClass} aria-label="Razón">
					<option value="">Todas las razones</option>
					{outcomes.map((o) => (
						<optgroup key={o.outcome} label={o.label}>
							{o.reasons.map((x) => (
								<option key={x.key} value={`${o.outcome}:${x.key}`}>
									{x.label}
								</option>
							))}
						</optgroup>
					))}
				</select>
			)}
			{filters.competitor && <FilterChip onClear={() => set({ competitor: '' })}>Frente a {filters.competitor}</FilterChip>}
			{period && (
				<FilterChip onClear={() => set({ from: '' })}>
					Cerradas desde el {formatDayMonth(filters.from)}
				</FilterChip>
			)}
			{hasFilters(filters) && (
				<Button size="sm" variant="ghost" icon={<X className="size-3.5" />} onClick={() => onFilters(EMPTY_FILTERS)}>
					Limpiar
				</Button>
			)}

			<div className="ml-auto flex items-center gap-1.5">
				<Menu
					trigger={
						<Button size="sm" icon={sort.dir === 'desc' ? <ArrowDownWideNarrow className="size-3.5" /> : <ArrowUpNarrowWide className="size-3.5" />}>
							{SORT_LABEL[sort.key]}
						</Button>
					}
				>
					{SORTS[kind].map((k: SortKey) => (
						<MenuItem key={k} icon={sort.key === k ? <Check /> : null} onSelect={() => onSort({ key: k, dir: sort.key === k ? sort.dir : DEFAULT_DIR[k] })}>
							{SORT_LABEL[k]}
						</MenuItem>
					))}
				</Menu>
				<button
					type="button"
					onClick={() => onSort({ ...sort, dir: sort.dir === 'asc' ? 'desc' : 'asc' })}
					className="flex h-7 items-center rounded-lg px-2 text-[12px] text-fg-2 hover:bg-hover"
					title="Cambiar el sentido del orden"
				>
					{sort.dir === 'asc' ? 'Ascendente' : 'Descendente'}
				</button>
				<div className="flex gap-0.5 rounded-lg bg-hover p-0.5">
					{(
						[
							{ value: 'cards', label: 'Panel', icon: <LayoutGrid className="size-3.5" /> },
							{ value: 'list', label: 'Lista', icon: <List className="size-3.5" /> },
						] as const
					).map((m) => (
						<button
							key={m.value}
							type="button"
							onClick={() => onMode(m.value)}
							aria-pressed={mode === m.value}
							title={`Ver en ${m.label.toLowerCase()}`}
							className={cx(
								'flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium transition-colors',
								mode === m.value ? 'bg-raised text-fg shadow-sm' : 'text-fg-3 hover:text-fg-2',
							)}
						>
							{m.icon}
							{m.label}
						</button>
					))}
				</div>
			</div>
		</div>
	);
}
