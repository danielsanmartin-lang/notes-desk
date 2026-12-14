// Servidor sin ventanas para desarrollar la UI en el navegador: `npm run dev:web`
// (Vite en :5173 con proxy de /api a este servidor en :4100). Usa data/dev.db.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBackups } from './backup.js';
import { openDb } from './db.js';
import { createDocuments } from './documents.js';
import { startServer } from './index.js';
import { createReleases } from './releases.js';
import { createRepo } from './repo.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dbPath = process.env.NOTES_DESK_DB ?? path.join(root, 'data', 'dev.db');
const db = openDb(dbPath);
const repo = createRepo(db);
repo.housekeeping();

const docsDir = path.join(path.dirname(dbPath), 'documentos');
const backupsDir = path.join(path.dirname(dbPath), 'backups');
// Documentos de las PoCs y RFPs junto a la base (data/documentos en desarrollo). Aquí, quitar uno lo borra.
const documents = createDocuments(docsDir, { kindOf: (id) => repo.pocKind(id) });
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const backups = createBackups({ db, backupsDir, docsDir, repo, today: repo.today, version });

const { port } = await startServer({
	repo,
	documents,
	releases: createReleases(),
	backups,
	port: Number(process.env.PORT ?? 4100),
	meta: { dbPath, backupsDir, version, dev: true },
});
console.log(`Notes Desk API en http://127.0.0.1:${port} · DB ${dbPath}`);
