// Textos de festivos para los avisos de inactividad.

import { formatDay } from '../../shared/dates.js';
import type { SkippedHoliday } from '../api/types';
import { plural } from './format';

const one = (h: SkippedHoliday, today: string) => `${formatDay(h.date, today)} (${h.name}, ${h.mine ? `tu festivo en ${h.place}` : h.place})`;

/** «sin contar el festivo del mar 8 dic (Inmaculada Concepción, España)», o varios. Null si no hay. */
export function skippedHolidaysText(holidays: SkippedHoliday[], today: string) {
	if (!holidays.length) return null;
	if (holidays.length === 1) return `sin contar el festivo del ${one(holidays[0], today)}`;
	const list = holidays.length <= 3 ? holidays.map((h) => one(h, today)).join(', ') : `${holidays.slice(0, 2).map((h) => one(h, today)).join(', ')} y ${holidays.length - 2} más`;
	return `sin contar ${holidays.length} festivos: ${list}`;
}

/** Chip «5 días laborables sin cambios» y su explicación al pasar el ratón. */
export function workdaysChip(row: { days: number; calendar_days: number; location_label: string; my_location_label: string | null }) {
	const mine = row.my_location_label ? ` ni los tuyos (${row.my_location_label})` : '';
	return {
		label: `${plural(row.days, 'día laborable', 'días laborables')} sin cambios`,
		title: `${plural(row.calendar_days, 'día natural', 'días naturales')}. No cuentan los fines de semana ni los festivos de ${row.location_label}${mine}.`,
	};
}
