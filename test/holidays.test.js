import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calendarFor, cleanCustomHolidays, commonHolidayName, easter, findCity, findMunicipality, holidaysOfYear, locationLabel, normalizeLocation, places } from '../server/holidays.js';

const dates = (list) => list.map((h) => h.date);

test('nacionales de España del resto de 2026 y de 2027', () => {
	const es = holidaysOfYear({ country: 'ES' }, 2026);
	assert.ok(dates(es).includes('2026-12-08'));
	assert.ok(dates(es).includes('2026-12-25'));
	const y27 = dates(holidaysOfYear({ country: 'ES' }, 2027));
	for (const d of ['2027-01-01', '2027-01-06', '2027-03-26', '2027-05-01', '2027-10-12', '2027-11-01', '2027-12-06', '2027-12-08', '2027-12-25']) {
		assert.ok(y27.includes(d), `falta ${d}`);
	}
	assert.equal(easter(2027), '2027-03-28');
});

test('regionales: Madrid y Cataluña', () => {
	const md = holidaysOfYear({ country: 'ES', region: 'MD' }, 2026);
	assert.deepEqual(
		md.filter((h) => h.scope === 'regional').map((h) => [h.date, h.place]),
		[
			['2026-04-02', 'Comunidad de Madrid'],
			['2026-05-02', 'Comunidad de Madrid'],
			['2026-11-02', 'Comunidad de Madrid'],
			['2026-12-07', 'Comunidad de Madrid'],
		],
	);
	const ct = dates(holidaysOfYear({ country: 'ES', region: 'CT' }, 2027));
	assert.ok(ct.includes('2027-09-11') && ct.includes('2027-03-29') && !ct.includes('2027-03-25'));
});

test('locales de la tabla, con su región deducida de la ciudad y alias', () => {
	assert.deepEqual(normalizeLocation({ city: 'Madrid' }), { country: 'ES', region: 'MD', city: 'Madrid' });
	assert.equal(findCity('donostia')?.name, 'San Sebastián');
	assert.equal(findCity('la coruña')?.name, 'A Coruña');
	assert.equal(locationLabel({ city: 'Bilbao' }), 'Bilbao · País Vasco · España');
	const mad27 = holidaysOfYear({ country: 'ES', city: 'Madrid' }, 2027).filter((h) => h.scope === 'local');
	assert.deepEqual(dates(mad27), ['2027-05-15', '2027-11-09']);
	// Regla «si cae en domingo, al lunes» fuera de los años publicados: la Almudena de 2031 es domingo.
	assert.ok(dates(holidaysOfYear({ country: 'ES', city: 'Madrid' }, 2031)).includes('2031-11-10'));
	// Una ciudad con el mismo nombre en otro país no hereda los locales de España.
	assert.equal(holidaysOfYear({ country: 'VE', city: 'Valencia' }, 2027).filter((h) => h.scope === 'local').length, 0);
});

test('festivos a mano: añadir uno, quitar uno de serie y repetir cada año', () => {
	const custom = cleanCustomHolidays([
		{ city: 'Madrid', date: '2026-12-24', name: 'Nochebuena (convenio)', yearly: true },
		{ city: 'madrid', date: '2027-05-15', cancel: true },
		{ city: 'Torrejón', date: '2027-06-13', name: 'San Antonio' },
	]);
	const mad = holidaysOfYear({ country: 'ES', city: 'Madrid' }, 2027, custom);
	assert.ok(dates(mad).includes('2027-12-24'), 'el de cada año se repite');
	assert.ok(!dates(mad).includes('2027-05-15'), 'el quitado ya no está');
	const tor = holidaysOfYear({ country: 'ES', region: 'MD', city: 'Torrejón' }, 2027, custom);
	assert.deepEqual(tor.filter((h) => h.scope === 'local').map((h) => [h.date, h.place]), [['2027-06-13', 'Torrejón']]);
	assert.throws(() => cleanCustomHolidays([{ city: '', date: '2027-01-01', name: 'x' }]), /ciudad/);
	assert.throws(() => cleanCustomHolidays([{ city: 'Madrid', date: '2027-01-01', name: '' }]), /nombre/);
});

test('calendario: días libres y festivos entre dos fechas', () => {
	const cal = calendarFor({ country: 'ES', city: 'Madrid' });
	assert.equal(cal.isOff('2026-12-05'), true, 'sábado');
	assert.equal(cal.isOff('2026-12-07'), true, 'traslado en Madrid');
	assert.equal(cal.isOff('2026-12-09'), false);
	assert.deepEqual(dates(cal.holidaysBetween('2026-12-20', '2027-01-07')), ['2026-12-25', '2027-01-01', '2027-01-06']);
	// Fuera de los años del JSON: nacionales de España calculados.
	assert.ok(calendarFor({ country: 'ES' }).isOff('2035-12-25'));
	assert.ok(calendarFor({ country: 'ES' }).isOff(`2035-${'03-23'}`), 'Viernes Santo de 2035');
});

test('países y regiones para los selectores', () => {
	const p = places();
	assert.deepEqual(p.years, [2026, 2028]);
	assert.ok(p.countries.ES.regions.some((r) => r.code === 'MD' && r.name === 'Comunidad de Madrid'));
	assert.ok(p.countries.ES.cities.length >= 20);
	assert.ok(p.countries.MX && p.countries.CO && p.countries.PT);
});

test('el mismo festivo con nombre distinto en cada país', () => {
	assert.equal(commonHolidayName('Natividad del Señor'), 'Navidad');
	assert.equal(commonHolidayName('Dia de Natal'), 'Navidad');
	assert.equal(commonHolidayName('Sexta-feira Santa'), 'Viernes Santo');
	assert.equal(commonHolidayName('Imaculada Conceição'), 'Inmaculada Concepción');
	assert.equal(commonHolidayName('Día de la Hispanidad'), null);
	assert.equal(commonHolidayName('Fundación de Asunción'), null);
});

test('locales de serie de Eibar, León y Vila-real', () => {
	const local = (city, year) => holidaysOfYear(normalizeLocation({ country: 'ES', city }), year).filter((h) => h.scope === 'local').map((h) => [h.date, h.name]);
	assert.deepEqual(local('Eibar', 2026), [['2026-06-24', 'San Juan'], ['2026-07-31', 'San Ignacio de Loyola']]);
	assert.deepEqual(local('León', 2027), [['2027-06-24', 'San Juan'], ['2027-10-05', 'San Froilán']]);
	assert.deepEqual(local('Villarreal', 2026), [['2026-05-18', 'Sant Pasqual'], ['2026-12-26', 'Sant Esteve']]);
	assert.deepEqual(local('Vila-real', 2027), [['2027-05-17', 'Sant Pasqual']]);
	assert.equal(normalizeLocation({ country: 'ES', city: 'Leon' }).region, 'CL');
	assert.equal(normalizeLocation({ country: 'ES', city: 'Eibar' }).region, 'PV');
});

test('locales de todos los municipios (festivos.io): cualquier ciudad de España trae los suyos', () => {
	const local = (loc, year) => holidaysOfYear(normalizeLocation({ country: 'ES', ...loc }), year).filter((h) => h.scope === 'local');
	// Tarragona no está en la tabla revisada: sale de los datos publicados, con la región inferida.
	assert.equal(normalizeLocation({ country: 'ES', city: 'Tarragona' }).region, 'CT');
	assert.ok(local({ city: 'Tarragona' }, 2026).some((h) => h.date === '2026-08-19' && /Magí/.test(h.name)));
	// Nombres del INE con artículo o en dos lenguas.
	assert.ok(findMunicipality('A Coruña'));
	assert.ok(findMunicipality('Alacant'));
	assert.equal(findMunicipality('Alicante'), findMunicipality('Alacant'));
	// Un nombre que se repite: sin región no se sabe cuál; con la provincia o la región, sí.
	const dup = Object.entries(places().countries.ES.cities).map(([, c]) => c.name).find((n) => / \(.+\)$/.test(n));
	assert.ok(dup, 'hay municipios con el mismo nombre');
	assert.equal(findMunicipality(dup.replace(/ \(.+\)$/, '')), null);
	assert.ok(findMunicipality(dup));
	// La tabla revisada manda: Madrid 2027 tiene sus dos locales aunque la comunidad aún no los haya publicado.
	assert.deepEqual(local({ city: 'Madrid' }, 2027).map((h) => h.date), ['2027-05-15', '2027-11-09']);
	assert.ok(places().local.municipalities > 8000);
});
