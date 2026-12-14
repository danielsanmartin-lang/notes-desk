import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { createBackups } from '../server/backup.js';
import { BACKUP_KEEP, backupDaily, openDb, pruneBackups } from '../server/db.js';
import { createRepo } from '../server/repo.js';

let dir;
let db;

beforeEach(() => {
	dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-desk-backup-'));
});

afterEach(() => {
	db?.close();
	fs.rmSync(dir, { recursive: true, force: true });
});

test('backupDaily incluye la carpeta documentos y rota ambos respetando keep', async () => {
	db = openDb(path.join(dir, 'app.db'));
	const backupsDir = path.join(dir, 'backups');
	const docsDir = path.join(dir, 'documentos');
	fs.mkdirSync(path.join(docsDir, 'poc-1'), { recursive: true });
	fs.writeFileSync(path.join(docsDir, 'poc-1', 'pliego.txt'), 'contenido');

	await backupDaily(db, backupsDir, '2026-10-24', 2, docsDir);
	await backupDaily(db, backupsDir, '2026-10-25', 2, docsDir);
	await backupDaily(db, backupsDir, '2026-10-26', 2, docsDir);

	const entries = fs.readdirSync(backupsDir).sort();
	assert.deepEqual(entries, [
		'notes-desk-2026-10-25-documentos',
		'notes-desk-2026-10-25.db',
		'notes-desk-2026-10-26-documentos',
		'notes-desk-2026-10-26.db',
	]);
});

test('solo se guardan las 5 copias más recientes, sean diarias, manuales o previas a restaurar', async () => {
	assert.equal(BACKUP_KEEP, 5);
	const backupsDir = path.join(dir, 'backups');
	fs.mkdirSync(backupsDir);
	const names = [
		'notes-desk-2026-10-20.db',
		'notes-desk-2026-10-21.db',
		'notes-desk-2026-10-21-101500.db',
		'notes-desk-2026-10-21-101500-2.db',
		'pre-restore-2026-10-22.db',
		'notes-desk-2026-10-23.db',
		'notes-desk-2026-10-24.db',
	];
	names.forEach((n, i) => {
		const f = path.join(backupsDir, n);
		fs.writeFileSync(f, 'x');
		const t = new Date(2026, 9, 20, 10, i); // en el orden de la lista
		fs.utimesSync(f, t, t);
	});
	fs.mkdirSync(path.join(backupsDir, 'notes-desk-2026-10-20-documentos'));
	fs.writeFileSync(path.join(backupsDir, 'notes-desk-antes-de-rfps.db'), 'x'); // copia a mano: no se toca

	const gone = pruneBackups(backupsDir);
	assert.deepEqual(gone.sort(), ['notes-desk-2026-10-20.db', 'notes-desk-2026-10-21.db']);
	assert.deepEqual(fs.readdirSync(backupsDir).sort(), [
		'notes-desk-2026-10-21-101500-2.db',
		'notes-desk-2026-10-21-101500.db',
		'notes-desk-2026-10-23.db',
		'notes-desk-2026-10-24.db',
		'notes-desk-antes-de-rfps.db',
		'pre-restore-2026-10-22.db',
	]);
	// La que se está restaurando no se borra aunque sea la más antigua.
	assert.deepEqual(pruneBackups(backupsDir, 3, 'notes-desk-2026-10-21-101500.db').sort(), ['notes-desk-2026-10-21-101500-2.db', 'pre-restore-2026-10-22.db']);
});

test('createBackups: crear, listar, exportar JSON/Markdown y restaurar DB + documentos + FTS', async () => {
	const dbPath = path.join(dir, 'live.db');
	const backupsDir = path.join(dir, 'backups');
	const docsDir = path.join(dir, 'documentos');
	db = openDb(dbPath);
	const repo = createRepo(db, { now: () => new Date('2026-10-26T10:00:00') });

	const poc = repo.createPoc({ name: 'Empresa 27', company: 'Empresa 27', owner: 'Nombre 18', target_end_date: '2026-11-10' });
	repo.addBlocker(poc.id, { title: 'Falta VPN', owner_kind: 'client' });
	repo.createItem({ category: 'poc', poc_id: poc.id, title: 'Validar SSO Okta' });
	fs.mkdirSync(path.join(docsDir, `poc-${poc.id}`), { recursive: true });
	fs.writeFileSync(path.join(docsDir, `poc-${poc.id}`, 'guia.pdf'), 'pdf-v1');

	const backups = createBackups({ db, backupsDir, docsDir, repo, today: repo.today, version: '1.10.0' });
	const snap = await backups.createNow();
	assert.equal(snap.has_docs, true);
	assert.equal(backups.list().length, 1);

	const exported = backups.exportJson();
	assert.equal(exported.version, '1.10.0');
	assert.equal(exported.pocs.length, 1);
	assert.equal(exported.blockers.length, 1);
	const md = backups.exportMarkdown();
	assert.match(md, /# Notes Desk — Exportación/);
	assert.match(md, /### Empresa 27/);
	assert.match(md, /Falta VPN/);

	// Cambiamos el estado vivo después de la copia: nueva tarea y cambio en documentos.
	repo.createItem({ category: 'task', title: 'Tarea posterior al backup' });
	fs.writeFileSync(path.join(docsDir, `poc-${poc.id}`, 'guia.pdf'), 'pdf-v2');
	fs.writeFileSync(path.join(docsDir, `poc-${poc.id}`, 'extra.txt'), 'nuevo');

	// Validaciones de seguridad en nombre de archivo.
	await assert.rejects(() => backups.restore('../evil.db'), /Nombre de copia/);
	await assert.rejects(() => backups.restore('notes-desk-2026-01-01.db'), /no existe/);

	const res = await backups.restore(snap.name);
	assert.equal(res.ok, true);
	assert.equal(res.docs_restored, true);
	assert.ok(res.preventive_backup.startsWith('pre-restore-'));

	// Lo vivo vuelve exactamente al snapshot y FTS5 sigue encontrando la tarea restaurada.
	assert.equal(repo.listItems('tasks').items.length, 0);
	assert.deepEqual(repo.search('okta').items.map((i) => i.title), ['Validar SSO Okta']);
	assert.equal(fs.readFileSync(path.join(docsDir, `poc-${poc.id}`, 'guia.pdf'), 'utf8'), 'pdf-v1');
	assert.equal(fs.existsSync(path.join(docsDir, `poc-${poc.id}`, 'extra.txt')), false);
	assert.ok(backups.list().some((b) => b.name === res.preventive_backup));
});
