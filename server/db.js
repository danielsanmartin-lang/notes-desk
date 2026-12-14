// Conexión SQLite (better-sqlite3), migraciones versionadas con PRAGMA user_version y backups diarios.

import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');
/** Copias de seguridad que se guardan: las diarias, las manuales y las previas a restaurar, todas juntas. */
export const BACKUP_KEEP = 5;
/** notes-desk-2026-10-26.db, notes-desk-2026-10-26-101500.db, notes-desk-2026-10-26-101500-2.db o pre-restore-…db */
export const BACKUP_FILE_RE = /^(?:notes-desk|pre-restore)-(\d{4}-\d{2}-\d{2})(?:-(\d{6})(?:-\d+)?)?\.db$/;

export function openDb(file) {
	if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
	const db = new Database(file);
	db.pragma('journal_mode = WAL');
	db.pragma('foreign_keys = ON');
	db.pragma('busy_timeout = 3000');
	migrate(db);
	return db;
}

export function migrate(db) {
	const current = db.pragma('user_version', { simple: true });
	const files = fs
		.readdirSync(MIGRATIONS_DIR)
		.filter((f) => /^\d+_.+\.sql$/.test(f))
		.sort();
	const pending = files.filter((f) => parseInt(f, 10) > current);
	if (!pending.length) return;
	// Sin claves foráneas mientras se migra (el PRAGMA no surte efecto dentro de una transacción): rehacer una
	// tabla (crear la nueva, copiar, borrar la vieja, renombrar) no debe borrar en cascada lo que cuelga de ella.
	// Al final de cada migración se comprueba que no ha roto ninguna referencia (las que ya estuvieran rotas en la
	// base, p. ej. historial de una tarea que ya no existe, no impiden migrar).
	const fk = db.pragma('foreign_keys', { simple: true });
	db.pragma('foreign_keys = OFF');
	try {
		const brokenBefore = db.pragma('foreign_key_check').length;
		for (const f of pending) {
			const version = parseInt(f, 10);
			const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8');
			db.transaction(() => {
				db.exec(sql);
				const broken = db.pragma('foreign_key_check');
				if (broken.length > brokenBefore) throw new Error(`Migración ${f}: deja ${broken.length - brokenBefore} referencias rotas (${broken.at(-1).table} → ${broken.at(-1).parent})`);
				db.pragma(`user_version = ${version}`);
			})();
		}
	} finally {
		if (fk) db.pragma('foreign_keys = ON');
	}
}

/** Copia una base (con lo que tenga en el WAL) a otra ruta, sin tocar la original. */
export async function copyDb(from, to) {
	const src = new Database(from, { readonly: true, fileMustExist: true });
	try {
		await src.backup(to);
	} finally {
		src.close();
	}
}

/**
 * Deja en dir las `keep` copias más recientes (por fecha de modificación) con su carpeta de documentos, y borra las
 * demás. Otros ficheros de la carpeta no se tocan. `except`: una copia que no se puede borrar (la que se restaura).
 * Devuelve los nombres borrados.
 */
export function pruneBackups(dir, keep = BACKUP_KEEP, except = null) {
	if (!fs.existsSync(dir)) return [];
	const files = fs
		.readdirSync(dir)
		.filter((f) => BACKUP_FILE_RE.test(f) && f !== except)
		.map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
		.sort((a, b) => b.t - a.t || b.f.localeCompare(a.f));
	const gone = files.slice(Math.max(0, keep - (except ? 1 : 0))).map((x) => x.f);
	for (const f of gone) {
		fs.rmSync(path.join(dir, f), { force: true });
		fs.rmSync(path.join(dir, f.replace(/\.db$/, '-documentos')), { recursive: true, force: true });
	}
	return gone;
}

/** Una copia por día en dir (base SQLite y, si existe, carpeta documentos), guardando las `keep` más recientes. */
export async function backupDaily(db, dir, today, keep = BACKUP_KEEP, docsDir = null) {
	fs.mkdirSync(dir, { recursive: true });
	const target = path.join(dir, `notes-desk-${today}.db`);
	if (!fs.existsSync(target)) await db.backup(target);
	if (docsDir && fs.existsSync(docsDir) && fs.readdirSync(docsDir).length > 0) {
		const docsTarget = path.join(dir, `notes-desk-${today}-documentos`);
		if (!fs.existsSync(docsTarget)) fs.cpSync(docsDir, docsTarget, { recursive: true });
	}
	pruneBackups(dir, keep);
	return target;
}
