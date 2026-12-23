import { ArrowUpCircle, Plus, Trash2, Bell, BellRing, CalendarHeart, Check, Database, Download, FileJson, FileText, FlaskConical, FolderOpen, History, Keyboard, Link2, Monitor, Moon, Palette, Power, RotateCcw, Save, ScrollText, Send, Settings, Snowflake, Sun } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { toast } from 'sonner';
import { relativeDay } from '../../shared/dates.js';
import { THEMES } from '../../shared/themes.js';
import { apiUrl } from '../api/client';
import { useActions, useBackups, useHubspotStatus, useMeta, useSettings } from '../api/hooks';
import { Chip } from '../components/bits';
import { formatBytes } from '../components/Documents';
import { HolidaySettings, MyLocationSettings } from '../components/HolidaySettings';
import { TaskTemplateEditor } from '../components/TaskTemplateEditor';
import { Button, Confirm, inputClass } from '../components/ui';
import { isElectron, zd } from '../lib/bridge';
import { cx } from '../lib/format';
import { useMode, type Mode } from '../lib/theme';
import { useUI } from '../lib/store';
import type { Appearance, Settings as SettingsData } from '../api/types';
import { useListIds, ViewBody, ViewHeader } from './common';

const SHORTCUTS = [
	{ value: 'Alt+Space', label: '⌥ Espacio' },
	{ value: 'Control+Alt+Space', label: '⌃ ⌥ Espacio' },
	{ value: 'Command+Shift+Space', label: '⌘ ⇧ Espacio' },
	{ value: 'Command+Alt+N', label: '⌘ ⌥ N' },
	{ value: '', label: 'Desactivado' },
];

const HUBSPOT_IDS = [
	{ key: 'hubspot_owner_id', label: 'Tu owner ID', hint: 'Para buscar tus deals al enlazar una PoC.' },
	{ key: 'hubspot_pipeline_id', label: 'Pipeline', hint: 'Opcional: solo los deals de ese pipeline.' },
	{ key: 'hubspot_portal_id', label: 'Portal', hint: 'Para abrir los enlaces; se rellena solo al pegar uno.' },
] as const;
type HubspotIdKey = (typeof HUBSPOT_IDS)[number]['key'];

/** Los IDs de tu cuenta de HubSpot: se guardan solo en la base local, nunca en el código. */
function HubspotIds({ settings, onSave }: { settings: SettingsData; onSave: (v: Partial<SettingsData>) => Promise<unknown> }) {
	const initial = Object.fromEntries(HUBSPOT_IDS.map((f) => [f.key, settings[f.key] ?? ''])) as Record<HubspotIdKey, string>;
	const [draft, setDraft] = useState(initial);
	const [saving, setSaving] = useState(false);
	useEffect(() => setDraft(initial), [settings.hubspot_owner_id, settings.hubspot_pipeline_id, settings.hubspot_portal_id]); // eslint-disable-line react-hooks/exhaustive-deps
	const dirty = HUBSPOT_IDS.some((f) => draft[f.key].trim() !== initial[f.key]);
	return (
		<div className="mt-3 space-y-2">
			{HUBSPOT_IDS.map((f) => (
				<label key={f.key} className="flex items-center gap-3 text-[13px]">
					<span className="w-28 shrink-0 text-fg-2">{f.label}</span>
					<input
						value={draft[f.key]}
						inputMode="numeric"
						placeholder="—"
						onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value.replace(/\D/g, '') })}
						className={cx(inputClass, 'w-40 font-mono')}
					/>
					<span className="text-[11.5px] text-fg-3">{f.hint}</span>
				</label>
			))}
			<div className="flex items-center gap-3 pt-1">
				<Button
					icon={<Save className="size-3.5" />}
					disabled={!dirty || saving}
					onClick={async () => {
						setSaving(true);
						try {
							await onSave(Object.fromEntries(HUBSPOT_IDS.map((f) => [f.key, draft[f.key].trim()])));
							toast.success('IDs de HubSpot guardados');
						} finally {
							setSaving(false);
						}
					}}
				>
					Guardar
				</Button>
				<span className="text-[11.5px] text-fg-3">Se guardan solo en tu base local.</span>
			</div>
		</div>
	);
}

type Stage = { id: string; name: string };

/** Nombres de las etapas de HubSpot a mano (ID → nombre). Mandan sobre los que la app lee de HubSpot. */
function HubspotStages({ value, onSave }: { value: Stage[]; onSave: (v: Stage[]) => Promise<unknown> }) {
	const [rows, setRows] = useState<Stage[]>(value);
	const [saving, setSaving] = useState(false);
	useEffect(() => setRows(value), [JSON.stringify(value)]); // eslint-disable-line react-hooks/exhaustive-deps
	const clean = rows.map((r) => ({ id: r.id.trim(), name: r.name.trim() })).filter((r) => r.id || r.name);
	const dirty = JSON.stringify(clean) !== JSON.stringify(value);
	const set = (i: number, patch: Partial<Stage>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
	return (
		<div className="mt-4 border-t border-line pt-3">
			<div className="text-[13px] font-medium">Etapas</div>
			<p className="mt-0.5 text-[11.5px] text-fg-3">
				El nombre de cada etapa por su ID (en HubSpot: Ajustes → Objetos → Negocios → Pipelines). Las que no pongas se leen de HubSpot si hay token; si no, se ve el ID.
			</p>
			<div className="mt-2 space-y-1.5">
				{rows.map((r, i) => (
					<div key={i} className="flex items-center gap-2">
						<input value={r.id} onChange={(e) => set(i, { id: e.target.value })} placeholder="ID" aria-label="ID de la etapa" className={cx(inputClass, 'w-40 font-mono')} />
						<input value={r.name} onChange={(e) => set(i, { name: e.target.value })} placeholder="Nombre (p. ej. PoC)" aria-label="Nombre de la etapa" className={cx(inputClass, 'w-48')} />
						<button type="button" onClick={() => setRows(rows.filter((_, j) => j !== i))} title="Quitar la etapa" aria-label="Quitar la etapa" className="rounded p-1 text-fg-3 hover:bg-hover hover:text-fg">
							<Trash2 className="size-3.5" />
						</button>
					</div>
				))}
			</div>
			<div className="mt-2 flex items-center gap-2">
				<Button icon={<Plus className="size-3.5" />} onClick={() => setRows([...rows, { id: '', name: '' }])}>
					Añadir etapa
				</Button>
				<Button
					icon={<Save className="size-3.5" />}
					disabled={!dirty || saving}
					onClick={async () => {
						setSaving(true);
						try {
							await onSave(clean);
							toast.success('Etapas guardadas');
						} finally {
							setSaving(false);
						}
					}}
				>
					Guardar etapas
				</Button>
			</div>
		</div>
	);
}

function Card({ icon, title, description, children }: { icon: ReactNode; title: string; description?: string; children: ReactNode }) {
	return (
		<section className="mb-4 rounded-2xl border border-line bg-raised p-5 shadow-card">
			<div className="mb-3 flex items-start gap-3">
				<span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent-text [&>svg]:size-4">{icon}</span>
				<div>
					<h2 className="font-display text-[14.5px] font-semibold">{title}</h2>
					{description && <p className="mt-0.5 text-[12.5px] text-fg-2">{description}</p>}
				</div>
			</div>
			<div className="pl-11">{children}</div>
		</section>
	);
}

const APPEARANCE_OPTIONS: { value: Appearance; label: string; icon: ReactNode }[] = [
	{ value: 'system', label: 'Sistema', icon: <Monitor /> },
	{ value: 'light', label: 'Claro', icon: <Sun /> },
	{ value: 'dark', label: 'Oscuro', icon: <Moon /> },
];

/** Miniatura de un tema en el modo que se ve ahora: barra lateral, una tarea marcada y un botón. */
function ThemePreview({ theme, mode }: { theme: (typeof THEMES)[number]; mode: Mode }) {
	const v = theme[mode] as Record<string, string>;
	return (
		<div className="flex h-[68px] overflow-hidden rounded-lg border" style={{ background: v['--bg'], borderColor: v['--line-strong'] } as CSSProperties}>
			<div className="flex w-[30%] flex-col gap-1.5 p-2" style={{ background: v['--sidebar'] }}>
				<span className="h-1.5 w-4/5 rounded-full" style={{ background: v['--accent-soft'] }} />
				<span className="h-1.5 w-3/5 rounded-full" style={{ background: v['--line-strong'] }} />
				<span className="h-1.5 w-2/3 rounded-full" style={{ background: v['--line-strong'] }} />
			</div>
			<div className="flex flex-1 flex-col gap-2 p-2.5">
				<div className="flex items-center gap-1.5">
					<span className="flex size-2.5 items-center justify-center rounded-full" style={{ background: v['--accent'] }} />
					<span className="h-1.5 flex-1 rounded-full" style={{ background: v['--fg'], opacity: 0.75 }} />
				</div>
				<div className="flex items-center gap-1.5">
					<span className="size-2.5 rounded-full border" style={{ borderColor: v['--fg-3'] }} />
					<span className="h-1.5 w-2/3 rounded-full" style={{ background: v['--fg-3'] }} />
				</div>
				<span className="mt-auto h-3 w-9 self-end rounded-[4px]" style={{ background: v['--accent'] }} />
			</div>
		</div>
	);
}

function AppearanceCard({ appearance, theme, onChange }: { appearance: Appearance; theme: string; onChange: (patch: { appearance?: Appearance; theme?: string }) => void }) {
	const mode = useMode(appearance);
	return (
		<Card icon={<Palette />} title="Apariencia" description="Modo claro u oscuro y el tema de colores de toda la app.">
			<div className="inline-flex rounded-lg bg-hover p-0.5" role="radiogroup" aria-label="Modo">
				{APPEARANCE_OPTIONS.map((o) => (
					<button
						key={o.value}
						type="button"
						role="radio"
						aria-checked={appearance === o.value}
						onClick={() => onChange({ appearance: o.value })}
						className={cx(
							'flex h-7 items-center gap-1.5 rounded-md px-3 text-[12.5px] font-medium transition-colors [&>svg]:size-3.5',
							appearance === o.value ? 'bg-raised text-fg shadow-card' : 'text-fg-2 hover:text-fg',
						)}
					>
						{o.icon}
						{o.label}
					</button>
				))}
			</div>
			{appearance === 'system' && <p className="mt-1.5 text-[11.5px] text-fg-3">Sigue el modo de macOS: ahora, {mode === 'dark' ? 'oscuro' : 'claro'}.</p>}
			<div className="mt-4 grid grid-cols-3 gap-3" role="radiogroup" aria-label="Tema">
				{THEMES.map((t) => {
					const on = t.id === theme;
					return (
						<button
							key={t.id}
							type="button"
							role="radio"
							aria-checked={on}
							onClick={() => onChange({ theme: t.id })}
							className={cx('group rounded-xl p-1.5 text-left transition-colors', on ? 'bg-accent-soft ring-2 ring-accent' : 'hover:bg-hover')}
						>
							<ThemePreview theme={t} mode={mode} />
							<div className="mt-1.5 flex items-center gap-1 px-0.5">
								<span className="text-[12.5px] font-medium">{t.name}</span>
								{on && <Check className="size-3.5 text-accent-text" />}
							</div>
							<div className="px-0.5 text-[11px] text-fg-3">{t.hint}</div>
						</button>
					);
				})}
			</div>
		</Card>
	);
}

/** Ajustes que esperan al botón Guardar. Aspecto y tema se aplican al momento; las tareas tienen su propio Guardar. */
/** «Último resumen: hoy a las 09:00 · 4 cosas», «… no se mandó: sábado»… */
function digestInfoText(info: SettingsData['digest_info'], today: string | undefined) {
	if (!info?.at) return 'Todavía no se ha mandado ningún resumen desde esta versión.';
	const day = relativeDay(info.at.slice(0, 10), today ?? info.at.slice(0, 10)).toLowerCase();
	if (info.skipped) return `Último resumen: ${day} no se mandó (${info.skipped}, no es laborable para ti).`;
	const what = info.count ? `${info.count} ${info.count === 1 ? 'cosa' : 'cosas'}` : 'no había nada que avisar';
	return `Último resumen: ${day} a las ${info.at.slice(11, 16)} · ${what}${info.manual ? ' (prueba)' : ''}`;
}

const DRAFT_KEYS = ['fup_days', 'poc_stale_days', 'rfp_stale_days', 'deal_stale_days', 'digest_time', 'digest_workdays_only', 'shortcut', 'open_at_login', 'auto_update'] as const;
type DraftKey = (typeof DRAFT_KEYS)[number];
type Draft = Partial<Pick<SettingsData, DraftKey>>;

export function SettingsView() {
	const { data: saved } = useSettings();
	const { data: meta } = useMeta();
	const { data: hs } = useHubspotStatus();
	const { data: backups = [] } = useBackups();
	const a = useActions();
	const qc = useQueryClient();
	const go = useUI((st) => st.go);
	const setSettingsDirty = useUI((st) => st.setSettingsDirty);
	const pendingView = useUI((st) => st.pendingView);
	const confirmLeaveSettings = useUI((st) => st.confirmLeaveSettings);
	const cancelLeaveSettings = useUI((st) => st.cancelLeaveSettings);
	const [draft, setDraft] = useState<Draft>({});
	const [saving, setSaving] = useState(false);
	const [justSaved, setJustSaved] = useState(false);
	const [backingUp, setBackingUp] = useState(false);
	const [testing, setTesting] = useState(false);
	const [restoreTarget, setRestoreTarget] = useState<string | null>(null);
	useListIds([]);

	useEffect(() => {
		if (!justSaved) return;
		const t = setTimeout(() => setJustSaved(false), 2500);
		return () => clearTimeout(t);
	}, [justSaved]);

	const dirty = !!saved && DRAFT_KEYS.some((k) => k in draft && draft[k] !== saved[k]);

	useEffect(() => {
		setSettingsDirty(dirty);
		return () => setSettingsDirty(false);
	}, [dirty, setSettingsDirty]);

	useEffect(() => {
		if (!dirty) return;
		const onBeforeUnload = (e: BeforeUnloadEvent) => {
			e.preventDefault();
			e.returnValue = '';
		};
		window.addEventListener('beforeunload', onBeforeUnload);
		return () => window.removeEventListener('beforeunload', onBeforeUnload);
	}, [dirty]);

	if (!saved) return null;
	// Lo que se ve: lo guardado con los cambios pendientes encima.
	const s = { ...saved, ...draft };
	const changes = Object.fromEntries(DRAFT_KEYS.filter((k) => k in draft && draft[k] !== saved[k]).map((k) => [k, draft[k]])) as Draft;

	const downloadExport = async (path: string, filename: string) => {
		try {
			const res = await fetch(apiUrl(path));
			if (!res.ok) throw new Error(`Error ${res.status}`);
			const blob = await res.blob();
			const url = URL.createObjectURL(blob);
			const el = document.createElement('a');
			el.href = url;
			el.download = filename;
			el.click();
			URL.revokeObjectURL(url);
		} catch (e) {
			toast.error((e as Error).message);
		}
	};
	const set = (patch: Draft) => {
		setJustSaved(false);
		setDraft((d) => ({ ...d, ...patch }));
	};
	const save = async () => {
		setSaving(true);
		try {
			await a.saveSettings(changes);
			setDraft({});
			setJustSaved(true);
			toast.success('Ajustes guardados');
		} catch {
			// El error ya sale en un toast; los cambios se quedan pendientes.
		} finally {
			setSaving(false);
		}
	};

	return (
		<>
			<ViewHeader icon={<Settings />} iconClass="bg-hover text-fg-2" title="Ajustes" />
			<ViewBody className="max-w-[680px]">
				<AppearanceCard
					appearance={s.appearance}
					theme={s.theme}
					onChange={(patch) => {
						// Se ve al instante; el servidor lo guarda detrás.
						qc.setQueryData(['settings'], { ...saved, ...patch });
						a.saveSettings(patch);
					}}
				/>

				<Card icon={<Send />} title="Follow-ups" description="Cuando registras un toque, el siguiente follow-up se programa solo (nunca en fin de semana ni en festivo de la cuenta o tuyo).">
					<div className="flex items-center gap-2 text-[13px]">
						Volver a perseguir a los
						<select
							value={s.fup_days}
							onChange={(e) => set({ fup_days: Number(e.target.value) })}
							className={cx(inputClass, 'w-auto')}
						>
							{[1, 2, 3, 4, 5, 7, 10, 14].map((n) => (
								<option key={n} value={n}>
									{n} {n === 1 ? 'día' : 'días'}
								</option>
							))}
						</select>
						sin respuesta
					</div>
				</Card>

				<Card
					icon={<Bell />}
					title="Avisos"
					description="Con Notes Desk abierta (basta con que esté en la barra de menús), cada día a partir de esta hora llega un resumen: lo de hoy, los follow-ups que toca perseguir, entregas de RFP, avisos del plan de las PoCs y lo que lleva días sin movimiento. Si a esa hora la app estaba cerrada, llega al abrirla. También avisa de quién no va a responder porque es festivo donde está (hoy o tu siguiente día laborable). Si no hay nada, no se manda. Aparte, cada tarea con recordatorio avisa a su hora."
				>
					<div className="flex items-center gap-2 text-[13px]">
						<span className="shrink-0">Resumen diario a las</span>
						<input type="time" value={s.digest_time} onChange={(e) => e.target.value && set({ digest_time: e.target.value })} className={cx(inputClass, 'w-28')} />
					</div>
					<label className="mt-2.5 flex items-center gap-2 text-[13px]">
						<input
							type="checkbox"
							checked={s.digest_workdays_only ?? true}
							onChange={(e) => set({ digest_workdays_only: e.target.checked })}
							className="size-4 accent-[var(--accent)]"
						/>
						Solo en días laborables (ni fines de semana ni tus festivos)
					</label>
					<div className="mt-2 text-[12px] text-fg-2">{digestInfoText(saved.digest_info, meta?.today)}</div>
					{isElectron && zd ? (
						<>
							<Button
								className="mt-3"
								icon={<BellRing className="size-3.5" />}
								disabled={testing}
								onClick={async () => {
									setTesting(true);
									try {
										const r = await zd!.testDigest();
										if (!r?.supported) toast.error('macOS no deja que Notes Desk mande avisos');
										else
											toast.success(r.count ? 'Resumen de hoy enviado' : 'Aviso de prueba enviado', {
												description: 'Si no te ha salido, actívalos en Ajustes del Sistema → Notificaciones → Notes Desk.',
											});
									} finally {
										setTesting(false);
									}
								}}
							>
								{testing ? 'Enviando…' : 'Probar aviso'}
							</Button>
							<p className="mt-2 text-[11.5px] text-fg-3">
								Si no ves el aviso: Ajustes del Sistema → Notificaciones → Notes Desk → Permitir notificaciones (y revisa que no tengas un modo Concentración activo).
							</p>
						</>
					) : (
						<p className="mt-2 text-[11.5px] text-fg-3">Los avisos solo salen desde la app de escritorio.</p>
					)}
				</Card>

				<Card icon={<Keyboard />} title="Captura rápida" description="Abre una ventanita para apuntar una tarea desde cualquier app, sin cambiar de ventana.">
					<div className="flex flex-wrap gap-1.5">
						{SHORTCUTS.map((o) => (
							<button
								key={o.value || 'off'}
								type="button"
								onClick={() => set({ shortcut: o.value })}
								className={cx(
									'h-8 rounded-lg px-3 text-[12.5px] font-medium transition-colors',
									s.shortcut === o.value ? 'bg-accent text-accent-fg' : 'bg-hover text-fg-2 hover:text-fg',
								)}
							>
								{o.label}
							</button>
						))}
					</div>
				</Card>

				<Card icon={<Power />} title="Inicio" description="Notes Desk se queda en la barra de menús aunque cierres la ventana.">
					<label className="flex items-center gap-2 text-[13px]">
						<input
							type="checkbox"
							checked={s.open_at_login}
							onChange={(e) => set({ open_at_login: e.target.checked })}
							className="size-4 accent-[var(--accent)]"
						/>
						Abrir Notes Desk al iniciar sesión
					</label>
				</Card>

				<Card icon={<ArrowUpCircle />} title="Actualizaciones" description="Las versiones nuevas se publican en GitHub. Al abrir Notes Desk, si hay una, se instala sola y la app se vuelve a abrir; si sale con la app abierta, se descarga y se instala la próxima vez que la abras.">
					<label className="flex items-center gap-2 text-[13px]">
						<input
							type="checkbox"
							checked={s.auto_update}
							onChange={(e) => set({ auto_update: e.target.checked })}
							className="size-4 accent-[var(--accent)]"
						/>
						Instalar versiones nuevas automáticamente
					</label>
					<Button className="mt-3" icon={<History className="size-3.5" />} onClick={() => go({ kind: 'versions' })}>
						Historial de versiones
					</Button>
				</Card>

				<Card
					icon={<Snowflake />}
					title="PoCs, RFPs y deals sin movimiento"
					description="Inicio y el resumen diario avisan de las PoCs y RFPs en curso, y de las cuentas con deal abierto, que llevan estos días laborables sin nada nuevo (ni tarea, follow-up, toque, respuesta ni nota). No cuentan los fines de semana ni los festivos de donde está cada cuenta (su ubicación, en la ficha de la cuenta) ni los tuyos (Ajustes → Festivos). No avisan si ya tienen una tarea o follow-up pendiente con fecha. Los días de las PoCs valen también para avisar de las finalizadas que siguen sin decisión."
				>
					<div className="space-y-2 text-[13px]">
						{(
							[
								['poc_stale_days', 'PoCs'],
								['rfp_stale_days', 'RFPs'],
								['deal_stale_days', 'Deals'],
							] as const
						).map(([key, label]) => (
							<div key={key} className="flex items-center gap-2">
								<span className="w-12">{label}</span>
								<select value={s[key]} onChange={(e) => set({ [key]: Number(e.target.value) })} className={cx(inputClass, 'w-auto')}>
									{[...new Set([3, 5, 7, 10, 14, 21, 30, s[key]])]
										.filter((n) => n > 0)
										.sort((x, y) => x - y)
										.map((n) => (
											<option key={n} value={n}>
												Avisar tras {n} {n === 1 ? 'día laborable' : 'días laborables'}
											</option>
										))}
									<option value={0}>No avisar</option>
								</select>
							</div>
						))}
					</div>
				</Card>

				<Card
					icon={<CalendarHeart />}
					title="Festivos"
					description="No cuentan como días sin movimiento, los follow-ups los saltan y salen en la columna de Inicio, según la ubicación de cada cuenta y la tuya."
				>
					<div className="space-y-3">
						<MyLocationSettings key={JSON.stringify(saved.my_location)} value={saved.my_location ?? null} />
						<HolidaySettings value={saved.custom_holidays ?? []} />
					</div>
				</Card>

				<Card icon={<FlaskConical />} title="Tareas de PoC" description="Salen como sugerencias en cada PoC: haces clic en una y pasa a ser una tarea de esa PoC.">
					<TaskTemplateEditor value={s.poc_template} onSave={(v) => a.saveSettings({ poc_template: v })} />
				</Card>

				<Card icon={<ScrollText />} title="Tareas de RFP" description="Lo mismo para las RFPs: salen como sugerencias en cada RFP.">
					<TaskTemplateEditor value={s.rfp_template} onSave={(v) => a.saveSettings({ rfp_template: v })} />
				</Card>

				<Card icon={<Link2 />} title="HubSpot" description="Solo lectura: la app nunca escribe en HubSpot.">
					<div className="flex items-center gap-2 text-[13px]">
						{hs?.connected ? <Chip tone="ok">Conectado</Chip> : <Chip tone="neutral">Sin token</Chip>}
						<span className="text-fg-2">
							{hs?.connected
								? 'Las PoCs enlazadas pueden sincronizar etapa, importe y fecha de cierre.'
								: 'Añade HUBSPOT_TOKEN=… a ~/.hermes/.env (el mismo que usa hubspot_fechas.py) y reinicia la app.'}
						</span>
					</div>
					<HubspotIds settings={s} onSave={(v) => a.saveSettings(v)} />
					<HubspotStages value={s.hubspot_stages ?? []} onSave={(v) => a.saveSettings({ hubspot_stages: v })} />
				</Card>

				<Card icon={<Database />} title="Datos" description="Base SQLite local con copia de seguridad diaria de la base y tus documentos. Se guardan las 5 más recientes, contando también las que hagas a mano y las previas a restaurar.">
					<div className="space-y-1.5 text-[12px]">
						<div className="selectable truncate font-mono text-fg-2">{meta?.dbPath}</div>
						{meta?.backupsDir && <div className="selectable truncate font-mono text-fg-3">{meta.backupsDir}</div>}
					</div>
					<div className="mt-3 flex flex-wrap gap-2">
						<Button
							icon={<Save className="size-3.5" />}
							disabled={backingUp}
							onClick={async () => {
								setBackingUp(true);
								try {
									const b = await a.createBackup();
									toast.success('Copia de seguridad creada', { description: b.name });
								} finally {
									setBackingUp(false);
								}
							}}
						>
							{backingUp ? 'Copiando…' : 'Hacer copia ahora'}
						</Button>
						<Button
							icon={<FileJson className="size-3.5" />}
							onClick={() => downloadExport('/export/json', `notes-desk-${meta?.today ?? 'export'}.json`)}
						>
							Exportar JSON
						</Button>
						<Button
							icon={<FileText className="size-3.5" />}
							onClick={() => downloadExport('/export/markdown', `notes-desk-${meta?.today ?? 'export'}.md`)}
						>
							Exportar Markdown
						</Button>
						{zd && meta?.dbPath && (
							<Button icon={<FolderOpen className="size-3.5" />} onClick={() => zd!.showInFolder(meta.dbPath!)}>
								Mostrar en Finder
							</Button>
						)}
					</div>
					{backups.length > 0 && (
						<div className="mt-4 divide-y divide-line rounded-xl border border-line">
							{backups.slice(0, 8).map((b) => (
								<div key={b.name} className="flex items-center gap-2 px-3 py-2 text-[12px]">
									<Download className="size-3.5 shrink-0 text-fg-3" />
									<span className="min-w-0 flex-1 truncate font-mono">{b.name}</span>
									{b.kind === 'pre-restore' && <Chip tone="warn">Pre-restauración</Chip>}
									{b.has_docs && <Chip tone="teal">+ docs</Chip>}
									<span className="shrink-0 text-fg-3 tabular-nums">{formatBytes(b.size)}</span>
									<Button size="xs" icon={<RotateCcw className="size-3" />} onClick={() => setRestoreTarget(b.name)}>
										Restaurar
									</Button>
								</div>
							))}
						</div>
					)}
					{meta?.version && <div className="mt-3 text-[11px] text-fg-3">Notes Desk {meta.version}</div>}
				</Card>
			</ViewBody>
			<div className="shrink-0 border-t border-line bg-raised">
				<div className="mx-auto flex max-w-[680px] items-center gap-3 px-8 py-3">
					<span className="text-[12px] text-fg-3">
						{dirty ? (
							<span className="font-medium text-warn">Cambios sin guardar</span>
						) : justSaved ? (
							<span className="inline-flex items-center gap-1 text-accent-text">
								<Check className="size-3.5" /> Guardado
							</span>
						) : (
							'Los cambios se aplican al pulsar Guardar'
						)}
					</span>
					<div className="ml-auto flex gap-2">
						{dirty && (
							<Button variant="ghost" onClick={() => setDraft({})} disabled={saving}>
								Descartar
							</Button>
						)}
						<Button variant="primary" onClick={save} disabled={!dirty || saving}>
							{saving ? 'Guardando…' : 'Guardar'}
						</Button>
					</div>
				</div>
			</div>
			<Confirm
				open={restoreTarget !== null}
				onOpenChange={(o) => !o && setRestoreTarget(null)}
				title="¿Restaurar esta copia de seguridad?"
				description="Antes de restaurar se guardará automáticamente una copia preventiva de tus datos actuales. Se sustituirán la base de datos y los documentos si la copia los incluye."
				confirm="Restaurar"
				onConfirm={async () => {
					if (!restoreTarget) return;
					const res = await a.restoreBackup(restoreTarget);
					toast.success('Copia restaurada', { description: `Copia preventiva: ${res.preventive_backup}` });
				}}
			/>
			<Confirm
				open={pendingView !== null}
				onOpenChange={(o) => !o && cancelLeaveSettings()}
				title="¿Salir sin guardar los ajustes?"
				description="Tienes cambios sin guardar en Ajustes. Si sales ahora, se perderán."
				confirm="Descartar y salir"
				onConfirm={() => {
					setDraft({});
					confirmLeaveSettings();
				}}
			/>
		</>
	);
}
