// Bloqueos y dependencias de una PoC: quién frena la prueba (cliente, ingeniería, partner o yo),
// desde cuándo y cuándo se resuelve. Cada apertura y cierre queda en la bitácora de la PoC.

export const BLOCKER_OWNERS = ['client', 'engineering', 'partner', 'me'];

export const BLOCKER_OWNER_LABEL = {
	client: 'Cliente',
	engineering: 'Ingeniería / Producto',
	partner: 'Partner',
	me: 'Yo',
};

const emptyToNull = (v) => {
	if (v == null) return null;
	const s = String(v).trim();
	return s === '' ? null : s;
};

export function createBlockers({ db, requirePoc, logActivity, updateRow, ts, bad, notFound }) {
	const get = (sql, params = {}) => db.prepare(sql).get(params);
	const all = (sql, params = {}) => db.prepare(sql).all(params);
	const run = (sql, params = {}) => db.prepare(sql).run(params);

	const requireBlocker = (id) => {
		const row = get('SELECT * FROM poc_blockers WHERE id = @id', { id });
		if (!row) throw notFound('El bloqueo');
		return row;
	};

	function list(pocId) {
		return all(
			`SELECT * FROM poc_blockers
			 WHERE poc_id = @poc
			 ORDER BY (resolved_at IS NOT NULL),
			          CASE WHEN resolved_at IS NULL THEN created_at END ASC,
			          resolved_at DESC,
			          id DESC`,
			{ poc: pocId },
		);
	}

	function add(pocId, data) {
		requirePoc(pocId);
		const title = String(data?.title ?? '').trim();
		if (!title) throw bad('Falta el motivo del bloqueo');
		const owner_kind = data?.owner_kind ?? 'client';
		if (!BLOCKER_OWNERS.includes(owner_kind)) throw bad('Responsable del bloqueo no válido');
		const notes = emptyToNull(data?.notes);
		const now = ts();
		const id = db.transaction(() => {
			const rowId = Number(
				run(
					`INSERT INTO poc_blockers (poc_id, title, owner_kind, notes, created_at)
					 VALUES (@poc_id, @title, @owner_kind, @notes, @created_at)`,
					{ poc_id: pocId, title: title.slice(0, 200), owner_kind, notes, created_at: now },
				).lastInsertRowid,
			);
			logActivity({
				poc_id: pocId,
				kind: 'blocked',
				body: `${title.slice(0, 200)} (${BLOCKER_OWNER_LABEL[owner_kind]})`,
				at: now,
			});
			updateRow('pocs', pocId, { updated_at: now });
			return rowId;
		})();
		return requireBlocker(id);
	}

	function update(id, data) {
		const b = requireBlocker(id);
		const fields = {};
		if ('title' in (data ?? {})) {
			const title = String(data.title ?? '').trim();
			if (!title) throw bad('Falta el motivo del bloqueo');
			fields.title = title.slice(0, 200);
		}
		if ('owner_kind' in (data ?? {})) {
			if (!BLOCKER_OWNERS.includes(data.owner_kind)) throw bad('Responsable del bloqueo no válido');
			fields.owner_kind = data.owner_kind;
		}
		if ('notes' in (data ?? {})) fields.notes = emptyToNull(data.notes);
		if (Object.keys(fields).length) {
			db.transaction(() => {
				updateRow('poc_blockers', id, fields);
				updateRow('pocs', b.poc_id, { updated_at: ts() });
			})();
		}
		return requireBlocker(id);
	}

	function resolve(id, { resolved = true, note = null } = {}) {
		const b = requireBlocker(id);
		const now = ts();
		const cleanNote = emptyToNull(note);
		db.transaction(() => {
			updateRow('poc_blockers', id, { resolved_at: resolved ? now : null });
			logActivity({
				poc_id: b.poc_id,
				kind: resolved ? 'unblocked' : 'blocked',
				body: cleanNote ? `${b.title} — ${cleanNote}` : b.title,
				at: now,
			});
			updateRow('pocs', b.poc_id, { updated_at: now });
		})();
		return requireBlocker(id);
	}

	function remove(id) {
		const b = requireBlocker(id);
		db.transaction(() => {
			run('DELETE FROM poc_blockers WHERE id = @id', { id });
			updateRow('pocs', b.poc_id, { updated_at: ts() });
		})();
	}

	return { list, add, update, resolve, remove };
}
