// Historial de versiones: las releases publicadas en GitHub con sus novedades, cuál tienes instalada y, en la
// app de escritorio, el estado del actualizador (buscar, descargar, reiniciar y actualizar).

import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowUpCircle, CheckCircle2, ChevronDown, Download, ExternalLink, History, Loader2, RefreshCw } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { compareVersions } from '../../shared/version.js';
import { api } from '../api/client';
import { useReleases, useSettings } from '../api/hooks';
import type { Release, ReleasesInfo } from '../api/types';
import { Chip, EmptyState } from '../components/bits';
import { Markdown, stripInstallSection } from '../components/Markdown';
import { Button } from '../components/ui';
import { isElectron, openExternal, type UpdateState } from '../lib/bridge';
import { cx } from '../lib/format';
import { useUI } from '../lib/store';
import { checkUpdates, installUpdate, useUpdate } from '../lib/update';
import { useListIds, ViewBody, ViewHeader } from './common';

const longDate = (iso: string | null) =>
	iso ? new Date(iso).toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
const time = (iso?: string) => (iso ? new Date(iso).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }) : '');

function Banner({ tone, icon, children, action }: { tone: 'accent' | 'ok' | 'neutral' | 'danger' | 'warn'; icon: ReactNode; children: ReactNode; action?: ReactNode }) {
	return (
		<div
			className={cx(
				'mb-6 flex items-center gap-3 rounded-2xl border px-4 py-3.5 text-[13px]',
				tone === 'accent' && 'border-accent/30 bg-accent-soft',
				tone === 'ok' && 'border-line bg-raised',
				tone === 'neutral' && 'border-line bg-raised',
				tone === 'warn' && 'border-warn/30 bg-warn-soft',
				tone === 'danger' && 'border-danger/30 bg-danger-soft',
			)}
		>
			<span
				className={cx(
					'flex size-8 shrink-0 items-center justify-center rounded-xl [&>svg]:size-4',
					tone === 'accent' && 'bg-accent text-accent-fg',
					tone === 'ok' && 'bg-ok-soft text-ok',
					tone === 'neutral' && 'bg-hover text-fg-2',
					tone === 'warn' && 'text-warn',
					tone === 'danger' && 'text-danger',
				)}
			>
				{icon}
			</span>
			<div className="min-w-0 flex-1">{children}</div>
			{action}
		</div>
	);
}

function UpdateBanner({ u, autoUpdate }: { u: UpdateState; autoUpdate: boolean }) {
	const go = useUI((s) => s.go);
	switch (u.status) {
		case 'checking':
			return (
				<Banner tone="neutral" icon={<Loader2 className="animate-spin" />}>
					Buscando versiones nuevas…
				</Banner>
			);
		case 'downloading': {
			const pct = Math.round((u.progress ?? 0) * 100);
			return (
				<Banner tone="neutral" icon={<Download />}>
					<div className="font-medium">Descargando Notes Desk {u.version}… {pct}%</div>
					<div className="mt-2 h-1.5 overflow-hidden rounded-full bg-hover">
						<div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${pct}%` }} />
					</div>
				</Banner>
			);
		}
		case 'ready':
			return (
				<Banner
					tone="accent"
					icon={<ArrowUpCircle />}
					action={
						<Button variant="primary" size="md" onClick={installUpdate}>
							Reiniciar y actualizar
						</Button>
					}
				>
					<div className="font-medium">Notes Desk {u.version} está lista para instalar</div>
					<div className="mt-0.5 text-[12px] text-fg-2">
						Se instalará sola la próxima vez que abras la app, o ahora: se cerrará y se volverá a abrir en unos segundos. Tus datos no se tocan.
					</div>
				</Banner>
			);
		case 'installing':
			return (
				<Banner tone="accent" icon={<Loader2 className="animate-spin" />}>
					Instalando Notes Desk {u.version}…
				</Banner>
			);
		case 'available':
			return (
				<Banner
					tone="warn"
					icon={<ArrowUpCircle />}
					action={
						u.release?.url && (
							<Button icon={<ExternalLink className="size-3.5" />} onClick={() => openExternal(u.release!.url!)}>
								Descargar en GitHub
							</Button>
						)
					}
				>
					<div className="font-medium">Hay una versión nueva: {u.version}</div>
					<div className="mt-0.5 text-[12px] text-fg-2">{u.blocker}.</div>
				</Banner>
			);
		case 'error':
			return (
				<Banner tone="danger" icon={<AlertTriangle />} action={<Button onClick={checkUpdates}>Reintentar</Button>}>
					<div className="font-medium">No se pudo actualizar</div>
					<div className="mt-0.5 text-[12px] text-fg-2">{u.error}</div>
				</Banner>
			);
		case 'up-to-date':
			return (
				<Banner tone="ok" icon={<CheckCircle2 />}>
					<div className="font-medium">Tienes la última versión</div>
					<div className="mt-0.5 text-[12px] text-fg-2">Comprobado a las {time(u.checkedAt)}.</div>
				</Banner>
			);
		default:
			return (
				<Banner tone="neutral" icon={<History />}>
					{autoUpdate ? (
						'Al abrir Notes Desk se instala sola la última versión. Con la app abierta, busca cada 6 horas y deja lista la nueva para la próxima vez.'
					) : (
						<>
							La búsqueda automática está desactivada.{' '}
							<button type="button" className="text-accent-text hover:underline" onClick={() => go({ kind: 'settings' })}>
								Cambiarlo en Ajustes
							</button>
						</>
					)}
				</Banner>
			);
	}
}

function ReleaseCard({ r, current, defaultOpen }: { r: Release; current: string | null; defaultOpen: boolean }) {
	const [open, setOpen] = useState(defaultOpen);
	const cmp = current ? compareVersions(r.version, current) : -1;
	const notes = stripInstallSection(r.notes);
	return (
		<section className={cx('mb-3 rounded-2xl border bg-raised shadow-card', cmp === 0 ? 'border-accent/40' : 'border-line')}>
			<button type="button" onClick={() => setOpen(!open)} className="flex w-full items-center gap-2.5 px-5 py-3.5 text-left">
				<span className="font-display text-[14.5px] font-semibold">Notes Desk {r.version}</span>
				{cmp === 0 && <Chip tone="accent">Instalada</Chip>}
				{cmp > 0 && <Chip tone="ok">Nueva</Chip>}
				<span className="ml-auto text-[12px] text-fg-3">{longDate(r.published_at)}</span>
				<ChevronDown className={cx('size-4 text-fg-3 transition-transform', open && 'rotate-180')} />
			</button>
			{open && (
				<div className="border-t border-line px-5 pt-1 pb-4 text-[12.5px] leading-relaxed text-fg-2">
					{notes ? <Markdown source={notes} /> : <p className="my-2 text-fg-3">Sin notas para esta versión.</p>}
					{r.url && (
						<button
							type="button"
							onClick={() => openExternal(r.url!)}
							className="mt-2 inline-flex items-center gap-1 text-[12px] text-fg-3 hover:text-fg-2"
						>
							<ExternalLink className="size-3" /> Ver en GitHub
						</button>
					)}
				</div>
			)}
		</section>
	);
}

export function VersionsView() {
	const { data, isLoading, error, refetch } = useReleases();
	const { data: settings } = useSettings();
	const update = useUpdate();
	const qc = useQueryClient();
	const [refreshing, setRefreshing] = useState(false);
	useListIds([]);

	const current = data?.current ?? update?.current ?? null;
	const refresh = async () => {
		setRefreshing(true);
		try {
			const fresh = api<ReleasesInfo>('/releases?force=1').then((d) => qc.setQueryData(['releases'], d));
			await Promise.allSettled([fresh, isElectron ? checkUpdates() : null]);
		} finally {
			setRefreshing(false);
		}
	};

	return (
		<>
			<ViewHeader
				icon={<History />}
				iconClass="bg-hover text-fg-2"
				title="Historial de versiones"
				subtitle={current ? `Tienes instalada la ${current}. Novedades de cada versión publicada en GitHub.` : 'Novedades de cada versión publicada en GitHub.'}
				right={
					<Button icon={<RefreshCw className={cx('size-3.5', refreshing && 'animate-spin')} />} onClick={refresh} disabled={refreshing}>
						{isElectron ? 'Buscar actualizaciones' : 'Actualizar'}
					</Button>
				}
			/>
			<ViewBody className="max-w-[720px]">
				{update && <UpdateBanner u={update} autoUpdate={settings?.auto_update ?? true} />}
				{isLoading && <div className="py-10 text-center text-[12.5px] text-fg-3">Cargando versiones…</div>}
				{error && !data && (
					<EmptyState icon={<AlertTriangle />} title="No se pudo consultar GitHub">
						{(error as Error).message}
						<div className="mt-3">
							<Button onClick={() => refetch()}>Reintentar</Button>
						</div>
					</EmptyState>
				)}
				{data && !data.releases.length && <EmptyState icon={<History />} title="Todavía no hay versiones publicadas" />}
				{data?.releases.map((r, i) => (
					<ReleaseCard
						key={r.tag}
						r={r}
						current={current}
						defaultOpen={i < 2 || (!!current && compareVersions(r.version, current) >= 0)}
					/>
				))}
			</ViewBody>
		</>
	);
}
