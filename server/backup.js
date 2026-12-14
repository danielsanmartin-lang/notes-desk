// Gestión completa de copias de seguridad (SQLite + carpeta documentos), restauración segura y exportación JSON/Markdown.

import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { BACKUP_FILE_RE as BACKUP_RE, BACKUP_KEEP, pruneBackups } from './db.js';
import { HttpError } from './repo.js';

const REQUIRED_TABLES = ['items', 'pocs', 'activity', 'settings'];
const RESTORE_ORDER = [
	'settings',
	'accounts',
	'account_deals',
	'pocs',
	'items',
	'poc_admins',
	'activity',
	'poc_blockers',
	'poc_plans',
	'poc_plan_events',
	'poc_plan_prereqs',
	'poc_plan_kpis',
];

const pad = (n) => String(n).padStart(2, '0');
const timeStamp = () => {
	const d = new Date();
	return `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
};

export function createBackups({ db, backupsDir = null, docsDir = null, repo, today, version = null, keep = BACKUP_KEEP }) {
	const all = (sql, params = {}) => db.prepare(sql).all(params);

	const docsPathFor = (dbFile) => dbFile.replace(/\.db$/, '-documentos');

	function describe(name) {
		const m = BACKUP_RE.exec(name);
		if (!m || !backupsDir) return null;
		const full = path.join(backupsDir, name);
		const st = fs.statSync(full);
		if (!st.isFile()) return null;
		return {
			name,
			date: m[1],
			size: st.size,
			modified_at: st.mtime.toISOString(),
			has_docs: fs.existsSync(docsPathFor(full)),
			kind: name.startsWith('pre-restore-') ? 'pre-restore' : 'backup',
		};
	}

	function list() {
		if (!backupsDir || !fs.existsSync(backupsDir)) return [];
		return fs
			.readdirSync(backupsDir)
			.filter((f) => BACKUP_RE.test(f))
			.map(describe)
			.filter(Boolean)
			.sort((a, b) => b.modified_at.localeCompare(a.modified_at) || b.name.localeCompare(a.name));
	}

	async function snapshot(prefix) {
		if (!backupsDir) throw new HttpError(501, 'Carpeta de copias de seguridad no configurada');
		fs.mkdirSync(backupsDir, { recursive: true });
		const t = today();
		let name = `${prefix}-${t}.db`;
		if (fs.existsSync(path.join(backupsDir, name))) name = `${prefix}-${t}-${timeStamp()}.db`;
		let target = path.join(backupsDir, name);
		for (let i = 2; fs.existsSync(target); i++) {
			name = `${prefix}-${t}-${timeStamp()}-${i}.db`;
			target = path.join(backupsDir, name);
		}
		await db.backup(target);
		if (docsDir && fs.existsSync(docsDir) && fs.readdirSync(docsDir).length > 0) {
			fs.cpSync(docsDir, docsPathFor(target), { recursive: true });
		}
		return name;
	}

	async function createNow() {
		const name = await snapshot('notes-desk');
		pruneBackups(backupsDir, keep);
		return describe(name);
	}

	async function restore(name) {
		if (!backupsDir) throw new HttpError(501, 'Carpeta de copias de seguridad no configurada');
		const clean = String(name ?? '');
		if (!BACKUP_RE.test(clean)) throw new HttpError(400, 'Nombre de copia no válido');
		const file = path.join(backupsDir, clean);
		if (path.dirname(file) !== path.resolve(backupsDir) || !fs.existsSync(file)) {
			throw new HttpError(404, 'Esa copia de seguridad no existe');
		}

		// Verifica integridad y esquema mínimo antes de tocar la base viva.
		let checkDb;
		try {
			checkDb = new Database(file, { readonly: true, fileMustExist: true });
			const integrity = checkDb.pragma('integrity_check', { simple: true });
			if (integrity !== 'ok') throw new HttpError(400, 'La copia de seguridad está dañada');
			const tables = new Set(checkDb.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all().map((r) => r.name));
			for (const reqTable of REQUIRED_TABLES) {
				if (!tables.has(reqTable)) throw new HttpError(400, 'La copia no tiene el formato de Notes Desk');
			}
		} catch (e) {
			if (e instanceof HttpError) throw e;
			throw new HttpError(400, 'No se pudo abrir esa copia de seguridad');
		} finally {
			checkDb?.close();
		}

		const preventive = await snapshot(`pre-restore`);

		const fk = db.pragma('foreign_keys', { simple: true });
		try {
			db.pragma('wal_checkpoint(TRUNCATE)');
		} catch {
			// Si no hay WAL pendiente, no pasa nada.
		}
		db.pragma('foreign_keys = OFF');
		const escaped = file.replace(/'/g, "''");
		db.exec(`ATTACH DATABASE '${escaped}' AS bak`);
		try {
			const mainTables = new Set(all(`SELECT name FROM main.sqlite_master WHERE type = 'table'`).map((r) => r.name));
			const bakTables = new Set(all(`SELECT name FROM bak.sqlite_master WHERE type = 'table'`).map((r) => r.name));
			const colsOf = (schema, table) =>
				all(`PRAGMA ${schema}.table_info("${table}")`).map((c) => c.name);

			db.transaction(() => {
				for (const table of [...RESTORE_ORDER].reverse()) {
					if (mainTables.has(table)) db.exec(`DELETE FROM main."${table}"`);
				}
				for (const table of RESTORE_ORDER) {
					if (!mainTables.has(table) || !bakTables.has(table)) continue;
					const bakCols = new Set(colsOf('bak', table));
					const common = colsOf('main', table).filter((c) => bakCols.has(c));
					if (!common.length) continue;
					const colList = common.map((c) => `"${c}"`).join(', ');
					db.exec(`INSERT INTO main."${table}" (${colList}) SELECT ${colList} FROM bak."${table}"`);
				}
				if (mainTables.has('items_fts')) {
					db.exec(`INSERT INTO main.items_fts(items_fts) VALUES('rebuild')`);
				}
			})();
		} finally {
			try {
				db.exec('DETACH DATABASE bak');
			} catch {
				// Ignorar si ya se desvinculó.
			}
			if (fk) db.pragma('foreign_keys = ON');
		}

		let docs_restored = false;
		const docsSnap = docsPathFor(file);
		if (docsDir && fs.existsSync(docsSnap)) {
			fs.rmSync(docsDir, { recursive: true, force: true });
			fs.cpSync(docsSnap, docsDir, { recursive: true });
			docs_restored = true;
		}

		// Al final, para no borrar la copia que se estaba restaurando.
		pruneBackups(backupsDir, keep, clean);
		return { ok: true, restored: clean, preventive_backup: preventive, docs_restored };
	}

	function exportJson() {
		return {
			exported_at: new Date().toISOString(),
			version,
			settings: repo.getSettings(),
			pocs: repo.listPocs(),
			items: all('SELECT * FROM items ORDER BY id'),
			contacts: all('SELECT * FROM poc_admins ORDER BY id'),
			blockers: all('SELECT * FROM poc_blockers ORDER BY id'),
			plans: all('SELECT * FROM poc_plans ORDER BY poc_id'),
			plan_events: all('SELECT * FROM poc_plan_events ORDER BY poc_id, sort_order, id'),
			plan_prereqs: all('SELECT * FROM poc_plan_prereqs ORDER BY poc_id, sort_order, id'),
			plan_kpis: all('SELECT * FROM poc_plan_kpis ORDER BY poc_id, sort_order, id'),
			accounts: repo.listAccounts(),
			activity: all('SELECT * FROM activity ORDER BY occurred_at DESC, id DESC'),
		};
	}

	function exportMarkdown() {
		const t = today();
		const pocs = repo.listPocs();
		const items = all("SELECT * FROM items WHERE deleted_at IS NULL ORDER BY (state = 'done'), due_date IS NULL, due_date, sort_order, id");
		const blockers = all('SELECT * FROM poc_blockers WHERE resolved_at IS NULL ORDER BY created_at ASC');
		const lines = [`# Notes Desk — Exportación (${t})`, ''];

		const renderItems = (list, heading) => {
			if (!list.length) return;
			lines.push(`## ${heading}`, '');
			for (const i of list) {
				const mark = i.state === 'done' ? 'x' : ' ';
				const meta = [i.company, i.contact, i.due_date ? `fecha ${i.due_date}` : null, i.state === 'waiting' ? 'esperando' : null]
					.filter(Boolean)
					.join(' · ');
				lines.push(`- [${mark}] ${i.title}${meta ? ` (${meta})` : ''}`);
				if (i.notes) lines.push(`  > ${i.notes.replace(/\n+/g, ' ')}`);
			}
			lines.push('');
		};

		const pocList = pocs.filter((p) => p.kind === 'poc');
		if (pocList.length) {
			lines.push('## PoCs', '');
			for (const p of pocList) {
				const meta = [p.company, p.status, p.owner ? `owner ${p.owner}` : null, p.start_date ? `inicio ${p.start_date}` : null, p.target_end_date ? `fin previsto ${p.target_end_date}` : null]
					.filter(Boolean)
					.join(' · ');
				lines.push(`### ${p.name}${meta ? ` — ${meta}` : ''}`, '');
				const pBlockers = blockers.filter((b) => b.poc_id === p.id);
				if (pBlockers.length) {
					lines.push('**Bloqueos activos**');
					for (const b of pBlockers) lines.push(`- ${b.title} (${b.owner_kind})`);
					lines.push('');
				}
				if (p.has_plan) {
					lines.push(`Plan PoC Planner: Prerrequisitos ${p.plan_prereqs_done}/${p.plan_prereqs_total} · KPIs ${p.plan_kpis_pass}/${p.plan_kpis_total}`, '');
				}
				if (p.notes) lines.push(p.notes, '');
				const pItems = items.filter((i) => i.poc_id === p.id && !i.parent_id);
				for (const i of pItems) {
					lines.push(`- [${i.state === 'done' ? 'x' : ' '}] ${i.title}${i.due_date ? ` (${i.due_date})` : ''}`);
				}
				if (pItems.length) lines.push('');
			}
		}

		const rfpList = pocs.filter((p) => p.kind === 'rfp');
		if (rfpList.length) {
			lines.push('## RFPs', '');
			for (const p of rfpList) {
				const meta = [p.company, p.status, p.submission_deadline ? `entrega ${p.submission_deadline}` : null].filter(Boolean).join(' · ');
				lines.push(`### ${p.name}${meta ? ` — ${meta}` : ''}`, '');
				if (p.notes) lines.push(p.notes, '');
				const pItems = items.filter((i) => i.poc_id === p.id && !i.parent_id);
				for (const i of pItems) {
					lines.push(`- [${i.state === 'done' ? 'x' : ' '}] ${i.title}${i.due_date ? ` (${i.due_date})` : ''}`);
				}
				if (pItems.length) lines.push('');
			}
		}

		renderItems(items.filter((i) => i.category === 'followup' && !i.parent_id && i.state !== 'done'), 'Follow-ups abiertos');
		renderItems(items.filter((i) => i.category === 'task' && !i.parent_id && i.state !== 'done'), 'Tareas pendientes');

		return lines.join('\n').trim() + '\n';
	}

	return { list, createNow, restore, exportJson, exportMarkdown };
}
