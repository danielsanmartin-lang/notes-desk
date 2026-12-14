// Lector puro de archivos .xlsx generados por PoC Planner (sin dependencias externas).
// Descomprime el ZIP (store / deflate) con node:zlib y extrae las hojas Resumen, Calendario, Prerrequisitos y KPIs.

import zlib from 'node:zlib';
import { HttpError } from './repo.js';

const fold = (s) =>
	String(s ?? '')
		.normalize('NFD')
		.replace(/\p{Diacritic}/gu, '')
		.toLowerCase()
		.trim();

const decodeXml = (s) =>
	String(s ?? '').replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (m, code) => {
		if (code === 'amp') return '&';
		if (code === 'lt') return '<';
		if (code === 'gt') return '>';
		if (code === 'quot') return '"';
		if (code === 'apos') return "'";
		if (code.startsWith('#x')) return String.fromCodePoint(parseInt(code.slice(2), 16));
		if (code.startsWith('#')) return String.fromCodePoint(parseInt(code.slice(1), 10));
		return m;
	});

const cleanCell = (v) => {
	if (v == null) return null;
	const s = String(v).replace(/\s+/g, ' ').trim();
	return !s || s === '—' || s === '-' ? null : s;
};

/** Convierte un número de serie de Excel (base 1899-12-30) a 'YYYY-MM-DD'. */
export function excelSerialToDate(raw) {
	const s = String(raw ?? '').trim();
	if (!/^\d+(\.\d+)?$/.test(s)) return null;
	const n = Number(s);
	if (n < 40000 || n > 65000) return null;
	return new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000).toISOString().slice(0, 10);
}

/** Extrae 'YYYY-MM-DD' desde un número de serie de Excel, ISO o texto con DD/MM/YYYY. */
export function parsePlanDate(raw) {
	if (raw == null) return null;
	const serial = excelSerialToDate(raw);
	if (serial) return serial;
	const s = String(raw).trim();
	if (!s) return null;
	const iso = s.match(/\b(\d{4}-\d{2}-\d{2})\b/);
	if (iso) return iso[1];
	const dmy = s.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
	if (dmy) {
		const [, d, m, y] = dmy;
		return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
	}
	return null;
}

/** Descomprime las entradas de un archivo .xlsx (ZIP) en un Map<ruta, Buffer>. */
export function unzipXlsx(buf) {
	if (!Buffer.isBuffer(buf) || buf.length < 22) throw new HttpError(400, 'El archivo no es un .xlsx válido');
	let eocd = -1;
	const minOffset = Math.max(0, buf.length - 65557);
	for (let i = buf.length - 22; i >= minOffset; i--) {
		if (buf.readUInt32LE(i) === 0x06054b50) {
			eocd = i;
			break;
		}
	}
	if (eocd === -1) throw new HttpError(400, 'El archivo no es un .xlsx válido');

	const totalEntries = buf.readUInt16LE(eocd + 10);
	const cdOffset = buf.readUInt32LE(eocd + 16);
	if (cdOffset >= buf.length) throw new HttpError(400, 'El archivo .xlsx está corrupto');

	const files = new Map();
	let pos = cdOffset;
	for (let i = 0; i < totalEntries && pos + 46 <= buf.length; i++) {
		if (buf.readUInt32LE(pos) !== 0x02014b50) break;
		const method = buf.readUInt16LE(pos + 10);
		const compSize = buf.readUInt32LE(pos + 20);
		const nameLen = buf.readUInt16LE(pos + 28);
		const extraLen = buf.readUInt16LE(pos + 30);
		const commentLen = buf.readUInt16LE(pos + 32);
		const localOffset = buf.readUInt32LE(pos + 42);
		const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
		pos += 46 + nameLen + extraLen + commentLen;

		if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) {
			throw new HttpError(400, 'El archivo .xlsx está dañado');
		}
		const localNameLen = buf.readUInt16LE(localOffset + 26);
		const localExtraLen = buf.readUInt16LE(localOffset + 28);
		const dataStart = localOffset + 30 + localNameLen + localExtraLen;
		const compressed = buf.subarray(dataStart, dataStart + compSize);
		if (dataStart + compSize > buf.length) throw new HttpError(400, 'El archivo .xlsx está incompleto');

		if (method === 0) files.set(name, compressed);
		else if (method === 8) {
			try {
				files.set(name, zlib.inflateRawSync(compressed));
			} catch {
				throw new HttpError(400, 'No se pudo descomprimir el archivo .xlsx');
			}
		}
	}
	return files;
}

const attr = (tag, name) => {
	const m = tag.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*"([^"]*)"`));
	return m ? decodeXml(m[1]) : null;
};

const colIndex = (letters) => {
	let n = 0;
	for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
	return n - 1;
};

function parseSharedStrings(xml) {
	if (!xml) return [];
	const out = [];
	const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
	let m;
	while ((m = siRe.exec(xml))) {
		let txt = '';
		const tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
		let tm;
		while ((tm = tRe.exec(m[1]))) txt += decodeXml(tm[1]);
		out.push(txt);
	}
	return out;
}

function parseSheetRows(xml, shared) {
	const rows = [];
	const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
	let rm;
	while ((rm = rowRe.exec(xml))) {
		const cells = [];
		const cellRe = /<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/g;
		let cm;
		while ((cm = cellRe.exec(rm[1]))) {
			const attrs = cm[1];
			const inner = cm[2] ?? '';
			const ref = attr(attrs, 'r');
			if (!ref) continue;
			const colMatch = ref.match(/^([A-Z]+)/);
			if (!colMatch) continue;
			const idx = colIndex(colMatch[1]);
			const type = attr(attrs, 't');

			let val = '';
			if (type === 'inlineStr') {
				const tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
				let tm;
				while ((tm = tRe.exec(inner))) val += decodeXml(tm[1]);
			} else {
				const vm = inner.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/);
				if (vm) {
					const raw = decodeXml(vm[1]);
					if (type === 's') val = shared[Number(raw)] ?? '';
					else if (type === 'b') val = raw === '1' ? 'TRUE' : 'FALSE';
					else val = raw;
				}
			}
			cells[idx] = val;
		}
		if (cells.some((c) => c != null && String(c).trim() !== '')) rows.push(cells);
	}
	return rows;
}

const mapKpiResult = (raw) => {
	const v = fold(raw);
	if (!v) return 'pending';
	if (/^(correcto|ok|cumplido|pass|si)$/.test(v)) return 'pass';
	if (/^(incidencia|fallo|error|ko|no)$/.test(v)) return 'issue';
	if (/^(n\/a|na|no aplica)$/.test(v)) return 'na';
	return 'pending';
};

const mapPrereqStatus = (raw) => (/^(hecho|ok|completado|listo|done|si)$/.test(fold(raw)) ? 'done' : 'pending');

function parseSummary(rows) {
	const title = cleanCell(rows[0]?.[0]);
	const subtitle = cleanCell(rows[1]?.[0]);
	const summary = { key_dates: [], objectives: [], scope: [] };
	let section = null;

	for (let i = 2; i < rows.length; i++) {
		const a = cleanCell(rows[i]?.[0]);
		const b = cleanCell(rows[i]?.[1]);
		if (a && !b) {
			const fa = fold(a);
			if (fa.includes('fechas clave')) section = 'key_dates';
			else if (fa.includes('objetivos')) section = 'objectives';
			else if (fa.includes('alcance')) section = 'scope';
			else if (fa.includes('leyenda') || fa.includes('secciones')) section = null;
			continue;
		}
		if (section && a && b) summary[section].push({ label: a, value: b });
	}

	const pickDate = (match) => {
		const hit = summary.key_dates.find((x) => match(fold(x.label)));
		return hit ? parsePlanDate(hit.value) : null;
	};
	const kickoff_date = pickDate((l) => l.includes('kick'));
	const start_date = pickDate((l) => l.includes('inicio oficial')) ?? pickDate((l) => l.includes('inicio'));
	const tests_end_date = pickDate((l) => l.includes('fin de las pruebas'));
	const end_date = pickDate((l) => l.includes('fin oficial')) ?? tests_end_date;

	return { title, subtitle, kickoff_date, start_date, tests_end_date, end_date, summary };
}

function parseCalendar(rows) {
	const headIdx = rows.findIndex((r) => fold(r[0]) === 'fecha' && fold(r[3]) === 'actividad');
	if (headIdx === -1) return [];
	const events = [];
	let phaseTitle = null;

	for (let i = headIdx + 1; i < rows.length; i++) {
		const r = rows[i];
		const a = cleanCell(r[0]);
		const d = cleanCell(r[3]);
		if (a && !d && !parsePlanDate(a)) {
			phaseTitle = a;
			continue;
		}
		if (!d) continue;
		events.push({
			date: parsePlanDate(r[0]),
			day_label: cleanCell(r[1]),
			phase: cleanCell(r[2]),
			phase_title: phaseTitle,
			title: d,
			kind: cleanCell(r[4]) ?? 'Tarea',
			detail: cleanCell(r[5]),
			owner: cleanCell(r[6]),
			modality: cleanCell(r[7]),
			duration: cleanCell(r[8]),
			expected: cleanCell(r[9]),
		});
	}
	return events;
}

function parsePrereqs(rows) {
	const headIdx = rows.findIndex((r) => fold(r[1]).includes('prerrequisito'));
	if (headIdx === -1) return [];
	const prereqs = [];
	for (let i = headIdx + 1; i < rows.length; i++) {
		const r = rows[i];
		const title = cleanCell(r[1]);
		if (!title) continue;
		const num = Number(r[0]);
		prereqs.push({
			num: Number.isInteger(num) && num > 0 ? num : null,
			title,
			client_action: cleanCell(r[2]),
			vendor_action: cleanCell(r[3]),
			due_date: parsePlanDate(r[4]),
			lead_time: cleanCell(r[5]),
			status: mapPrereqStatus(r[6]),
		});
	}
	return prereqs;
}

function parseKpis(rows) {
	const headIdx = rows.findIndex((r) => fold(r[0]).includes('categor') && fold(r[1]) === 'kpi');
	if (headIdx === -1) return [];
	const kpis = [];
	for (let i = headIdx + 1; i < rows.length; i++) {
		const r = rows[i];
		const category = cleanCell(r[0]);
		const name = cleanCell(r[1]);
		if (!category || !name) continue;
		if (fold(name).startsWith('comprobaciones')) continue;
		kpis.push({
			category,
			name,
			how_to_verify: cleanCell(r[2]),
			criteria: cleanCell(r[3]),
			result: mapKpiResult(r[4]),
			comments: cleanCell(r[5]),
		});
	}
	return kpis;
}

/** Parsea el Buffer de un .xlsx de PoC Planner y devuelve su estructura normalizada. */
export function parsePocPlanXlsx(buf) {
	const files = unzipXlsx(buf);
	const wbBuf = files.get('xl/workbook.xml');
	const relsBuf = files.get('xl/_rels/workbook.xml.rels');
	if (!wbBuf || !relsBuf) throw new HttpError(400, 'El archivo no es un libro .xlsx válido');

	const relMap = new Map();
	const relRe = /<Relationship\b([^>]+)\/?>/g;
	let rm;
	const relsXml = relsBuf.toString('utf8');
	while ((rm = relRe.exec(relsXml))) {
		const id = attr(rm[1], 'Id');
		const target = attr(rm[1], 'Target');
		if (id && target) {
			const clean = target.replace(/^\/+/, '');
			relMap.set(id, clean.startsWith('xl/') ? clean : `xl/${clean}`);
		}
	}

	const shared = parseSharedStrings(files.get('xl/sharedStrings.xml')?.toString('utf8'));
	const sheets = new Map();
	const sheetRe = /<sheet\b([^>]+)\/?>/g;
	let sm;
	const wbXml = wbBuf.toString('utf8');
	while ((sm = sheetRe.exec(wbXml))) {
		const name = attr(sm[1], 'name');
		const rid = attr(sm[1], 'r:id');
		const target = rid && relMap.get(rid);
		const xml = target && files.get(target)?.toString('utf8');
		if (name && xml) sheets.set(fold(name), parseSheetRows(xml, shared));
	}

	const findSheet = (pred) => {
		for (const [name, rows] of sheets) if (pred(name)) return rows;
		return null;
	};
	const resumenRows = findSheet((n) => n === 'resumen');
	const calRows = findSheet((n) => n === 'calendario');
	const prereqRows = findSheet((n) => n === 'prerrequisitos');
	const kpiRows = findSheet((n) => n.startsWith('kpi') || n.includes('criterios'));

	if (!resumenRows && !calRows && !prereqRows && !kpiRows) {
		throw new HttpError(400, 'Este archivo no parece un plan de PoC Planner (.xlsx)');
	}

	const summary = resumenRows
		? parseSummary(resumenRows)
		: { title: null, subtitle: null, kickoff_date: null, start_date: null, tests_end_date: null, end_date: null, summary: { key_dates: [], objectives: [], scope: [] } };

	return {
		...summary,
		events: calRows ? parseCalendar(calRows) : [],
		prereqs: prereqRows ? parsePrereqs(prereqRows) : [],
		kpis: kpiRows ? parseKpis(kpiRows) : [],
	};
}
