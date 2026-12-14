// Festivos y días laborables según dónde está una cuenta: nacionales y regionales (server/holidays-data.json,
// generado con la librería Python `holidays`: ver scripts/gen-holidays.py), locales de todos los municipios de
// España (server/holidays-municipal.json, de festivos.io: ver scripts/gen-local-holidays.py), la tabla revisada a
// mano de las ciudades principales (server/holidays-local.js, que manda sobre la anterior y sabe calcular otros
// años) y los que se añaden o quitan a mano en Ajustes (custom_holidays).
// Funciones puras: el repo les pasa la ubicación y los festivos a mano.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addDays, isWeekend, parseDate } from '../shared/dates.js';
import { LOCAL_CITIES } from './holidays-local.js';

const here = path.dirname(fileURLToPath(import.meta.url));
let DATA = null;
const data = () => (DATA ??= JSON.parse(fs.readFileSync(path.join(here, 'holidays-data.json'), 'utf8')));
let MUNI = null;
const EMPTY_MUNI = { source: null, years: [], municipalities: {}, holidays: {}, pending: {} };
/** Festivos locales de todos los municipios (festivos.io). Si falta el fichero, ninguno. */
const muni = () => {
	if (MUNI) return MUNI;
	try {
		MUNI = JSON.parse(fs.readFileSync(path.join(here, 'holidays-municipal.json'), 'utf8'));
	} catch {
		MUNI = EMPTY_MUNI;
	}
	return MUNI;
};

const fold = (s) =>
	String(s ?? '')
		.normalize('NFD')
		.replace(/\p{Diacritic}/gu, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, ' ')
		.trim();

const COUNTRY_NAMES = new Intl.DisplayNames(['es'], { type: 'region' });
export const countryLabel = (cc) => {
	try {
		return COUNTRY_NAMES.of(cc) ?? cc;
	} catch {
		return cc;
	}
};

const pad = (n) => String(n).padStart(2, '0');

/** Domingo de Pascua (algoritmo anónimo gregoriano) → 'YYYY-MM-DD'. */
export function easter(year) {
	const a = year % 19;
	const b = Math.floor(year / 100);
	const c = year % 100;
	const d = Math.floor(b / 4);
	const e = b % 4;
	const f = Math.floor((b + 8) / 25);
	const g = Math.floor((b - f + 1) / 3);
	const h = (19 * a + b - d - g + 15) % 30;
	const i = Math.floor(c / 4);
	const k = c % 4;
	const l = (32 + 2 * e + 2 * i - h - k) % 7;
	const m = Math.floor((a + 11 * h + 22 * l) / 451);
	const month = Math.floor((h + l - 7 * m + 114) / 31);
	const day = ((h + l - 7 * m + 114) % 31) + 1;
	return `${year}-${pad(month)}-${pad(day)}`;
}

/** Nacionales de España para los años que no trae el JSON: los fijos y el Viernes Santo. */
function spainFallback(year) {
	const fixed = [
		['01-01', 'Año Nuevo'],
		['01-06', 'Epifanía del Señor'],
		['05-01', 'Fiesta del Trabajo'],
		['08-15', 'Asunción de la Virgen'],
		['10-12', 'Fiesta Nacional de España'],
		['11-01', 'Todos los Santos'],
		['12-06', 'Día de la Constitución Española'],
		['12-08', 'Inmaculada Concepción'],
		['12-25', 'Natividad del Señor'],
	];
	return [...fixed.map(([md, name]) => [`${year}-${md}`, name]), [addDays(easter(year), -2), 'Viernes Santo']];
}

const inData = (year) => year >= data().years[0] && year <= data().years[1];

// ── Ciudades ────────────────────────────────────────────────────────────────

const CITY_INDEX = new Map();
for (const c of LOCAL_CITIES) for (const n of [c.name, ...(c.aliases ?? [])]) CITY_INDEX.set(fold(n), c);

/** La ciudad de la tabla que corresponde a un nombre («donostia», «La Coruña»…), o null. */
export const findCity = (name) => CITY_INDEX.get(fold(name)) ?? null;

// Municipios del INE: «Coruña, A» → «A Coruña»; «Alicante/Alacant» vale por los dos nombres.
const ARTICLE = /^(.*), (el|la|los|las|l'|lo|a|o|as|os|els|les|es|sa|ses|s')$/i;
const pretty = (n) => n.split('/').map((p) => p.trim().replace(ARTICLE, (_, base, art) => (art.endsWith("'") ? `${art}${base}` : `${art} ${base}`)))[0];
function variants(name) {
	const out = new Set();
	for (const part of name.split('/')) {
		const p = part.trim();
		out.add(p);
		const m = ARTICLE.exec(p);
		if (m) out.add(m[2].endsWith("'") ? `${m[2]}${m[1]}` : `${m[2]} ${m[1]}`).add(m[1]);
	}
	return [...out];
}

let MUNI_INDEX = null;
/** nombre plegado → [ine…]. También «Nombre (Provincia)», para distinguir los que se repiten. */
function muniIndex() {
	if (MUNI_INDEX) return MUNI_INDEX;
	MUNI_INDEX = new Map();
	const add = (k, ine) => {
		const list = MUNI_INDEX.get(k) ?? [];
		if (!list.includes(ine)) list.push(ine);
		MUNI_INDEX.set(k, list);
	};
	for (const [ine, [name, , province]] of Object.entries(muni().municipalities)) {
		for (const v of variants(name)) {
			add(fold(v), ine);
			add(fold(`${v} (${province})`), ine);
		}
	}
	return MUNI_INDEX;
}

/** El municipio de España (código INE) de un nombre, o null si no está o hay varios con ese nombre en la región. */
export function findMunicipality(name, region = null) {
	let list = muniIndex().get(fold(name)) ?? [];
	if (region && list.length > 1) list = list.filter((ine) => muni().municipalities[ine][1] === region);
	if (region && list.length === 1 && muni().municipalities[list[0]][1] !== region) return null;
	return list.length === 1 ? list[0] : null;
}

function ruleDate(kind, when, year) {
	if (kind === 'easter') return addDays(easter(year), when);
	if (kind === 'calc') return when(year, easter(year));
	const d = `${year}-${when}`;
	return kind === 'monday' && parseDate(d).getDay() === 0 ? addDays(d, 1) : d;
}

function cityDays(city, year) {
	if (city.years?.[year]) return city.years[year];
	return city.rules.map(([kind, when, name]) => [ruleDate(kind, when, year), name]);
}

// ── Ubicación ───────────────────────────────────────────────────────────────

/**
 * Normaliza una ubicación: { country, region, city }. Si la ciudad está en la tabla y no se dice la región (o el
 * país), se toman de ella. Sin país, España.
 */
export function normalizeLocation(loc) {
	const city = String(loc?.city ?? '').trim() || null;
	const known = city ? findCity(city) : null;
	let country = String(loc?.country ?? '').trim().toUpperCase() || (known ? known.country : 'ES');
	let region = String(loc?.region ?? '').trim() || null;
	if (known && known.country === country && !region) region = known.region;
	if (!known && city && country === 'ES' && !region) {
		const ine = findMunicipality(city);
		if (ine) region = muni().municipalities[ine][1];
	}
	return { country, region, city };
}

export function regionName(country, region) {
	return data().countries[country]?.regions?.[region]?.name ?? region;
}

/** «Madrid · Comunidad de Madrid · España». */
export function locationLabel(loc) {
	const l = normalizeLocation(loc);
	return [l.city, l.region && regionName(l.country, l.region), countryLabel(l.country)].filter(Boolean).join(' · ');
}

/**
 * Países con datos, sus regiones y las ciudades con festivos locales (para los selectores). En España, todos los
 * municipios; los que comparten nombre salen como «Nombre (Provincia)».
 */
export function places() {
	const out = {};
	for (const [cc, c] of Object.entries(data().countries)) {
		out[cc] = {
			name: countryLabel(cc),
			regions: Object.entries(c.regions)
				.map(([code, r]) => ({ code, name: r.name }))
				.sort((a, b) => a.name.localeCompare(b.name, 'es')),
			cities: LOCAL_CITIES.filter((x) => x.country === cc).map((x) => ({ name: x.name, region: x.region })),
		};
	}
	if (out.ES) {
		const seen = new Set(out.ES.cities.map((c) => fold(c.name)));
		const all = Object.values(muni().municipalities).map(([name, region, province]) => ({ name: pretty(name), region, province }));
		const count = new Map();
		for (const m of all) count.set(fold(m.name), (count.get(fold(m.name)) ?? 0) + 1);
		for (const m of all) {
			if (seen.has(fold(m.name))) continue;
			out.ES.cities.push({ name: count.get(fold(m.name)) > 1 ? `${m.name} (${m.province})` : m.name, region: m.region });
		}
		out.ES.cities.sort((a, b) => a.name.localeCompare(b.name, 'es'));
	}
	const m = muni();
	return {
		years: data().years,
		countries: out,
		local: { source: m.source, years: m.years, municipalities: Object.keys(m.municipalities).length, pending: m.pending },
	};
}

export const isValidRegion = (country, region) => !!data().countries[country]?.regions?.[region];

// ── Festivos ────────────────────────────────────────────────────────────────

// Festivos que cada país llama a su manera («Natividad del Señor», «Dia de Natal», «Navidad»…), sobre el nombre
// plegado: el mismo día, se juntan en uno con el nombre de aquí.
const COMMON_HOLIDAYS = [
	['Navidad', /\b(navidad|natal|natividad|christmas)\b/],
	['Año Nuevo', /\b(ano nuevo|ano novo|new year s day|confraternizacao universal)\b/],
	['Día del Trabajo', /\b(trabajo|trabajador|trabajadores|trabalho|trabalhador|labou?r day)\b/],
	['Inmaculada Concepción', /\b(inmaculada|imaculada|immaculate)\b/],
	['Todos los Santos', /\b(todos los santos|todos os santos|all saints)\b/],
	['Viernes Santo', /\b(viernes santo|sexta feira santa|paixao de cristo|good friday)\b/],
	['Jueves Santo', /\b(jueves santo|maundy thursday)\b/],
	['Epifanía del Señor', /\b(epifania|reyes magos|dia de reyes|epiphany)\b/],
	['Asunción de la Virgen', /\b(asuncion de la virgen|assuncao de nossa senhora|assumption)\b/],
];

/** El nombre común de un festivo que cada país llama distinto (p. ej. «Dia de Natal» → «Navidad»), o null. */
export function commonHolidayName(name) {
	const f = fold(name);
	return COMMON_HOLIDAYS.find(([, re]) => re.test(f))?.[0] ?? null;
}

/**
 * Festivos de un año en una ubicación: [{ date, name, scope, place }] con scope 'national' | 'regional' | 'local'.
 * `custom`: los de Ajustes ({ city, date, name, yearly, cancel }); con cancel, ese día deja de ser festivo en esa ciudad.
 */
export function holidaysOfYear(loc, year, custom = []) {
	const l = normalizeLocation(loc);
	const c = data().countries[l.country];
	const out = [];
	const country = countryLabel(l.country);
	if (c && inData(year)) {
		const r = l.region ? c.regions[l.region] : null;
		const drop = new Set(r?.drop ?? []);
		for (const [date, name] of c.national) if (date.startsWith(`${year}-`) && !drop.has(date)) out.push({ date, name, scope: 'national', place: country });
		for (const [date, name] of r?.add ?? []) if (date.startsWith(`${year}-`)) out.push({ date, name, scope: 'regional', place: r.name });
	} else if (l.country === 'ES') {
		for (const [date, name] of spainFallback(year)) out.push({ date, name, scope: 'national', place: country });
	}
	const cityKey = l.city ? fold(l.city) : null;
	if (cityKey) {
		const known = CITY_INDEX.get(cityKey);
		const ine = l.country === 'ES' ? findMunicipality(l.city, l.region) : null;
		const place = known?.name ?? (ine ? pretty(muni().municipalities[ine][0]) : l.city);
		const mine = custom.filter((h) => fold(h.city) === cityKey);
		const at = (h) => (h.yearly ? `${year}-${h.date.slice(5)}` : h.date);
		// Los de la tabla, menos los que se han quitado a mano; luego, los añadidos a mano.
		const cancelled = new Set(mine.filter((h) => h.cancel).map(at));
		// Orden: la tabla revisada para ese año; si no, lo publicado para el municipio; si no, las reglas de la tabla.
		const fromMuni = ine ? muni().holidays[year]?.[ine] : null;
		const local =
			known && known.country === l.country && known.years?.[year]
				? known.years[year]
				: fromMuni
					? fromMuni.map(([md, name]) => [`${year}-${md}`, name])
					: known && known.country === l.country
						? cityDays(known, year)
						: [];
		for (const [date, name] of local) if (!cancelled.has(date)) out.push({ date, name, scope: 'local', place });
		for (const h of mine) if (!h.cancel && at(h).startsWith(`${year}-`)) out.push({ date: at(h), name: h.name, scope: 'local', place, custom: true });
	}
	const seen = new Set();
	return out
		.filter((h) => {
			const k = `${h.date}|${fold(h.name)}`;
			if (seen.has(k)) return false;
			seen.add(k);
			return true;
		})
		.sort((a, b) => a.date.localeCompare(b.date));
}


const cache = new Map();

/**
 * Calendario de una ubicación: isOff(día) (fin de semana o festivo) y holidaysBetween(a, b), los festivos de a a b
 * (ambos incluidos). Se guarda en caché por ubicación y festivos a mano.
 */
export function calendarFor(loc, custom = []) {
	const l = normalizeLocation(loc);
	const key = `${l.country}|${l.region ?? ''}|${fold(l.city)}|${JSON.stringify(custom)}`;
	if (cache.has(key)) return cache.get(key);
	const years = new Map();
	const yearOf = (y) => {
		if (!years.has(y)) years.set(y, holidaysOfYear(l, y, custom));
		return years.get(y);
	};
	const dates = (y) => new Set(yearOf(y).map((h) => h.date));
	const dateSets = new Map();
	const isHoliday = (d) => {
		const y = Number(d.slice(0, 4));
		if (!dateSets.has(y)) dateSets.set(y, dates(y));
		return dateSets.get(y).has(d);
	};
	const cal = {
		location: l,
		isHoliday,
		isOff: (d) => isWeekend(d) || isHoliday(d),
		holidaysBetween(a, b) {
			const out = [];
			for (let y = Number(a.slice(0, 4)); y <= Number(b.slice(0, 4)); y++) out.push(...yearOf(y).filter((h) => h.date >= a && h.date <= b));
			return out;
		},
	};
	if (cache.size > 500) cache.clear();
	cache.set(key, cal);
	return cal;
}

/** Valida y limpia la lista de festivos a mano de Ajustes. */
export function cleanCustomHolidays(list) {
	if (!Array.isArray(list)) throw new Error('Formato de festivos no válido');
	return list.slice(0, 500).map((h) => {
		const city = String(h?.city ?? '').trim();
		const date = String(h?.date ?? '').trim();
		const name = String(h?.name ?? '').trim();
		if (!city) throw new Error('Falta la ciudad del festivo');
		if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parseDate(date).getTime())) throw new Error('Fecha de festivo no válida');
		if (!h?.cancel && !name) throw new Error('Falta el nombre del festivo');
		return { city: city.slice(0, 80), date, name: name.slice(0, 120), yearly: !!h?.yearly, cancel: !!h?.cancel };
	});
}
