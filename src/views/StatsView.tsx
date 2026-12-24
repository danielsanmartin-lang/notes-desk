import { BarChart3, Download, Table2 } from 'lucide-react';
import { useState } from 'react';
import { formatDayMonth, weekLabel } from '../../shared/dates.js';
import { useStats } from '../api/hooks';
import type { BlockerOwner, Channel, Outcome, PocKind, ReasonStat, RegionKey, Stats } from '../api/types';
import { ChannelIcon, EmptyState } from '../components/bits';
import { ChartCard, HBars, Legend, StackedColumns, StatTile, type StackSeries } from '../components/charts';
import { Button } from '../components/ui';
import { capFirst, CHANNEL_LABEL, cx, flagEmoji, plural } from '../lib/format';
import {
	BLOCKER_OWNER_LABEL,
	countryName,
	EMPTY_FILTERS,
	formatSums,
	reasonLabel as sharedReasonLabel,
	REGION_ICON,
	REGION_LABEL,
	REGIONS,
	usePersistentState,
	type PocFilterState,
} from '../lib/pocs';
import { useUI } from '../lib/store';
import { useListIds, ViewBody, ViewHeader } from './common';

const PERIODS = [
	{ weeks: 4, label: '4 semanas' },
	{ weeks: 12, label: '12 semanas' },
	{ weeks: 26, label: '6 meses' },
	{ weeks: 52, label: '1 año' },
	{ weeks: 104, label: '2 años' },
];

type Measure = 'touches' | 'done' | 'replies';
const SERIES: StackSeries<Measure>[] = [
	{ key: 'touches', label: 'Toques', color: 'var(--series-1)' },
	{ key: 'done', label: 'Completadas', color: 'var(--series-2)' },
	{ key: 'replies', label: 'Respuestas', color: 'var(--series-3)' },
];

const BUCKET_COLOR = {
	ok: 'var(--status-good)',
	warn: 'var(--status-warning)',
	late: 'var(--status-serious)',
	cold: 'var(--status-critical)',
};

const BLOCKER_COLOR: Record<BlockerOwner, string> = {
	client: 'var(--status-warning)',
	engineering: 'var(--status-critical)',
	partner: 'var(--series-1)',
	me: 'var(--fg-3)',
};

const csvCell = (v: unknown) => {
	const s = String(v ?? '');
	return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function exportStatsCsv(s: Stats) {
	const reasonRows = (what: string, outcome: Outcome, list: ReasonStat[]) =>
		list.map((r) => [`Razones de ${what} (nº, principal, importe de la principal)`, reasonLabel(outcome, r.reason), r.n, r.main, formatSums(r.amounts) ?? '', '']);
	const rows: unknown[][] = [
		['Sección', 'Concepto', 'Columna 1', 'Columna 2', 'Columna 3', 'Columna 4'],
		...s.weekly.map((w) => ['Actividad semanal', w.week, w.touches, w.done, w.replies, '']),
		...s.regions.map((r) => ['PoCs por región', REGION_LABEL[r.region], r.active, r.paused, r.won, r.lost]),
		...s.presales.by_owner.map((o) => ['PoCs por owner', o.owner, o.active, o.paused, o.finished, o.total]),
		...s.presales.blockers.by_owner.map((b) => ['Bloqueos', BLOCKER_OWNER_LABEL[b.owner], b.open, b.resolved, b.total, b.avg_days]),
		...reasonRows('PoCs perdidas', 'lost', s.poc_reasons.lost),
		...reasonRows('PoCs ganadas', 'won', s.poc_reasons.won),
		['RFPs', 'Resumen', s.rfps.preparing, s.rfps.submitted, s.rfps.won, s.rfps.lost],
		...reasonRows('RFPs perdidas', 'lost', s.rfps.reasons.lost),
		...reasonRows('RFPs adjudicadas', 'won', s.rfps.reasons.won),
		...reasonRows('RFPs descartadas', 'declined', s.rfps.reasons.declined),
		...s.competitors.map((c) => ['Competencia (perdidas, ganadas, % éxito, importe perdido)', c.name, c.lost, c.won, c.win_rate ?? '', formatSums(c.lost_amounts) ?? '']),
		...s.partners.map((p) => ['Partners (en curso, ganadas, perdidas, % éxito)', p.name, p.open, p.won, p.lost, p.win_rate ?? '']),
	];
	const csv = '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\n');
	const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = `notes-desk-estadisticas-${s.to}.csv`;
	a.click();
	URL.revokeObjectURL(url);
}

const reasonLabel = (outcome: Outcome, key: string) => (key === 'none' ? 'Sin razones' : sharedReasonLabel(outcome, key));

/** Abre las concluidas con estos filtros (el tablero los recuerda igual que si se pusieran a mano). */
function showClosed(kind: PocKind, filters: Partial<PocFilterState>) {
	try {
		localStorage.setItem(`zd.${kind}s.closed.filters`, JSON.stringify({ ...EMPTY_FILTERS, ...filters }));
	} catch {
		// Sin almacenamiento: se abre sin filtrar.
	}
	useUI.getState().go({ kind: kind === 'rfp' ? 'rfps-closed' : 'pocs-closed' });
}

/** Lo que se está mirando en Estadísticas, para que el tablero enseñe las mismas. */
const scopeOf = (s: Stats): Partial<PocFilterState> => ({ from: s.from, region: s.region === 'all' ? '' : s.region });

const OUTCOME_COLOR: Record<Outcome, string> = { won: 'var(--status-good)', lost: 'var(--status-critical)', declined: 'var(--fg-2)' };

/** Por qué se pierden, se ganan o se descartan: en cuántas aparece cada razón. Un clic abre esas PoCs o RFPs. */
function ReasonsCard({ title, kind, outcome, total, words, rows, s }: {
	title: string;
	kind: PocKind;
	outcome: Outcome;
	/** Cuántas hay en el periodo (una puede tener varias razones: las barras suman más). */
	total: number;
	words: [one: string, many: string];
	rows: ReasonStat[];
	s: Stats;
}) {
	const missing = rows.find((r) => r.reason === 'none')?.n ?? 0;
	return (
		<ChartCard
			title={title}
			subtitle={
				total
					? `${plural(total, words[0], words[1])} en el periodo${missing ? ` · ${missing} sin razones apuntadas` : ''} · cada una puede tener varias`
					: `Ninguna ${words[0]} en el periodo`
			}
		>
			{total ? (
				<HBars
					labelWidth={210}
					max={total}
					rows={rows.map((r) => ({
						id: r.reason,
						label: reasonLabel(outcome, r.reason),
						value: r.n,
						valueLabel: `${r.n} de ${total}`,
						color: r.reason === 'none' ? 'var(--fg-3)' : OUTCOME_COLOR[outcome],
						detail: [r.reason !== 'none' && `principal en ${r.main}`, formatSums(r.amounts), r.pocs.map((p) => p.name).join(', ')].filter(Boolean).join(' · '),
						onClick: () => showClosed(kind, { ...scopeOf(s), status: outcome, reason: `${outcome}:${r.reason}` }),
					}))}
				/>
			) : (
				<p className="py-4 text-[12.5px] text-fg-3">Prueba con un periodo más largo.</p>
			)}
		</ChartCard>
	);
}

/** Contra quién se pierde (y se gana), con PoCs y RFPs juntas. */
function CompetitorsCard({ s }: { s: Stats }) {
	const link = 'rounded px-1 text-accent-text hover:underline';
	return (
		<ChartCard title="Contra quién se compite" subtitle="PoCs y RFPs concluidas en el periodo con competidor apuntado. El importe es el de las perdidas">
			{s.competitors.length ? (
				<table className="w-full text-[12.5px]">
					<thead>
						<tr className="text-left text-[11px] text-fg-3">
							<th className="pb-1.5 font-medium">Competidor</th>
							<th className="pb-1.5 text-right font-medium">Perdidas</th>
							<th className="pb-1.5 text-right font-medium">Ganadas</th>
							<th className="pb-1.5 text-right font-medium">Éxito</th>
							<th className="pb-1.5 text-right font-medium">Importe perdido</th>
							<th className="pb-1.5 text-right font-medium">Ver</th>
						</tr>
					</thead>
					<tbody>
						{s.competitors.map((c) => (
							<tr key={c.name} className="border-t border-line tabular-nums">
								<td className="py-1.5 font-medium">{c.name}</td>
								<td className="py-1.5 text-right">{c.lost}</td>
								<td className="py-1.5 text-right">{c.won}</td>
								<td className="py-1.5 text-right">{c.win_rate == null ? '—' : `${c.win_rate}%`}</td>
								<td className="py-1.5 text-right">{formatSums(c.lost_amounts) ?? '—'}</td>
								<td className="py-1.5 text-right">
									{c.pocs > 0 && (
										<button type="button" className={link} onClick={() => showClosed('poc', { ...scopeOf(s), competitor: c.name })}>
											{plural(c.pocs, 'PoC', 'PoCs')}
										</button>
									)}
									{c.rfps > 0 && (
										<button type="button" className={link} onClick={() => showClosed('rfp', { ...scopeOf(s), competitor: c.name })}>
											{plural(c.rfps, 'RFP', 'RFPs')}
										</button>
									)}
								</td>
							</tr>
						))}
					</tbody>
				</table>
			) : (
				<p className="py-4 text-[12.5px] text-fg-3">Apunta el competidor en la ficha o al cerrar una PoC o RFP, y aquí verás contra quién ganas y pierdes.</p>
			)}
		</ChartCard>
	);
}

/** Título de sección con lo que abarca: lo que está en curso es de hoy; lo concluido, del periodo. */
const SectionHeading = ({ children }: { children: string }) => (
	<h2 className="flex items-baseline gap-2.5 pt-4 font-display text-[16px] font-semibold">
		{children}
		<span className="font-sans text-[12px] font-normal text-fg-3">En curso, a día de hoy · lo concluido, en el periodo</span>
	</h2>
);

const days = (n: number | null) => (n == null ? '—' : `${n.toLocaleString('es-ES')} ${n === 1 ? 'día' : 'días'}`);

const REGION_FILTERS = [
	{ value: 'all', label: 'Todas' },
	{ value: 'iberia', label: 'Iberia' },
	{ value: 'latam', label: 'LATAM' },
	{ value: 'dach', label: 'DACH' },
] as const;

const REGION_COLOR: Record<RegionKey, string> = {
	iberia: 'var(--region-iberia)',
	latam: 'var(--region-latam)',
	dach: 'var(--region-dach)',
	none: 'var(--region-none)',
};
const MONTH = new Intl.DateTimeFormat('es-ES', { month: 'short' });
const MONTH_YEAR = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric' });
const monthDate = (m: string) => new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 1);

function Segmented<T extends string>({ value, options, onChange }: { value: T; options: readonly { value: T; label: string }[]; onChange: (v: T) => void }) {
	return (
		<div className="flex gap-0.5 rounded-lg bg-hover p-0.5">
			{options.map((o) => (
				<button
					key={o.value}
					type="button"
					onClick={() => onChange(o.value)}
					className={cx(
						'h-6.5 rounded-md px-2.5 text-[12px] font-medium transition-colors',
						value === o.value ? 'bg-raised text-fg shadow-sm' : 'text-fg-3 hover:text-fg-2',
					)}
				>
					{o.label}
				</button>
			))}
		</div>
	);
}

function RegionCard({ r }: { r: Stats['regions'][number] }) {
	return (
		<div className="rounded-2xl border border-line bg-raised p-4 shadow-card">
			<div className="flex items-center gap-2">
				<span className="size-2.5 rounded-[3px]" style={{ background: REGION_COLOR[r.region] }} />
				<span className="text-[13.5px] font-semibold">
					{REGION_ICON[r.region]} {REGION_LABEL[r.region]}
				</span>
			</div>
			<div className="mt-3 text-[11.5px] text-fg-3">En curso</div>
			<div className="text-[22px] leading-7 font-semibold">{formatSums(r.amounts) ?? '—'}</div>
			<div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-[12px]">
				<div>
					<div className="text-fg-3">Activas</div>
					<div className="text-[15px] font-semibold">{r.active}</div>
				</div>
				<div>
					<div className="text-fg-3">En pausa</div>
					<div className="text-[15px] font-semibold">{r.paused}</div>
				</div>
				<div title="La prueba terminó y falta la decisión del cliente">
					<div className="text-fg-3">Finalizadas</div>
					<div className="text-[15px] font-semibold">{r.finished}</div>
				</div>
				<div>
					<div className="text-fg-3">Éxito</div>
					<div className="text-[15px] font-semibold">{r.win_rate == null ? '—' : `${r.win_rate}%`}</div>
				</div>
			</div>
			<div className="mt-3 border-t border-line pt-2.5" title="Desde la fecha de inicio hasta que se finalizó la prueba (o se ganó o perdió)">
				<div className="text-[11.5px] text-fg-3">Duración media</div>
				<div className="text-[18px] leading-6 font-semibold">{days(r.avg_days)}</div>
				<div className="text-[11.5px] text-fg-3">
					{r.ended ? `De ${plural(r.ended, 'PoC terminada', 'PoCs terminadas')}` : 'Ninguna PoC terminada en el periodo'}
				</div>
			</div>
			<div className="mt-2 text-[11.5px] text-fg-3">
				{plural(r.won, 'ganada', 'ganadas')} · {plural(r.lost, 'perdida', 'perdidas')}
				{r.won_amounts.length > 0 && ` · ganado ${formatSums(r.won_amounts)}`}
			</div>
		</div>
	);
}

export function StatsView() {
	const [weeks, setWeeks] = useState(12);
	const [asTable, setAsTable] = useState(false);
	const [regionPref, setRegionPref] = usePersistentState<{ region: Stats['region'] }>('zd.stats.region', { region: 'all' });
	const regionFilter = regionPref.region;
	const { data: s } = useStats(weeks, regionFilter);
	const go = useUI((st) => st.go);
	useListIds([]);

	const hasPocs = !!s && s.pocs.active + s.pocs.paused + s.pocs.finished + s.pocs.won + s.pocs.lost > 0;
	const hasRfps = !!s && s.rfps.preparing + s.rfps.submitted + s.rfps.won + s.rfps.lost + s.rfps.declined > 0;
	const empty = s && !s.totals.done && !s.totals.touches && !s.totals.replies && !s.now.waiting && !s.now.mine && !hasPocs && !hasRfps;

	return (
		<>
			<ViewHeader
				icon={<BarChart3 />}
				iconClass="bg-teal-soft text-teal"
				title="Estadísticas"
				subtitle={
					s
						? `${regionFilter === 'all' ? 'Todas las regiones' : REGION_LABEL[regionFilter]} · ${weekLabel(s.weekly[0].week).split(' · ')[0]} – ${weekLabel(s.weekly.at(-1)!.week).split(' · ')[0]} · desde el ${formatDayMonth(s.from)}`
						: ' '
				}
				right={
					<div className="flex items-center gap-2">
						<Segmented value={regionFilter} options={REGION_FILTERS} onChange={(region) => setRegionPref({ region })} />
						<Segmented
							value={String(weeks)}
							options={PERIODS.map((p) => ({ value: String(p.weeks), label: p.label }))}
							onChange={(v) => setWeeks(Number(v))}
						/>
						{s && !empty && (
							<Button size="xs" icon={<Download className="size-3.5" />} onClick={() => exportStatsCsv(s)} title="Exportar estadísticas a CSV">
								CSV
							</Button>
						)}
					</div>
				}
			/>
			<ViewBody className="max-w-[980px]">
				{!s ? null : empty ? (
					<EmptyState icon={<BarChart3 />} title="Todavía no hay datos">
						En cuanto registres toques, completes tareas o te respondan, aquí verás cómo va tu semana.
					</EmptyState>
				) : (
					<div className="space-y-4">
						<div className="grid grid-cols-5 gap-2.5">
							<StatTile label="Completadas" value={s.totals.done} delta={{ now: s.totals.done, prev: s.previous.done }} />
							<StatTile label="Toques" value={s.totals.touches} delta={{ now: s.totals.touches, prev: s.previous.touches }} />
							<StatTile label="Respuestas" value={s.totals.replies} delta={{ now: s.totals.replies, prev: s.previous.replies }} />
							<StatTile
								label="Tasa de respuesta"
								value={s.response.rate == null ? '—' : `${s.response.rate}%`}
								hint={s.response.touched ? `${s.response.answered} de ${plural(s.response.touched, 'follow-up', 'follow-ups')}` : 'sin toques en el periodo'}
							/>
							<StatTile label="Tardan en responder" value={days(s.response.avg_days)} hint="de media, desde el primer toque" />
						</div>

						<div className="flex items-center gap-4 rounded-xl border border-line px-4 py-2.5 text-[12.5px]">
							<span className="font-medium text-fg-2">Ahora mismo</span>
							<span>
								<b className="font-semibold">{s.now.mine}</b> <span className="text-fg-2">te tocan</span>
							</span>
							<span>
								<b className="font-semibold">{s.now.waiting}</b> <span className="text-fg-2">esperando respuesta</span>
							</span>
							<span className={s.now.overdue ? 'text-danger' : ''}>
								<b className="font-semibold">{s.now.overdue}</b> <span className={s.now.overdue ? '' : 'text-fg-2'}>atrasadas</span>
							</span>
						</div>

						<ChartCard
							title="Actividad por semana"
							subtitle="Toques enviados, tareas completadas y respuestas recibidas"
							right={
								<div className="flex items-center gap-3">
									<Legend items={SERIES.map((x) => ({ label: x.label, color: x.color }))} />
									<Button
										size="xs"
										variant="ghost"
										icon={asTable ? <BarChart3 className="size-3" /> : <Table2 className="size-3" />}
										onClick={() => setAsTable(!asTable)}
									>
										{asTable ? 'Ver gráfica' : 'Ver tabla'}
									</Button>
								</div>
							}
						>
							{asTable ? (
								<div className="scroll max-h-64">
									<table className="w-full text-[12px]">
										<thead className="text-left text-fg-3">
											<tr>
												<th className="py-1 font-medium">Semana</th>
												{SERIES.map((x) => (
													<th key={x.key} className="py-1 text-right font-medium">
														{x.label}
													</th>
												))}
											</tr>
										</thead>
										<tbody className="tabular-nums">
											{[...s.weekly].reverse().map((w) => (
												<tr key={w.week} className="border-t border-line">
													<td className="py-1">{weekLabel(w.week)}</td>
													<td className="py-1 text-right">{w.touches}</td>
													<td className="py-1 text-right">{w.done}</td>
													<td className="py-1 text-right">{w.replies}</td>
												</tr>
											))}
										</tbody>
									</table>
								</div>
							) : (
								<StackedColumns
									data={s.weekly.map((w) => ({ ...w, id: w.week }))}
									series={SERIES}
									labelOf={(d) => `W${d.id.split('-W')[1]}`}
									tooltipTitle={(d) => weekLabel(d.id)}
								/>
							)}
						</ChartCard>

						<div className="grid grid-cols-2 gap-4">
							<ChartCard title="Esperando respuesta" subtitle="Follow-ups abiertos según cuánto llevan sin respuesta">
								{s.now.waiting ? (
									<HBars
										max={Math.max(...s.waiting_buckets.map((b) => b.n))}
										rows={s.waiting_buckets.map((b) => ({ id: b.label, label: b.label, value: b.n, color: BUCKET_COLOR[b.level] }))}
									/>
								) : (
									<p className="py-4 text-[12.5px] text-fg-3">Nadie te debe una respuesta ahora mismo.</p>
								)}
							</ChartCard>
							<ChartCard title="Toques por canal" subtitle="En el periodo">
								{s.channels.length ? (
									<HBars
										rows={s.channels.map((c) => ({
											id: c.channel,
											label: c.channel === 'none' ? 'Sin canal' : CHANNEL_LABEL[c.channel as Channel],
											icon: c.channel === 'none' ? undefined : <ChannelIcon channel={c.channel as Channel} className="size-3.5" />,
											value: c.n,
											color: 'var(--series-1)',
										}))}
									/>
								) : (
									<p className="py-4 text-[12.5px] text-fg-3">Sin toques en el periodo.</p>
								)}
							</ChartCard>
						</div>

						<div className="grid grid-cols-2 gap-4">
							<ChartCard title="Cuentas con más actividad" subtitle="Toques, tareas completadas y respuestas en el periodo">
								{s.accounts.length ? (
									<HBars
										rows={s.accounts.map((a) => ({
											id: a.name,
											label: a.name,
											value: a.total,
											color: 'var(--series-1)',
											detail: [plural(a.touches, 'toque', 'toques'), plural(a.done, 'hecha', 'hechas'), plural(a.replies, 'respuesta', 'respuestas')].join(' · '),
											onClick: () => go({ kind: 'account', name: a.name }),
										}))}
									/>
								) : (
									<p className="py-4 text-[12.5px] text-fg-3">Pon la empresa en tus tareas para ver aquí las cuentas que más mueves.</p>
								)}
							</ChartCard>
							<ChartCard title="Actividad por región" subtitle={regionFilter === 'all' ? 'Toques, completadas y respuestas en el periodo' : 'Cambia a «Todas» para comparar regiones'}>
								{regionFilter === 'all' ? (
									<StackedColumns
										height={170}
										label="Actividad por región"
										data={s.activity_by_region.filter((r) => r.region === 'iberia' || r.region === 'latam' || r.touches + r.done + r.replies > 0).map((r) => ({ ...r, id: r.region }))}
										series={SERIES}
										labelOf={(d) => (d.id === 'none' ? 'Sin región' : REGION_LABEL[d.id as RegionKey])}
										tooltipTitle={(d) => (d.id === 'none' ? 'Sin región' : REGION_LABEL[d.id as RegionKey])}
									/>
								) : (
									<p className="py-4 text-[12.5px] text-fg-3">Estás viendo solo {REGION_LABEL[regionFilter]}.</p>
								)}
							</ChartCard>
						</div>

						<SectionHeading>PoCs</SectionHeading>
						{(() => {
							const cards = s.regions.filter((r) => regionFilter === 'all' || r.region === regionFilter);
							return (
								<div className={cx('grid gap-4', cards.length >= 4 ? 'grid-cols-4' : cards.length === 3 ? 'grid-cols-3' : cards.length === 2 ? 'grid-cols-2' : 'grid-cols-1')}>
									{cards.map((r) => (
										<RegionCard key={r.region} r={r} />
									))}
								</div>
							);
						})()}
						<div className="grid grid-cols-2 gap-4">
							<ChartCard title="PoCs por país" subtitle="En curso (activas, en pausa y finalizadas)">
								{s.countries.length ? (
									<HBars
										rows={s.countries.map((c) => ({
											id: c.country,
											label: c.country === 'none' ? 'Sin país' : `${flagEmoji(c.country)} ${countryName(c.country)}`,
											value: c.n,
											color: REGION_COLOR[c.region],
											detail: formatSums(c.amounts) ?? undefined,
										}))}
									/>
								) : (
									<p className="py-4 text-[12.5px] text-fg-3">Sin PoCs en curso.</p>
								)}
							</ChartCard>
							<ChartCard
								title="Días en PoC"
								subtitle="PoCs activas, desde su fecha de inicio"
								right={regionFilter === 'all' ? <Legend items={REGIONS.filter((r) => r === 'iberia' || r === 'latam' || s.poc_days.some((p) => p.region === r)).map((r) => ({ label: REGION_LABEL[r], color: REGION_COLOR[r] }))} /> : undefined}
							>
								{s.poc_days.length ? (
									<HBars
										rows={s.poc_days.map((p) => ({
											id: String(p.id),
											label: p.name,
											value: p.days,
											color: REGION_COLOR[p.region],
											detail: p.country ? countryName(p.country) : undefined,
											onClick: () => go({ kind: 'poc', id: p.id }),
										}))}
									/>
								) : (
									<p className="py-4 text-[12.5px] text-fg-3">Ninguna PoC activa con fecha de inicio.</p>
								)}
							</ChartCard>
						</div>
						<ChartCard
							title="Cierres previstos por mes"
							subtitle={`Cierre previsto de las PoCs en curso, de su ficha${s.closes_earlier ? ` · ${plural(s.closes_earlier, 'tiene', 'tienen')} la fecha de cierre ya pasada` : ''}`}
							right={
								<Legend
									items={REGIONS
										.filter((r) => (regionFilter === 'all' || r === regionFilter) && (r === 'iberia' || r === 'latam' || r === regionFilter || s.closes.some((c) => c[r])))
										.map((r) => ({ label: REGION_LABEL[r], color: REGION_COLOR[r] }))}
								/>
							}
						>
							<StackedColumns
								height={180}
								label="Cierres previstos por mes"
								data={s.closes.map((c) => ({ id: c.month, iberia: c.iberia, latam: c.latam, dach: c.dach, none: c.none }))}
								series={REGIONS.map((r) => ({ key: r, label: REGION_LABEL[r], color: REGION_COLOR[r] }))}
								labelOf={(d) => MONTH.format(monthDate(d.id)).replace('.', '')}
								tooltipTitle={(d) => capFirst(MONTH_YEAR.format(monthDate(d.id)))}
								tooltipExtra={(d) => formatSums(s.closes.find((c) => c.month === d.id)?.amounts ?? [])}
							/>
						</ChartCard>

						<ReasonsCard title="Por qué se pierden las PoCs" kind="poc" outcome="lost" total={s.pocs.lost} words={['perdida', 'perdidas']} rows={s.poc_reasons.lost} s={s} />
						{s.pocs.won > 0 && (
							<ReasonsCard title="Por qué se ganan las PoCs" kind="poc" outcome="won" total={s.pocs.won} words={['ganada', 'ganadas']} rows={s.poc_reasons.won} s={s} />
						)}

						<SectionHeading>Preventa</SectionHeading>
						<div className="grid grid-cols-2 gap-4">
							<ChartCard title="Carga de PoCs por owner" subtitle="PoCs en curso (activas, en pausa y finalizadas)">
								{s.presales.by_owner.length ? (
									<HBars
										rows={s.presales.by_owner.map((o) => ({
											id: o.owner,
											label: o.owner,
											value: o.total,
											color: 'var(--series-1)',
											detail: [`${o.active} activas`, o.paused && `${o.paused} en pausa`, o.finished && `${o.finished} finalizadas`, formatSums(o.amounts)]
												.filter(Boolean)
												.join(' · '),
										}))}
									/>
								) : (
									<p className="py-4 text-[12.5px] text-fg-3">Sin PoCs en curso.</p>
								)}
							</ChartCard>
							<ChartCard
								title="Bloqueos por responsable"
								subtitle={
									s.presales.blockers.open + s.presales.blockers.resolved > 0
										? `${s.presales.blockers.open} activos · ${s.presales.blockers.resolved} resueltos · ${days(s.presales.blockers.avg_days)} de media`
										: 'Sin bloqueos registrados en PoCs'
								}
							>
								{s.presales.blockers.by_owner.length ? (
									<HBars
										rows={s.presales.blockers.by_owner.map((b) => ({
											id: b.owner,
											label: BLOCKER_OWNER_LABEL[b.owner],
											value: b.total,
											color: BLOCKER_COLOR[b.owner],
											detail: [`${b.open} abiertos`, `${b.resolved} resueltos`, `${b.avg_days} d media`].join(' · '),
										}))}
									/>
								) : (
									<p className="py-4 text-[12.5px] text-fg-3">Todavía no hay bloqueos registrados.</p>
								)}
							</ChartCard>
						</div>
						<ChartCard
							title="Cumplimiento de fecha fin prevista"
							subtitle="Desviación de las PoCs terminadas respecto a su fin previsto"
						>
							<div className="grid grid-cols-4 gap-2.5">
								<StatTile label="En plazo" value={s.presales.schedule.on_time} hint={`de ${plural(s.presales.schedule.measured, 'medida', 'medidas')}`} />
								<StatTile label="Con retraso" value={s.presales.schedule.late} />
								<StatTile
									label="Desviación media"
									value={s.presales.schedule.avg_deviation_days == null ? '—' : `${s.presales.schedule.avg_deviation_days > 0 ? '+' : ''}${s.presales.schedule.avg_deviation_days} d`}
									hint="negativo = antes de plazo"
								/>
								<StatTile label="Activas pasadas de fin" value={s.presales.schedule.overdue_active} />
							</div>
						</ChartCard>

						<SectionHeading>RFPs</SectionHeading>
						<div className="grid grid-cols-5 gap-2.5">
							<StatTile label="En preparación" value={s.rfps.preparing} />
							<StatTile label="Presentadas" value={s.rfps.submitted} />
							<StatTile label="Adjudicadas" value={s.rfps.won} />
							<StatTile
								label="Éxito RFPs"
								value={s.rfps.win_rate == null ? '—' : `${s.rfps.win_rate}%`}
								hint={s.rfps.won + s.rfps.lost > 0 ? `${s.rfps.won} de ${s.rfps.won + s.rfps.lost} resueltas` : 'sin resolver todavía'}
							/>
							<StatTile label="Prep. media" value={days(s.rfps.avg_prep_days)} hint="creación → presentación" />
						</div>
						<div className="flex flex-wrap items-center gap-4 rounded-xl border border-line px-4 py-2.5 text-[12.5px]">
							<span>
								<b className="font-semibold">{s.rfps.lost}</b> <span className="text-fg-2">perdidas</span>
							</span>
							<span>
								<b className="font-semibold">{s.rfps.declined}</b> <span className="text-fg-2">descartadas</span>
							</span>
							{s.rfps.active_amounts.length > 0 && (
								<span>
									<span className="text-fg-2">En curso: </span>
									<b className="font-semibold">{formatSums(s.rfps.active_amounts)}</b>
								</span>
							)}
							{s.rfps.won_amounts.length > 0 && (
								<span>
									<span className="text-fg-2">Adjudicado: </span>
									<b className="font-semibold">{formatSums(s.rfps.won_amounts)}</b>
								</span>
							)}
						</div>

						<ReasonsCard title="Por qué se pierden las RFPs" kind="rfp" outcome="lost" total={s.rfps.lost} words={['perdida', 'perdidas']} rows={s.rfps.reasons.lost} s={s} />
						{s.rfps.won > 0 && (
							<ReasonsCard title="Por qué se adjudican las RFPs" kind="rfp" outcome="won" total={s.rfps.won} words={['adjudicada', 'adjudicadas']} rows={s.rfps.reasons.won} s={s} />
						)}
						{s.rfps.declined > 0 && (
							<ReasonsCard title="Por qué se descartan RFPs" kind="rfp" outcome="declined" total={s.rfps.declined} words={['descartada', 'descartadas']} rows={s.rfps.reasons.declined} s={s} />
						)}

						<h2 className="pt-4 font-display text-[16px] font-semibold">Competencia</h2>
						<CompetitorsCard s={s} />

						<SectionHeading>Partners</SectionHeading>
						<ChartCard
							title="Resultados por partner"
							subtitle="PoCs y RFPs con partner. Éxito = ganadas sobre resueltas; las RFPs descartadas no cuentan"
						>
							{s.partners.length ? (
								<table className="w-full text-[12.5px]">
									<thead>
										<tr className="text-left text-[11px] text-fg-3">
											<th className="pb-1.5 font-medium">Partner</th>
											<th className="pb-1.5 text-right font-medium">En curso</th>
											<th className="pb-1.5 text-right font-medium">Ganadas</th>
											<th className="pb-1.5 text-right font-medium">Perdidas</th>
											<th className="pb-1.5 text-right font-medium">Éxito</th>
											<th className="pb-1.5 text-right font-medium">Ganado</th>
											<th className="pb-1.5 text-right font-medium">Importe en curso</th>
										</tr>
									</thead>
									<tbody>
										{s.partners.map((p) => (
											<tr
												key={p.key}
												onClick={() => go({ kind: 'partner', name: p.name })}
												className="cursor-pointer border-t border-line tabular-nums hover:bg-hover"
											>
												<td className="py-1.5 font-medium">{p.name}</td>
												<td className="py-1.5 text-right">{p.open}</td>
												<td className="py-1.5 text-right">{p.won}</td>
												<td className="py-1.5 text-right">{p.lost}</td>
												<td className="py-1.5 text-right">{p.win_rate == null ? '—' : `${p.win_rate}%`}</td>
												<td className="py-1.5 text-right">{formatSums(p.won_amounts) ?? '—'}</td>
												<td className="py-1.5 text-right text-fg-2">{formatSums(p.open_amounts) ?? '—'}</td>
											</tr>
										))}
									</tbody>
								</table>
							) : (
								<p className="py-4 text-[12.5px] text-fg-3">Pon el partner en tus PoCs y RFPs para ver aquí cómo va con cada uno.</p>
							)}
						</ChartCard>
					</div>
				)}
			</ViewBody>
		</>
	);
}
