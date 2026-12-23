import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import zlib from 'node:zlib';
import { openDb } from '../server/db.js';
import { createBackups } from '../server/backup.js';
import { createDocuments } from '../server/documents.js';
import { startServer } from '../server/index.js';
import { createRepo } from '../server/repo.js';

function crc32(buf) {
	let crc = 0xffffffff;
	for (let i = 0; i < buf.length; i++) {
		crc ^= buf[i];
		for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
	}
	return (crc ^ 0xffffffff) >>> 0;
}

function makeZip(entries) {
	const locals = [];
	const centrals = [];
	let offset = 0;
	for (const [name, content] of Object.entries(entries)) {
		const data = Buffer.from(content, 'utf8');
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

const sampleXlsx = (endDate = '18/01/2027') =>
	makeZip({
		'xl/workbook.xml': `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>
			<sheet name="Resumen" sheetId="1" r:id="rId1"/>
			<sheet name="Calendario" sheetId="2" r:id="rId2"/>
			<sheet name="Prerrequisitos" sheetId="3" r:id="rId3"/>
			<sheet name="KPIs y criterios de éxito" sheetId="4" r:id="rId4"/>
		</sheets></workbook>`,
		'xl/_rels/workbook.xml.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
			<Relationship Id="rId1" Target="worksheets/sheet1.xml"/>
			<Relationship Id="rId2" Target="worksheets/sheet2.xml"/>
			<Relationship Id="rId3" Target="worksheets/sheet3.xml"/>
			<Relationship Id="rId4" Target="worksheets/sheet4.xml"/>
		</Relationships>`,
		'xl/worksheets/sheet1.xml': `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
			<row r="1"><c r="A1" t="inlineStr"><is><t>PoC Zepo - Empresa 27</t></is></c></row>
			<row r="4"><c r="A4" t="inlineStr"><is><t>Fechas clave</t></is></c></row>
			<row r="5"><c r="A5" t="inlineStr"><is><t>Inicio oficial de la PoC</t></is></c><c r="B5" t="inlineStr"><is><t>04/01/2027</t></is></c></row>
			<row r="6"><c r="A6" t="inlineStr"><is><t>Fin oficial de la PoC</t></is></c><c r="B6" t="inlineStr"><is><t>${endDate}</t></is></c></row>
		</sheetData></worksheet>`,
		'xl/worksheets/sheet2.xml': `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
			<row r="4"><c r="A4" t="inlineStr"><is><t>Fecha</t></is></c><c r="D4" t="inlineStr"><is><t>Actividad</t></is></c><c r="E4" t="inlineStr"><is><t>Tipo</t></is></c></row>
			<row r="5"><c r="A5" t="inlineStr"><is><t>2026-10-27</t></is></c><c r="C5" t="inlineStr"><is><t>S0</t></is></c><c r="D5" t="inlineStr"><is><t>Kick-off</t></is></c><c r="E5" t="inlineStr"><is><t>Hito</t></is></c></row>
		</sheetData></worksheet>`,
		'xl/worksheets/sheet3.xml': `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
			<row r="6"><c r="B6" t="inlineStr"><is><t>Prerrequisito</t></is></c><c r="E6" t="inlineStr"><is><t>Fecha límite</t></is></c></row>
			<row r="7"><c r="A7"><v>1</v></c><c r="B7" t="inlineStr"><is><t>Whitelisting</t></is></c><c r="E7" t="inlineStr"><is><t>2026-10-28</t></is></c></row>
		</sheetData></worksheet>`,
		'xl/worksheets/sheet4.xml': `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
			<row r="4"><c r="A4" t="inlineStr"><is><t>Categoría</t></is></c><c r="B4" t="inlineStr"><is><t>KPI</t></is></c></row>
			<row r="5"><c r="A5" t="inlineStr"><is><t>Simulaciones</t></is></c><c r="B5" t="inlineStr"><is><t>Entrega</t></is></c></row>
		</sheetData></worksheet>`,
	});

const TOKEN = 'test-token-123';
let srv;
let base;
let tmpDir;
let repoInst;
let dbInst;

beforeEach(async () => {
	tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-desk-api-'));
	dbInst = openDb(path.join(tmpDir, 'api.db'));
	repoInst = createRepo(dbInst, { now: () => new Date('2026-10-26T10:00:00') });
	const docsDir = path.join(tmpDir, 'documentos');
	const backupsDir = path.join(tmpDir, 'backups');
	const documents = createDocuments(docsDir, { kindOf: (id) => repoInst.pocKind(id) });
	const backups = createBackups({ db: dbInst, backupsDir, docsDir, repo: repoInst, today: repoInst.today, version: '1.10.0' });
	srv = await startServer({ repo: repoInst, documents, backups, port: 0, token: TOKEN });
	base = `http://127.0.0.1:${srv.port}/api`;
});

afterEach(async () => {
	await srv?.close();
	dbInst?.close();
	fs.rmSync(tmpDir, { recursive: true, force: true });
});

const req = async (pathname, { method = 'GET', body, headers = {}, auth = true } = {}) => {
	const res = await fetch(`${base}${pathname}`, {
		method,
		headers: {
			...(auth ? { 'X-ZD-Token': TOKEN } : {}),
			...(body !== undefined && !Buffer.isBuffer(body) ? { 'Content-Type': 'application/json' } : {}),
			...headers,
		},
		body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body),
	});
	return { status: res.status, data: await res.json() };
};

test('API HTTP: auth, bloqueos, subida binaria de plan .xlsx, progreso y alertas', async () => {
	const unauth = await req('/pocs', { auth: false });
	assert.equal(unauth.status, 401);

	const created = await req('/pocs', {
		method: 'POST',
		body: { name: 'Empresa 27', company: 'Empresa 27', target_end_date: '2026-10-30' },
	});
	assert.equal(created.status, 201);
	const pocId = created.data.id;
	assert.equal(created.data.target_end_date, '2026-10-30');

	const blocker = await req(`/pocs/${pocId}/blockers`, {
		method: 'POST',
		body: { title: 'Falta DNS', owner_kind: 'client', notes: 'Pendiente IT' },
	});
	assert.equal(blocker.status, 201);
	assert.equal(blocker.data.owner_kind, 'client');

	const resolved = await req(`/poc-blockers/${blocker.data.id}/resolve`, {
		method: 'POST',
		body: { resolved: true },
	});
	assert.equal(resolved.status, 200);
	assert.ok(resolved.data.resolved_at);

	// Subida binaria del .xlsx
	const imp = await req(`/pocs/${pocId}/plan/import`, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/octet-stream',
			'X-Filename': encodeURIComponent('PoC_Empresa.xlsx'),
		},
		body: sampleXlsx(),
	});
	assert.equal(imp.status, 201);
	assert.equal(imp.data.updated, false);
	assert.equal(imp.data.plan.prereqs.length, 1);
	assert.equal(imp.data.plan.kpis.length, 1);

	// Marcar progreso
	const prereqId = imp.data.plan.prereqs[0].id;
	const kpiId = imp.data.plan.kpis[0].id;
	const evId = imp.data.plan.events[0].id;
	assert.equal((await req(`/poc-plan-prereqs/${prereqId}`, { method: 'PATCH', body: { status: 'done' } })).data.status, 'done');
	assert.equal((await req(`/poc-plan-kpis/${kpiId}`, { method: 'PATCH', body: { result: 'pass', comments: 'OK' } })).data.result, 'pass');
	assert.equal((await req(`/poc-plan-events/${evId}`, { method: 'PATCH', body: { done: true } })).data.done, true);

	// Alertas en Inicio (target_end_date 2026-10-30 está a 4 días de 2026-10-26)
	const alerts = await req('/pocs/plan-alerts');
	assert.equal(alerts.status, 200);
	assert.equal(alerts.data.deadlines.length, 1);
	assert.equal(alerts.data.deadlines[0].poc_name, 'Empresa 27');

	// Re-importar conservando estado
	const reimp = await req(`/pocs/${pocId}/plan/import`, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/octet-stream',
			'X-Filename': encodeURIComponent('PoC_Empresa_v2.xlsx'),
		},
		body: sampleXlsx('20/01/2027'),
	});
	assert.equal(reimp.status, 201);
	assert.equal(reimp.data.updated, true);
	assert.equal(reimp.data.plan.prereqs[0].status, 'done');
	assert.equal(reimp.data.plan.kpis[0].result, 'pass');
	assert.equal(reimp.data.plan.kpis[0].comments, 'OK');
	assert.equal(reimp.data.plan.events[0].done, true);

	const del = await req(`/pocs/${pocId}/plan`, { method: 'DELETE' });
	assert.equal(del.status, 200);
	assert.equal((await req(`/pocs/${pocId}/plan`)).data, null);
});

test('API HTTP: /agenda y /search ampliado con documentos y enlaces', async () => {
	const poc = (await req('/pocs', { method: 'POST', body: { name: 'Empresa 28', company: 'Empresa 28 SA', start_date: '2026-10-29', target_end_date: '2026-11-15' } })).data;
	await req(`/pocs/${poc.id}/plan/import`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent('Empresa 28.xlsx') },
		body: sampleXlsx(),
	});
	await req(`/pocs/${poc.id}/blockers`, { method: 'POST', body: { title: 'Falta VPN', owner_kind: 'client' } });
	await req(`/pocs/${poc.id}/note`, { method: 'POST', body: { body: 'Nota técnica sobre arquitectura zero-trust' } });
	await req(`/pocs/${poc.id}/links`, { method: 'POST', body: { url: 'https://docs.google.com/document/d/abc', title: 'Arquitectura PoC' } });
	await req('/items', { method: 'POST', body: { category: 'poc', poc_id: poc.id, title: 'Validar VPN', due_date: '2026-10-30' } });

	const ag = await req('/agenda?from=2026-10-26&to=2026-11-20');
	assert.equal(ag.status, 200);
	assert.equal(ag.data.items.length, 1);
	assert.equal(ag.data.plan_events.length, 1);
	assert.equal(ag.data.plan_prereqs.length, 1);
	assert.equal(ag.data.milestones.length, 2);

	const sDoc = await req('/search?q=arquitectura');
	assert.equal(sDoc.status, 200);
	assert.equal(sDoc.data.documents.length, 1);
	assert.equal(sDoc.data.documents[0].poc_id, poc.id);
	assert.equal(sDoc.data.notes.length, 1);

	const sBlocker = await req('/search?q=vpn');
	assert.equal(sBlocker.data.blockers.length, 1);
	assert.equal(sBlocker.data.items.length, 1);
});

test('API HTTP: /backups, restauración y /export/json y /export/markdown', async () => {
	const poc = (await req('/pocs', { method: 'POST', body: { name: 'Empresa 29', company: 'Empresa 29' } })).data;
	const createdBackup = await req('/backups', { method: 'POST' });
	assert.equal(createdBackup.status, 201);
	const list = await req('/backups');
	assert.equal(list.data.length, 1);

	await req('/items', { method: 'POST', body: { category: 'task', title: 'Temporal' } });
	const expJson = await req('/export/json');
	assert.equal(expJson.status, 200);
	assert.equal(expJson.data.pocs[0].name, 'Empresa 29');

	const mdRes = await fetch(`${base}/export/markdown`, { headers: { 'X-ZD-Token': TOKEN } });
	assert.equal(mdRes.status, 200);
	assert.match(await mdRes.text(), /Empresa 29/);

	const restored = await req(`/backups/${encodeURIComponent(createdBackup.data.name)}/restore`, { method: 'POST' });
	assert.equal(restored.status, 200);
	assert.equal(restored.data.ok, true);
	const tasksAfter = await req('/items?view=tasks');
	assert.equal(tasksAfter.data.items.length, 0, 'la tarea posterior desaparece tras restaurar');
	assert.equal((await req('/pocs')).data[0].id, poc.id);
});

test('API HTTP: cerrar con varias razones, cambiarlas y decisiones pendientes', async () => {
	const poc = (await req('/pocs', { method: 'POST', body: { name: 'Empresa 30', company: 'Empresa 30' } })).data;
	assert.equal((await req('/pocs/decisions')).status, 200);
	const lost = await req(`/pocs/${poc.id}/status`, { method: 'POST', body: { status: 'lost', reasons: ['budget', 'features'], competitor: 'Rival 1' } });
	assert.equal(lost.status, 200);
	const changed = await req(`/pocs/${poc.id}/outcome`, { method: 'POST', body: { reasons: ['features'], competitor: 'Rival 2' } });
	assert.equal(changed.status, 200);
	const after = (await req('/pocs')).data.find((p) => p.id === poc.id);
	assert.deepEqual(after.outcome_reasons, ['features']);
	assert.equal(after.competitor, 'Rival 2');
});
