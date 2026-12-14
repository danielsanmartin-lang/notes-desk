// Ajustes → Festivos: dónde estás tú, de dónde salen y los locales que se añaden (o se quitan) a mano. Se guardan al
// momento.

import { MapPin, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { formatDay } from '../../shared/dates.js';
import { useAccounts, useActions, useHolidayPlaces, useToday } from '../api/hooks';
import type { AccountLocation, CustomHoliday } from '../api/types';
import { cx } from '../lib/format';
import { LocationFields, type LocationDraft, toLocation } from './AccountLocation';
import { Chip } from './bits';
import { DatePicker } from './DatePicker';
import { Button, IconButton, inputClass } from './ui';

const draftOf = (l: AccountLocation | null): LocationDraft => ({ country: l?.country ?? null, region: l?.region ?? '', city: l?.city ?? '' });

/** Tu ubicación: tus festivos tampoco cuentan como días sin movimiento, los follow-ups los saltan y no hay resumen. */
export function MyLocationSettings({ value }: { value: AccountLocation | null }) {
	const a = useActions();
	const [draft, setDraft] = useState<LocationDraft>(() => draftOf(value));
	const [saving, setSaving] = useState(false);
	const loc = toLocation(draft);
	const dirty = JSON.stringify(loc) !== JSON.stringify(value ? { country: value.country, region: value.region ?? null, city: value.city ?? null } : null);
	const save = async (next: AccountLocation | null) => {
		setSaving(true);
		try {
			await a.saveSettings({ my_location: next });
			setDraft(draftOf(next));
		} finally {
			setSaving(false);
		}
	};
	return (
		<div className="rounded-xl border border-line p-3">
			<div className="flex items-center gap-1.5 text-[13px] font-medium">
				<MapPin className="size-3.5 text-fg-3" />
				Dónde estás tú
			</div>
			<p className="mt-0.5 mb-2.5 text-[11.5px] text-fg-3">
				Tus festivos tampoco cuentan como días sin movimiento, los follow-ups los saltan y esos días no te llega el resumen.
				{!value && ' Ahora no hay ninguno puesto: solo cuentan los fines de semana.'}
			</p>
			<div className="max-w-sm">
				<LocationFields value={draft} onChange={setDraft} onEnter={() => loc && dirty && save(loc)} listId="zd-my-cities" />
			</div>
			<div className="mt-3 flex gap-2">
				<Button variant="primary" size="sm" disabled={!loc || !dirty || saving} onClick={() => loc && save(loc)}>
					Guardar
				</Button>
				{value && (
					<Button variant="ghost" size="sm" disabled={saving} onClick={() => save(null)}>
						Quitar
					</Button>
				)}
			</div>
		</div>
	);
}

export function HolidaySettings({ value }: { value: CustomHoliday[] }) {
	const a = useActions();
	const today = useToday();
	const { data: places } = useHolidayPlaces();
	const { data: accounts = [] } = useAccounts();
	const [city, setCity] = useState('');
	const [date, setDate] = useState<string | null>(null);
	const [name, setName] = useState('');
	const [yearly, setYearly] = useState(false);
	const [cancel, setCancel] = useState(false);

	const builtIn = places?.countries.ES?.cities.map((c) => c.name) ?? [];
	const local = places?.local;
	const regionName = (code: string) => places?.countries.ES?.regions.find((r) => r.code === code)?.name ?? code;
	const pendingText = Object.entries(local?.pending ?? {})
		.filter(([, list]) => list.length)
		.map(([year, list]) => `En ${year} aún no se han publicado los locales de ${new Intl.ListFormat('es', { type: 'conjunction' }).format(list.map(regionName))}.`)
		.join(' ');
	const suggestions = [...new Set([...accounts.map((x) => x.city).filter((c): c is string => !!c), ...builtIn])].sort((x, y) => x.localeCompare(y, 'es'));
	const valid = !!city.trim() && !!date && (cancel || !!name.trim());

	const save = (list: CustomHoliday[]) => a.saveSettings({ custom_holidays: list });
	const add = async () => {
		if (!valid) return;
		await save([...value, { city: city.trim(), date: date!, name: name.trim(), yearly, cancel }]);
		setDate(null);
		setName('');
		setYearly(false);
		setCancel(false);
	};
	const sorted = [...value].sort((x, y) => x.city.localeCompare(y.city, 'es') || x.date.localeCompare(y.date));

	return (
		<div className="space-y-3 text-[13px]">
			<p className="text-[12px] text-fg-2">
				Los nacionales y regionales salen solos{places ? ` (${places.years[0]}–${places.years[1]})` : ''} para España, Portugal, Andorra y LATAM, según la ubicación de cada cuenta.
				{local?.municipalities
					? ` De serie también van los locales de los ${local.municipalities.toLocaleString('es-ES')} municipios de España (${local.years.join(' y ')}), según los boletines oficiales.`
					: ` De serie también van los locales de ${builtIn.length} ciudades de España.`}{' '}
				Aquí añades los que falten o corriges los de serie.
			</p>
			{pendingText && <p className="text-[11.5px] text-fg-3">{pendingText}</p>}
			{local?.source && <p className="text-[10.5px] text-fg-3">Festivos locales: {local.source}.</p>}
			{sorted.length > 0 && (
				<div className="divide-y divide-line rounded-xl border border-line">
					{sorted.map((h) => (
						<div key={`${h.city}-${h.date}-${h.name}-${h.cancel}`} className="flex items-center gap-2 px-3 py-1.5 text-[12.5px]">
							<span className="w-28 shrink-0 truncate font-medium">{h.city}</span>
							<span className="w-24 shrink-0 text-fg-2">{h.yearly ? formatDay(h.date, today).replace(/^\S+ /, '') : formatDay(h.date, today)}</span>
							<span className={cx('min-w-0 flex-1 truncate', h.cancel && 'text-fg-3 line-through')}>{h.name || 'Festivo de serie'}</span>
							{h.yearly && <Chip tone="neutral">Cada año</Chip>}
							{h.cancel && <Chip tone="warn">No es festivo</Chip>}
							<IconButton label="Quitar" onClick={() => save(value.filter((x) => x !== h))}>
								<X className="size-3.5" />
							</IconButton>
						</div>
					))}
				</div>
			)}
			<div className="rounded-xl border border-line p-3">
				<div className="grid grid-cols-[1fr_auto] gap-2">
					<input value={city} onChange={(e) => setCity(e.target.value)} list="zd-holiday-settings-cities" placeholder="Ciudad" className={inputClass} />
					<datalist id="zd-holiday-settings-cities">
						{suggestions.map((c) => (
							<option key={c} value={c} />
						))}
					</datalist>
					<DatePicker
						value={date}
						onChange={setDate}
						allowClear={false}
						trigger={
							<button type="button" className={cx('h-8 w-36 rounded-lg bg-hover px-2.5 text-left text-[13px] outline-none focus:ring-2 focus:ring-accent/40', !date && 'text-fg-3')}>
								{date ? formatDay(date, today) : 'Fecha'}
							</button>
						}
					/>
					<input
						value={name}
						onChange={(e) => setName(e.target.value)}
						onKeyDown={(e) => e.key === 'Enter' && add()}
						placeholder={cancel ? 'Nota (opcional)' : 'Nombre del festivo'}
						className={cx(inputClass, 'col-span-2')}
					/>
				</div>
				<div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12.5px]">
					<label className="flex items-center gap-1.5">
						<input type="checkbox" checked={yearly} onChange={(e) => setYearly(e.target.checked)} className="size-3.5 accent-[var(--accent)]" />
						Cada año
					</label>
					<label className="flex items-center gap-1.5" title="Para corregir uno de los que trae la app: ese día no será festivo en esa ciudad">
						<input type="checkbox" checked={cancel} onChange={(e) => setCancel(e.target.checked)} className="size-3.5 accent-[var(--accent)]" />
						Ese día no es festivo
					</label>
					<Button size="sm" variant="primary" icon={<Plus className="size-3.5" />} disabled={!valid} onClick={add} className="ml-auto">
						Añadir
					</Button>
				</div>
			</div>
		</div>
	);
}
