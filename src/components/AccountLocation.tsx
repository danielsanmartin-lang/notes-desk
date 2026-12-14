// Ubicación de una cuenta (país, región y ciudad). Con ella se saben sus festivos: no cuentan como días sin
// movimiento, los follow-ups los saltan y salen en «Festivos» de Inicio. Los mismos campos sirven para tu ubicación
// (Ajustes → Festivos).

import { MapPin } from 'lucide-react';
import { useState } from 'react';
import { fold } from '../../shared/search.js';
import { useActions, useHolidayPlaces } from '../api/hooks';
import type { AccountSummary } from '../api/types';
import { cx, flagEmoji } from '../lib/format';
import { CountryPicker } from './CountryPicker';
import { Button, inputClass, Popover } from './ui';

const labelClass = 'mb-1 block text-[11.5px] font-medium text-fg-3';

export type LocationDraft = { country: string | null; region: string; city: string };
export const toLocation = (d: LocationDraft) =>
	d.country ? { country: d.country, region: d.region || null, city: d.city.trim() || null } : null;

/** País, región (según el país) y ciudad (con las conocidas como sugerencia; al elegir una, pone su región). */
export function LocationFields({ value, onChange, onEnter, listId }: { value: LocationDraft; onChange: (v: LocationDraft) => void; onEnter?: () => void; listId: string }) {
	const { data: places } = useHolidayPlaces();
	const { country, region, city } = value;
	const info = country ? places?.countries[country] : undefined;
	const cities = (info?.cities ?? []).filter((c) => !region || c.region === region);
	const known = info?.cities.find((c) => fold(c.name) === fold(city.trim()));

	const onCity = (v: string) => {
		const k = info?.cities.find((c) => fold(c.name) === fold(v.trim()));
		onChange({ ...value, city: v, region: k ? k.region : region });
	};

	return (
		<>
			<label className={labelClass}>País</label>
			<CountryPicker value={country} onChange={(c) => onChange({ ...value, country: c, region: '' })} />
			{!!info?.regions.length && (
				<>
					<label className={cx(labelClass, 'mt-2.5')}>Comunidad, estado o provincia</label>
					<select value={region} onChange={(e) => onChange({ ...value, region: e.target.value })} className={inputClass}>
						<option value="">Sin región (solo festivos nacionales)</option>
						{info.regions.map((r) => (
							<option key={r.code} value={r.code}>
								{r.name}
							</option>
						))}
					</select>
				</>
			)}
			<label className={cx(labelClass, 'mt-2.5')}>Ciudad</label>
			<input
				value={city}
				onChange={(e) => onCity(e.target.value)}
				onKeyDown={(e) => e.key === 'Enter' && country && onEnter?.()}
				list={listId}
				placeholder="Madrid, Barcelona…"
				className={inputClass}
			/>
			<datalist id={listId}>
				{cities.map((c) => (
					<option key={c.name} value={c.name} />
				))}
			</datalist>
			{city.trim() && (
				<p className="mt-1 text-[11px] text-fg-3">
					{known ? `${known.name} trae sus festivos locales.` : 'Esta ciudad no trae festivos locales: puedes añadirlos en Ajustes → Festivos.'}
				</p>
			)}
		</>
	);
}

/** Texto corto del botón: la ciudad, si no la región, si no el país. */
function shortLabel(a: AccountSummary) {
	if (a.location_source !== 'account') return null;
	return a.city ?? a.location_label.split(' · ')[0];
}

export function AccountLocationButton({ account }: { account: AccountSummary }) {
	const a = useActions();
	const [open, setOpen] = useState(false);
	const [draft, setDraft] = useState<LocationDraft>({ country: null, region: '', city: '' });
	const [saving, setSaving] = useState(false);

	const reset = () => setDraft({ country: account.country ?? account.location.country, region: account.region ?? '', city: account.city ?? '' });

	const save = async (loc: { country: string | null; region: string | null; city: string | null }) => {
		setSaving(true);
		try {
			await a.setAccountLocation(account.name, loc);
			setOpen(false);
		} finally {
			setSaving(false);
		}
	};
	const saveDraft = () => {
		const loc = toLocation(draft);
		if (loc) save(loc);
	};

	const label = shortLabel(account);
	return (
		<Popover
			open={open}
			onOpenChange={(o) => {
				if (o) reset();
				setOpen(o);
			}}
			align="end"
			trigger={
				<Button
					size="sm"
					icon={account.location_source === 'account' ? <span className="text-[12px] leading-none">{flagEmoji(account.location.country)}</span> : <MapPin className="size-3.5" />}
				>
					<span className={cx(!label && 'text-fg-2')} title={`Festivos de: ${account.location_label}`}>
						{label ?? 'Ubicación'}
					</span>
				</Button>
			}
		>
			<div className="w-80">
				<div className="text-[13px] font-semibold">Ubicación de {account.name}</div>
				<p className="mt-0.5 mb-3 text-[11.5px] text-fg-3">
					Sus festivos (nacionales, de su comunidad y de su ciudad) no cuentan como días sin movimiento, los follow-ups los saltan y salen en Inicio.
					{account.location_source !== 'account' && ` Ahora se usan los de ${account.location_label}${account.location_source === 'poc' ? ' (de su PoC)' : ''}.`}
				</p>
				<LocationFields value={draft} onChange={setDraft} onEnter={saveDraft} listId="zd-holiday-cities" />
				<div className="mt-3 flex justify-between gap-2">
					{account.location_source === 'account' ? (
						<Button variant="ghost" size="sm" disabled={saving} onClick={() => save({ country: null, region: null, city: null })}>
							Quitar ubicación
						</Button>
					) : (
						<span />
					)}
					<Button variant="primary" size="sm" disabled={!draft.country || saving} onClick={saveDraft}>
						Guardar
					</Button>
				</div>
			</div>
		</Popover>
	);
}
