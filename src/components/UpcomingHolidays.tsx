// Inicio, columna izquierda: festivos de los próximos 7 días donde están tus cuentas vivas (deal abierto, PoC o RFP
// en curso, o tareas abiertas) y donde estás tú. Cada festivo dice qué día es y dónde; si coincide en varios sitios,
// salen todos.

import { CalendarHeart, MapPin } from 'lucide-react';
import { daysBetween, formatDay, isWeekend, parseDate } from '../../shared/dates.js';
import { useUpcomingHolidays } from '../api/hooks';
import type { UpcomingHoliday } from '../api/types';
import { cx, plural } from '../lib/format';

const WEEKDAY = new Intl.DateTimeFormat('es-ES', { weekday: 'short' });
const MONTH = new Intl.DateTimeFormat('es-ES', { month: 'short' });
const clean = (s: string) => s.replace(/\./g, '');

function whenLabel(date: string, today: string) {
	const d = daysBetween(today, date);
	if (d === 0) return 'Hoy';
	if (d === 1) return 'Mañana';
	return `En ${d} días`;
}

function accountsText(accounts: string[], mine: boolean) {
	const list = accounts.length > 3 ? `${accounts.slice(0, 3).join(', ')} y ${accounts.length - 3} más` : accounts.join(', ');
	return [mine && 'Tú', list].filter(Boolean).join(' · ');
}

function HolidayRow({ h, today }: { h: UpcomingHoliday; today: string }) {
	const d = parseDate(h.date);
	const weekend = isWeekend(h.date);
	const near = daysBetween(today, h.date) <= 1;
	return (
		<li className="flex gap-2.5 py-2">
			<div
				className={cx(
					'flex w-10 shrink-0 flex-col items-center rounded-lg py-1 leading-none',
					near ? 'bg-warn-soft text-warn' : 'bg-hover text-fg-2',
				)}
				title={whenLabel(h.date, today)}
			>
				<span className="text-[10px] font-medium uppercase">{clean(WEEKDAY.format(d))}</span>
				<span className="mt-0.5 text-[16px] font-semibold text-fg">{d.getDate()}</span>
				<span className="mt-0.5 text-[10px]">{clean(MONTH.format(d))}</span>
			</div>
			<div className="min-w-0 flex-1">
				<div className="text-[12.5px] leading-[17px] font-medium">{h.name}</div>
				<div className="mt-0.5 flex items-start gap-1 text-[11.5px] leading-4 text-fg-2">
					<MapPin className="mt-px size-3 shrink-0 text-fg-3" />
					<span>{h.places.map((p) => p.label).join(', ')}</span>
				</div>
				{(h.accounts.length > 0 || h.mine) && (
					<div className="mt-0.5 truncate text-[11px] text-fg-3" title={[h.mine && 'También es festivo para ti', h.accounts.join(', ')].filter(Boolean).join(' · ')}>
						{accountsText(h.accounts, h.mine)}
					</div>
				)}
				{(weekend || near) && (
					<div className={cx('mt-0.5 text-[10.5px]', near ? 'font-medium text-warn' : 'text-fg-3')}>
						{[near && whenLabel(h.date, today), weekend && 'cae en fin de semana'].filter(Boolean).join(' · ')}
					</div>
				)}
			</div>
		</li>
	);
}

export function UpcomingHolidays({ today }: { today: string }) {
	const { data } = useUpcomingHolidays(7);
	if (!data) return null;
	return (
		<section className="rounded-2xl border border-line bg-raised p-3.5 shadow-card">
			<div className="mb-1 flex items-center gap-2">
				<span className="flex size-6 items-center justify-center rounded-lg bg-accent-soft text-accent-text">
					<CalendarHeart className="size-3.5" />
				</span>
				<div className="min-w-0">
					<h2 className="text-[13px] leading-4 font-semibold">Festivos</h2>
					<div className="text-[11px] text-fg-3">Próximos 7 días</div>
				</div>
				{data.items.length > 0 && <span className="ml-auto text-[11.5px] text-fg-3">{data.items.length}</span>}
			</div>
			{data.items.length > 0 ? (
				<ul className="divide-y divide-line">
					{data.items.map((h) => (
						<HolidayRow key={`${h.date}-${h.name}`} h={h} today={today} />
					))}
				</ul>
			) : (
				<div className="py-2 text-[12px] text-fg-2">
					{data.my_location_label ? 'Ninguno donde están tus cuentas ni donde estás tú.' : 'Ninguno donde están tus cuentas.'}
					{data.next.length > 0 && (
						<div className="mt-1.5 text-[11.5px] text-fg-3">
							El siguiente: <span className="text-fg-2">{formatDay(data.next[0].date, today)}</span>,{' '}
							{data.next.map((h) => `${h.name} (${h.places.map((p) => p.label).join(', ')})`).join('; ')}
						</div>
					)}
				</div>
			)}
			{(data.unlocated > 0 || !data.my_location_label) && (
				<div className="mt-2 space-y-1 border-t border-line pt-2 text-[10.5px] leading-[14px] text-fg-3">
					{data.unlocated > 0 && (
						<p>{plural(data.unlocated, 'cuenta no tiene', 'cuentas no tienen')} ubicación: se usan los festivos de su país. Ponla en la ficha de la cuenta.</p>
					)}
					{!data.my_location_label && <p>Pon dónde estás tú en Ajustes → Festivos para que también cuenten los tuyos.</p>}
				</div>
			)}
		</section>
	);
}
