// Festivos locales (los de cada municipio) de las ciudades principales de España. La librería `holidays` no los
// trae. Para 2026 y 2027 van las fechas publicadas (boletines oficiales y ayuntamientos, revisadas en diciembre de
// 2026); para otros años, las reglas de siempre, que son una aproximación: algunas ciudades eligen el segundo
// festivo cada año. Lo que no cuadre se corrige a mano en Ajustes → Festivos.
//
// Reglas: ['fixed', 'MM-DD', nombre], ['monday', 'MM-DD', nombre] (si cae en domingo, pasa al lunes),
// ['easter', días desde el domingo de Pascua, nombre] o ['calc', (año, pascua) => 'YYYY-MM-DD', nombre].
// No se repiten los que la librería ya da como regionales (p. ej. San Francisco Javier en Navarra).

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** El n-ésimo día de la semana (0 = domingo) de un mes (1-12). */
function nthWeekday(year, month, dow, n) {
	const d = new Date(year, month - 1, 1);
	d.setDate(1 + ((dow - d.getDay() + 7) % 7) + (n - 1) * 7);
	return d;
}

/** Viernes de la Aste Nagusia de Bilbao: empieza el primer sábado después del 15 de agosto. */
function bilbaoSemanaGrande(year) {
	const d = new Date(year, 7, 16);
	d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7)); // primer sábado desde el 16
	d.setDate(d.getDate() + 6);
	return iso(d);
}

/** Martes de la Romería de la Fuensanta (Murcia): el martes después del segundo domingo de septiembre. */
function murciaRomeria(year) {
	const d = nthWeekday(year, 9, 0, 2);
	d.setDate(d.getDate() + 2);
	return iso(d);
}

export const LOCAL_CITIES = [
	{
		name: 'Madrid',
		country: 'ES',
		region: 'MD',
		rules: [
			['fixed', '05-15', 'San Isidro'],
			['monday', '11-09', 'Nuestra Señora de la Almudena'],
		],
		years: {
			2026: [['2026-05-15', 'San Isidro'], ['2026-11-09', 'Nuestra Señora de la Almudena']],
			2027: [['2027-05-15', 'San Isidro'], ['2027-11-09', 'Nuestra Señora de la Almudena']],
		},
	},
	{
		name: 'Barcelona',
		country: 'ES',
		region: 'CT',
		rules: [
			['easter', 50, 'Lunes de Pascua Granada'],
			['fixed', '09-24', 'La Mercè'],
		],
		years: {
			2026: [['2026-05-25', 'Lunes de Pascua Granada'], ['2026-09-24', 'La Mercè']],
			2027: [['2027-05-17', 'Lunes de Pascua Granada'], ['2027-09-24', 'La Mercè']],
		},
	},
	{
		name: 'Valencia',
		aliases: ['València'],
		country: 'ES',
		region: 'VC',
		rules: [
			['fixed', '01-22', 'San Vicente Mártir'],
			['easter', 8, 'San Vicente Ferrer'],
		],
		years: {
			2026: [['2026-01-22', 'San Vicente Mártir'], ['2026-04-13', 'San Vicente Ferrer']],
			2027: [['2027-01-22', 'San Vicente Mártir'], ['2027-04-05', 'San Vicente Ferrer']],
		},
	},
	{
		name: 'Sevilla',
		country: 'ES',
		region: 'AN',
		rules: [
			['easter', 17, 'Miércoles de Feria'],
			['easter', 60, 'Corpus Christi'],
		],
		years: {
			2026: [['2026-04-22', 'Miércoles de Feria'], ['2026-06-04', 'Corpus Christi']],
			2027: [['2027-04-14', 'Miércoles de Feria'], ['2027-05-27', 'Corpus Christi']],
		},
	},
	{
		name: 'Zaragoza',
		country: 'ES',
		region: 'AR',
		rules: [
			['fixed', '01-29', 'San Valero'],
			['fixed', '03-05', 'Cincomarzada'],
		],
	},
	{
		name: 'Málaga',
		country: 'ES',
		region: 'AN',
		rules: [
			['fixed', '08-19', 'Incorporación de Málaga a la Corona de Castilla'],
			['fixed', '09-08', 'Virgen de la Victoria'],
		],
	},
	{
		name: 'Bilbao',
		country: 'ES',
		region: 'PV',
		rules: [
			['fixed', '07-31', 'San Ignacio de Loyola'],
			['calc', bilbaoSemanaGrande, 'Viernes de Semana Grande'],
		],
		years: {
			2026: [['2026-07-31', 'San Ignacio de Loyola'], ['2026-08-28', 'Viernes de Semana Grande']],
			2027: [['2027-07-31', 'San Ignacio de Loyola'], ['2027-08-27', 'Viernes de Semana Grande']],
		},
	},
	{
		name: 'Palma',
		aliases: ['Palma de Mallorca'],
		country: 'ES',
		region: 'IB',
		rules: [
			['fixed', '01-20', 'San Sebastián'],
			['fixed', '06-24', 'San Juan'],
		],
	},
	{
		name: 'Las Palmas de Gran Canaria',
		aliases: ['Las Palmas'],
		country: 'ES',
		region: 'CN',
		rules: [
			['easter', -47, 'Martes de Carnaval'],
			['fixed', '06-24', 'Fundación de la Ciudad'],
			['fixed', '09-08', 'Nuestra Señora del Pino (Gran Canaria)'],
		],
	},
	{
		name: 'Murcia',
		country: 'ES',
		region: 'MC',
		rules: [
			['easter', 2, 'Bando de la Huerta'],
			['calc', murciaRomeria, 'Romería de la Fuensanta'],
		],
		years: {
			2026: [['2026-04-07', 'Bando de la Huerta'], ['2026-09-15', 'Romería de la Fuensanta']],
			2027: [['2027-03-30', 'Bando de la Huerta'], ['2027-09-14', 'Romería de la Fuensanta']],
		},
	},
	{
		name: 'Alicante',
		aliases: ['Alacant'],
		country: 'ES',
		region: 'VC',
		rules: [
			['easter', 11, 'Santa Faz'],
			['fixed', '06-24', 'Hogueras de San Juan'],
		],
		years: {
			2026: [['2026-04-16', 'Santa Faz'], ['2026-06-23', 'Hogueras de San Juan']],
			2027: [['2027-04-08', 'Santa Faz'], ['2027-06-24', 'San Juan']],
		},
	},
	{
		name: 'Valladolid',
		country: 'ES',
		region: 'CL',
		rules: [
			['fixed', '05-13', 'San Pedro Regalado'],
			['fixed', '09-08', 'Virgen de San Lorenzo'],
		],
	},
	{
		name: 'Vigo',
		country: 'ES',
		region: 'GA',
		rules: [
			['monday', '03-28', 'Reconquista de Vigo'],
			['monday', '08-16', 'San Roque'],
		],
		years: {
			2026: [['2026-03-28', 'Reconquista de Vigo'], ['2026-08-17', 'San Roque']],
			2027: [['2027-03-29', 'Reconquista de Vigo'], ['2027-08-16', 'San Roque']],
		},
	},
	{
		name: 'A Coruña',
		aliases: ['La Coruña', 'Coruña'],
		country: 'ES',
		region: 'GA',
		rules: [
			['easter', -47, 'Martes de Carnaval'],
			['fixed', '10-07', 'Virgen del Rosario'],
		],
		years: {
			2026: [['2026-02-17', 'Martes de Carnaval'], ['2026-10-07', 'Virgen del Rosario']],
			2027: [['2027-02-09', 'Martes de Carnaval'], ['2027-06-24', 'San Juan']],
		},
	},
	{
		name: 'San Sebastián',
		aliases: ['Donostia', 'Donostia-San Sebastián', 'Donostia / San Sebastián'],
		country: 'ES',
		region: 'PV',
		rules: [
			['fixed', '01-20', 'San Sebastián'],
			['fixed', '07-31', 'San Ignacio de Loyola'],
		],
	},
	{
		name: 'Pamplona',
		aliases: ['Iruña', 'Pamplona-Iruña'],
		country: 'ES',
		region: 'NC',
		rules: [['monday', '11-29', 'San Saturnino']],
		years: {
			2026: [['2026-11-30', 'San Saturnino']],
			2027: [['2027-11-29', 'San Saturnino']],
		},
	},
	{
		name: 'Vitoria-Gasteiz',
		aliases: ['Vitoria', 'Gasteiz'],
		country: 'ES',
		region: 'PV',
		rules: [
			['fixed', '04-28', 'San Prudencio'],
			['fixed', '08-05', 'Virgen Blanca'],
		],
	},
	{
		name: 'Santander',
		country: 'ES',
		region: 'CB',
		rules: [
			['easter', 50, 'Virgen del Mar'],
			['fixed', '07-25', 'Santiago Apóstol'],
		],
		years: {
			2026: [['2026-05-25', 'Virgen del Mar'], ['2026-07-25', 'Santiago Apóstol']],
			2027: [['2027-05-17', 'Virgen del Mar'], ['2027-08-30', 'Santos Mártires Emeterio y Celedonio']],
		},
	},
	{
		name: 'Oviedo',
		country: 'ES',
		region: 'AS',
		rules: [
			['easter', 51, 'Martes de Campo'],
			['fixed', '09-21', 'San Mateo'],
		],
	},
	{
		name: 'Gijón',
		aliases: ['Xixón'],
		country: 'ES',
		region: 'AS',
		rules: [
			['easter', -47, 'Martes de Carnaval (Antroxu)'],
			['fixed', '06-29', 'San Pedro'],
		],
	},
	{
		name: 'Córdoba',
		country: 'ES',
		region: 'AN',
		rules: [
			['fixed', '09-08', 'Virgen de la Fuensanta'],
			['monday', '10-24', 'San Rafael'],
		],
		years: {
			2026: [['2026-09-08', 'Virgen de la Fuensanta'], ['2026-10-24', 'San Rafael']],
			2027: [['2027-09-08', 'Virgen de la Fuensanta'], ['2027-10-25', 'San Rafael']],
		},
	},
	{
		name: 'Granada',
		country: 'ES',
		region: 'AN',
		rules: [
			['fixed', '01-02', 'Día de la Toma'],
			['easter', 60, 'Corpus Christi'],
		],
		years: {
			2026: [['2026-01-02', 'Día de la Toma'], ['2026-06-04', 'Corpus Christi']],
			2027: [['2027-05-03', 'Día de la Cruz'], ['2027-05-27', 'Corpus Christi']],
		},
	},
	// Ciudades de cuentas fuera de la lista anterior (diciembre de 2026).
	{
		name: 'Eibar',
		country: 'ES',
		region: 'PV',
		rules: [
			['fixed', '06-24', 'San Juan'],
			['fixed', '07-31', 'San Ignacio de Loyola'],
		],
		years: {
			2026: [['2026-06-24', 'San Juan'], ['2026-07-31', 'San Ignacio de Loyola']],
			2027: [['2027-06-24', 'San Juan'], ['2027-07-31', 'San Ignacio de Loyola']],
		},
	},
	{
		name: 'León',
		country: 'ES',
		region: 'CL',
		rules: [
			['fixed', '06-24', 'San Juan'],
			['fixed', '10-05', 'San Froilán'],
		],
		years: {
			2026: [['2026-06-24', 'San Juan'], ['2026-10-05', 'San Froilán']],
			2027: [['2027-06-24', 'San Juan'], ['2027-10-05', 'San Froilán']],
		},
	},
	{
		// 2027: aún sin publicar; la regla solo sabe Sant Pasqual (el segundo festivo cambia cada año).
		name: 'Vila-real',
		aliases: ['Villarreal', 'Vilareal'],
		country: 'ES',
		region: 'VC',
		rules: [['monday', '05-17', 'Sant Pasqual']],
		years: {
			2026: [['2026-05-18', 'Sant Pasqual'], ['2026-12-26', 'Sant Esteve']],
		},
	},
];
