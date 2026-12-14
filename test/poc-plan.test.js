import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import zlib from 'node:zlib';
import { excelSerialToDate, parsePlanDate, parsePocPlanXlsx } from '../server/xlsx-plan.js';

function crc32(buf) {
	let crc = 0xffffffff;
	for (let i = 0; i < buf.length; i++) {
		crc ^= buf[i];
		for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
	}
	return (crc ^ 0xffffffff) >>> 0;
}

/** Construye un .xlsx (ZIP) válido en memoria para tests reproducibles sin archivos externos. */
function makeZip(entries) {
	const locals = [];
	const centrals = [];
	let offset = 0;

	for (const [name, content] of Object.entries(entries)) {
		const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
		const comp = zlib.deflateRawSync(data);
		const nameBuf = Buffer.from(name, 'utf8');
		const crc = crc32(data);

		const local = Buffer.alloc(30 + nameBuf.length);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4);
		local.writeUInt16LE(8, 8);
		local.writeUInt32LE(crc, 14);
		local.writeUInt32LE(comp.length, 18);
		local.writeUInt32LE(data.length, 22);
		local.writeUInt16LE(nameBuf.length, 26);
		nameBuf.copy(local, 30);
		locals.push(local, comp);

		const cd = Buffer.alloc(46 + nameBuf.length);
		cd.writeUInt32LE(0x02014b50, 0);
		cd.writeUInt16LE(20, 4);
		cd.writeUInt16LE(20, 6);
		cd.writeUInt16LE(8, 10);
		cd.writeUInt32LE(crc, 16);
		cd.writeUInt32LE(comp.length, 20);
		cd.writeUInt32LE(data.length, 24);
		cd.writeUInt16LE(nameBuf.length, 28);
		cd.writeUInt32LE(offset, 42);
		nameBuf.copy(cd, 46);
		centrals.push(cd);

		offset += local.length + comp.length;
	}

	const cdBuf = Buffer.concat(centrals);
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054b50, 0);
	eocd.writeUInt16LE(centrals.length, 8);
	eocd.writeUInt16LE(centrals.length, 10);
	eocd.writeUInt32LE(cdBuf.length, 12);
	eocd.writeUInt32LE(offset, 16);

	return Buffer.concat([...locals, cdBuf, eocd]);
}

function buildSampleXlsx() {
	const workbook = `<?xml version="1.0" encoding="UTF-8"?>
	<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
		<sheets>
			<sheet name="Resumen" sheetId="1" r:id="rId1"/>
			<sheet name="Calendario" sheetId="2" r:id="rId2"/>
			<sheet name="Prerrequisitos" sheetId="3" r:id="rId3"/>
			<sheet name="KPIs y criterios de éxito" sheetId="4" r:id="rId4"/>
		</sheets>
	</workbook>`;

	const rels = `<?xml version="1.0" encoding="UTF-8"?>
	<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
		<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
		<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet2.xml"/>
		<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>
		<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet4.xml"/>
	</Relationships>`;

	const sharedStrings = `<?xml version="1.0" encoding="UTF-8"?>
	<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
		<si><t>Kick-off de la PoC</t></si>
		<si><t>Hecho</t></si>
	</sst>`;

	const sheet1 = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
		<row r="1"><c r="A1" t="inlineStr"><is><t>PoC Zepo - Empresa 28. Plan y calendario</t></is></c></row>
		<row r="2"><c r="A2" t="inlineStr"><is><t>Kick-off el 21/12/2026</t></is></c></row>
		<row r="4"><c r="A4" t="inlineStr"><is><t>Fechas clave</t></is></c></row>
		<row r="5"><c r="A5" t="inlineStr"><is><t>Kick-off</t></is></c><c r="B5" t="inlineStr"><is><t>Lunes 21/12/2026, 10:00</t></is></c></row>
		<row r="6"><c r="A6" t="inlineStr"><is><t>Inicio oficial de la PoC</t></is></c><c r="B6" t="inlineStr"><is><t>Lunes 04/01/2027</t></is></c></row>
		<row r="7"><c r="A7" t="inlineStr"><is><t>Fin de las pruebas</t></is></c><c r="B7" t="inlineStr"><is><t>Viernes 15/01/2027</t></is></c></row>
		<row r="8"><c r="A8" t="inlineStr"><is><t>Fin oficial de la PoC</t></is></c><c r="B8" t="inlineStr"><is><t>Lunes 18/01/2027</t></is></c></row>
		<row r="10"><c r="A10" t="inlineStr"><is><t>Objetivos de la PoC</t></is></c></row>
		<row r="11"><c r="A11" t="inlineStr"><is><t>Objetivo 1</t></is></c><c r="B11" t="inlineStr"><is><t>Validar simulaciones &amp; reporting</t></is></c></row>
		<row r="13"><c r="A13" t="inlineStr"><is><t>Alcance y forma de trabajo</t></is></c></row>
		<row r="14"><c r="A14" t="inlineStr"><is><t>Usuarios</t></is></c><c r="B14" t="inlineStr"><is><t>10 piloto</t></is></c></row>
	</sheetData></worksheet>`;

	const sheet2 = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
		<row r="4"><c r="A4" t="inlineStr"><is><t>Fecha</t></is></c><c r="B4" t="inlineStr"><is><t>Día</t></is></c><c r="C4" t="inlineStr"><is><t>Fase</t></is></c><c r="D4" t="inlineStr"><is><t>Actividad</t></is></c><c r="E4" t="inlineStr"><is><t>Tipo</t></is></c><c r="G4" t="inlineStr"><is><t>Responsable</t></is></c></row>
		<row r="5"><c r="A5" t="inlineStr"><is><t>S0 · Preparación técnica</t></is></c></row>
		<row r="6"><c r="A6"><v>46377</v></c><c r="B6" t="inlineStr"><is><t>Lun</t></is></c><c r="C6" t="inlineStr"><is><t>S0</t></is></c><c r="D6" t="s"><v>0</v></c><c r="E6" t="inlineStr"><is><t>Hito</t></is></c><c r="G6" t="inlineStr"><is><t>Conjunto</t></is></c><c r="I6" t="inlineStr"><is><t>—</t></is></c></row>
	</sheetData></worksheet>`;

	const sheet3 = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
		<row r="6"><c r="A6" t="inlineStr"><is><t>#</t></is></c><c r="B6" t="inlineStr"><is><t>Prerrequisito</t></is></c><c r="C6" t="inlineStr"><is><t>Qué aporta cliente</t></is></c><c r="D6" t="inlineStr"><is><t>Qué hace Zepo</t></is></c><c r="E6" t="inlineStr"><is><t>Fecha límite</t></is></c><c r="F6" t="inlineStr"><is><t>Plazo técnico</t></is></c><c r="G6" t="inlineStr"><is><t>Estado</t></is></c></row>
		<row r="7"><c r="A7"><v>1</v></c><c r="B7" t="inlineStr"><is><t>Interlocutores</t></is></c><c r="C7" t="inlineStr"><is><t>Contacto</t></is></c><c r="D7" t="inlineStr"><is><t>Nombre 18</t></is></c><c r="E7"><v>46377</v></c><c r="F7" t="inlineStr"><is><t>—</t></is></c><c r="G7" t="s"><v>1</v></c></row>
		<row r="8"><c r="A8"><v>2</v></c><c r="B8" t="inlineStr"><is><t>Whitelisting</t></is></c><c r="C8" t="inlineStr"><is><t>Defender</t></is></c><c r="D8" t="inlineStr"><is><t>IPs</t></is></c><c r="E8"><v>46378</v></c><c r="F8" t="inlineStr"><is><t>24-48 h</t></is></c><c r="G8" t="inlineStr"><is><t>Pendiente</t></is></c></row>
	</sheetData></worksheet>`;

	const sheet4 = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
		<row r="4"><c r="A4" t="inlineStr"><is><t>Categoría</t></is></c><c r="B4" t="inlineStr"><is><t>KPI</t></is></c><c r="C4" t="inlineStr"><is><t>Cómo se comprueba</t></is></c><c r="D4" t="inlineStr"><is><t>Criterio de éxito</t></is></c><c r="E4" t="inlineStr"><is><t>Resultado</t></is></c></row>
		<row r="5"><c r="A5" t="inlineStr"><is><t>Simulaciones</t></is></c><c r="B5" t="inlineStr"><is><t>Entrega</t></is></c><c r="C5" t="inlineStr"><is><t>Salen correos</t></is></c><c r="D5" t="inlineStr"><is><t>100%</t></is></c><c r="E5" t="inlineStr"><is><t>Correcto</t></is></c></row>
		<row r="7"><c r="B7" t="inlineStr"><is><t>Comprobaciones correctas</t></is></c></row>
	</sheetData></worksheet>`;

	return makeZip({
		'xl/workbook.xml': workbook,
		'xl/_rels/workbook.xml.rels': rels,
		'xl/sharedStrings.xml': sharedStrings,
		'xl/worksheets/sheet1.xml': sheet1,
		'xl/worksheets/sheet2.xml': sheet2,
		'xl/worksheets/sheet3.xml': sheet3,
		'xl/worksheets/sheet4.xml': sheet4,
	});
}

test('fechas de Excel y texto español', () => {
	assert.equal(excelSerialToDate('46377'), '2026-12-21');
	assert.equal(parsePlanDate('Lunes 04/01/2027'), '2027-01-04');
	assert.equal(parsePlanDate('2026-12-31'), '2026-12-31');
});

test('parsePocPlanXlsx extrae Resumen, Calendario (inlineStr + sharedStrings), Prerrequisitos y KPIs', () => {
	const plan = parsePocPlanXlsx(buildSampleXlsx());
	assert.equal(plan.title, 'PoC Zepo - Empresa 28. Plan y calendario');
	assert.equal(plan.kickoff_date, '2026-12-21');
	assert.equal(plan.start_date, '2027-01-04');
	assert.equal(plan.tests_end_date, '2027-01-15');
	assert.equal(plan.end_date, '2027-01-18');
	assert.equal(plan.summary.objectives[0].value, 'Validar simulaciones & reporting');
	assert.equal(plan.summary.scope[0].value, '10 piloto');

	assert.equal(plan.events.length, 1);
	assert.deepEqual(plan.events[0], {
		date: '2026-12-21',
		day_label: 'Lun',
		phase: 'S0',
		phase_title: 'S0 · Preparación técnica',
		title: 'Kick-off de la PoC',
		kind: 'Hito',
		detail: null,
		owner: 'Conjunto',
		modality: null,
		duration: null,
		expected: null,
	});

	assert.equal(plan.prereqs.length, 2);
	assert.equal(plan.prereqs[0].status, 'done');
	assert.equal(plan.prereqs[0].lead_time, null);
	assert.equal(plan.prereqs[1].due_date, '2026-12-22');
	assert.equal(plan.prereqs[1].status, 'pending');

	assert.equal(plan.kpis.length, 1);
	assert.equal(plan.kpis[0].result, 'pass');
});

test('parsePocPlanXlsx rechaza archivos inválidos o sin hojas de PoC Planner', () => {
	assert.throws(() => parsePocPlanXlsx(Buffer.from('no es un zip')), /no es un \.xlsx válido/);
	const badBook = makeZip({
		'xl/workbook.xml': '<workbook><sheets><sheet name="Otra" sheetId="1" r:id="rId1"/></sheets></workbook>',
		'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
		'xl/worksheets/sheet1.xml': '<worksheet><sheetData/></worksheet>',
	});
	assert.throws(() => parsePocPlanXlsx(badBook), /no parece un plan de PoC Planner/);
});

// Un plan real exportado de PoC Planner, solo en tu Mac: POC_PLAN_SAMPLE=/ruta/al/plan.xlsx npm test
const realSample = process.env.POC_PLAN_SAMPLE;
if (realSample && fs.existsSync(realSample)) {
	test('plan real de PoC Planner (POC_PLAN_SAMPLE): fechas, 8 prerrequisitos, 19 KPIs y fases', () => {
		const plan = parsePocPlanXlsx(fs.readFileSync(realSample));
		assert.equal(plan.kickoff_date, '2026-12-21');
		assert.equal(plan.start_date, '2027-01-04');
		assert.equal(plan.tests_end_date, '2027-01-15');
		assert.equal(plan.end_date, '2027-01-18');
		assert.equal(plan.prereqs.length, 8);
		assert.equal(plan.prereqs[0].status, 'done');
		assert.equal(plan.kpis.length, 19);
		assert.ok(plan.events.length >= 30);
		assert.deepEqual([...new Set(plan.events.map((e) => e.phase).filter(Boolean))], ['S0', 'S1', 'S2', 'R']);
	});
}
