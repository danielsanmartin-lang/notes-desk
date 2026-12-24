import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { copyDb, migrate, openDb } from '../server/db.js';
import { mapDeal, searchDeals } from '../server/hubspot.js';
import { createRepo } from '../server/repo.js';
import { boardGroup } from '../shared/pocs.js';

let clock;
let repo;
const at = (s) => {
	clock = new Date(s);
};

/** Deshace la 011 (columnas de RFP y la vista que las usa) para volver a pasar migraciones anteriores. */
function undoRfps(db) {
	db.exec('DROP VIEW v_week_log');
	for (const c of ['kind', 'submission_deadline', 'questions_deadline', 'award_date', 'submitted_at', 'portal_url', 'tender_ref', 'close_reason']) {
		db.exec(`ALTER TABLE pocs DROP COLUMN ${c}`);
	}
}

beforeEach(() => {
	at('2026-10-26T10:00:00');
	repo = createRepo(openDb(':memory:'), { now: () => clock });
});

test('flujo de follow-up: toque → espera → respuesta → completado', () => {
	const fup = repo.createItem({ category: 'followup', title: 'Empresa 2: preguntas de la PoC', company: 'Empresa 2', contact: 'Nombre 2' });
	assert.equal(fup.state, 'todo');

	const { item: waiting } = repo.touchItem(fup.id, { channel: 'email', body: 'Contestadas sus preguntas' });
	assert.equal(waiting.state, 'waiting');
	assert.equal(waiting.touch_count, 1);
	assert.equal(waiting.waiting_since, '2026-10-26T10:00:00');
	assert.equal(waiting.due_date, '2026-10-29'); // +3 días por defecto
	assert.equal(waiting.channel, 'email');

	at('2026-10-29T09:00:00');
	const { item: again } = repo.touchItem(fup.id, { next_date: '2026-11-03' });
	assert.equal(again.touch_count, 2);
	assert.equal(again.waiting_since, '2026-10-26T10:00:00', 'la espera cuenta desde el primer toque sin respuesta');
	assert.equal(again.due_date, '2026-11-03');

	const { item: replied } = repo.replyItem(fup.id, { body: 'Nos pasan slots' });
	assert.equal(replied.state, 'todo');
	assert.equal(replied.waiting_since, null);
	assert.equal(replied.due_date, '2026-10-29');

	const done = repo.completeItem(fup.id);
	assert.equal(done.state, 'done');
	const kinds = repo.getItem(fup.id).activity.map((a) => a.kind);
	assert.deepEqual(kinds, ['done', 'reply', 'touch', 'touch', 'created']);
});

test('el siguiente follow-up por defecto salta el fin de semana', () => {
	at('2026-10-29T10:00:00'); // jueves + 3 = domingo → lunes
	const fup = repo.createItem({ category: 'followup', title: 'Empresa 14' });
	assert.equal(repo.touchItem(fup.id, {}).item.due_date, '2026-11-02');
});

test('deshacer un toque restaura el estado anterior', () => {
	const fup = repo.createItem({ category: 'followup', title: 'Empresa 3', due_date: '2026-10-26' });
	const { activity_id } = repo.touchItem(fup.id, { channel: 'call' });
	const restored = repo.deleteActivity(activity_id);
	assert.equal(restored.state, 'todo');
	assert.equal(restored.touch_count, 0);
	assert.equal(restored.due_date, '2026-10-26');
	assert.equal(restored.channel, null);

	const { activity_id: replyId } = repo.replyItem(fup.id, { complete: true });
	assert.equal(repo.getItem(fup.id).item.state, 'done');
	repo.deleteActivity(replyId);
	const back = repo.getItem(fup.id);
	assert.equal(back.item.state, 'todo');
	assert.ok(!back.activity.some((a) => a.kind === 'done' || a.kind === 'reply'));
});

test('reabrir una tarea completada vuelve a su estado y limpia la bitácora', () => {
	const fup = repo.createItem({ category: 'followup', title: 'CCN' });
	repo.touchItem(fup.id, {});
	repo.completeItem(fup.id);
	const reopened = repo.reopenItem(fup.id);
	assert.equal(reopened.state, 'waiting');
	assert.equal(reopened.completed_at, null);
	assert.ok(!repo.getItem(fup.id).activity.some((a) => a.kind === 'done'));
});

test('vistas Hoy, Próximos, Follow-ups y Tareas', () => {
	const overdue = repo.createItem({ category: 'followup', title: 'Vencido', due_date: '2026-10-20' });
	repo.createItem({ category: 'task', title: 'Hoy', due_date: '2026-10-26' });
	repo.createItem({ category: 'task', title: 'Destacada', flagged: true });
	repo.createItem({ category: 'task', title: 'Viernes', due_date: '2026-10-30' });
	repo.createItem({ category: 'task', title: 'Lejana', due_date: '2026-12-01' });

	assert.deepEqual(repo.listItems('today').items.map((i) => i.title), ['Vencido', 'Hoy', 'Destacada']);
	assert.deepEqual(repo.listItems('upcoming').items.map((i) => i.title), ['Viernes']);
	assert.deepEqual(repo.listItems('followups').items.map((i) => i.title), ['Vencido']);
	assert.equal(repo.listItems('tasks').items.length, 4);

	repo.completeItem(overdue.id);
	assert.deepEqual(repo.listItems('followups').done.map((i) => i.title), ['Vencido']);
	assert.deepEqual(repo.listItems('today').done.map((i) => i.title), ['Vencido']);

	const c = repo.counts();
	assert.equal(c.today, 2);
	assert.equal(c.upcoming, 1);
	assert.equal(c.tasks, 4);
});

test('PoCs: plantilla, progreso, pausa hasta Q1 y reanudación automática', () => {
	const poc = repo.createPoc({ name: 'Empresa 12', company: 'Empresa 13', country: 'ar' }, { useTemplate: true });
	assert.equal(poc.country, 'AR');
	assert.equal(poc.total, 3);
	const first = repo.listItems('poc', { pocId: poc.id }).items[0];
	repo.updateItem(first.id, { due_date: '2026-10-26' });
	repo.completeItem(repo.listItems('poc', { pocId: poc.id }).items[1].id);
	assert.equal(repo.getPoc(poc.id).poc.done, 1);
	assert.equal(repo.listItems('today').items.length, 1);

	repo.setPocStatus(poc.id, { status: 'paused', paused_until: '2027-01-11', body: 'No hacen PoC hasta Q1' });
	assert.equal(repo.listItems('today').items.length, 0, 'una PoC pausada no aparece en Hoy');

	at('2027-01-11T08:00:00');
	assert.equal(repo.housekeeping(), 1);
	assert.equal(repo.getPoc(poc.id).poc.status, 'active');
	const kinds = repo.getPoc(poc.id).activity.map((a) => a.kind);
	assert.ok(kinds.includes('paused') && kinds.includes('resumed') && kinds.includes('done'));

	// «Pausar» sin fecha: sigue en pausa hasta que se reactive a mano.
	repo.setPocStatus(poc.id, { status: 'paused' });
	at('2027-06-01T08:00:00');
	assert.equal(repo.housekeeping(), 0);
	assert.equal(repo.getPoc(poc.id).poc.status, 'paused');
	assert.equal(repo.getPoc(poc.id).poc.paused_until, null);
});

test('PoC finalizada: sigue en curso con sus tareas, sin aviso de inactividad, y luego se gana o se pierde', () => {
	const poc = repo.createPoc({ name: 'Empresa 32', company: 'Empresa 32', country: 'ES', start_date: '2026-10-01' });
	const task = repo.createItem({ category: 'poc', poc_id: poc.id, title: 'Llamar para saber si siguen', due_date: '2026-10-26' });

	at('2026-10-30T10:00:00');
	let p = repo.setPocStatus(poc.id, { status: 'finished' });
	assert.equal(p.status, 'finished');
	assert.equal(p.finished_at, '2026-10-30T10:00:00');
	assert.equal(p.closed_at, null);
	assert.deepEqual(repo.listItems('today').items.map((i) => i.id), [task.id], 'sus tareas siguen en Inicio');
	assert.equal(repo.getPoc(poc.id).poc.next.id, task.id);

	// Meses sin moverse: no sale en «PoCs sin movimiento».
	at('2027-01-20T10:00:00');
	assert.deepEqual(repo.stalePocs(), []);
	const iberia = repo.stats(12).regions.find((r) => r.region === 'iberia');
	assert.equal(iberia.finished, 1);
	assert.equal(iberia.active, 0);
	assert.equal(iberia.avg_days, 29, 'del 1 al 30 de octubre');
	assert.equal(iberia.ended, 1);

	// Volver a marcarla finalizada no cambia la fecha; ganarla la conserva.
	repo.setPocStatus(poc.id, { status: 'finished' });
	assert.equal(repo.getPoc(poc.id).poc.finished_at, '2026-10-30T10:00:00');
	p = repo.setPocStatus(poc.id, { status: 'won', body: 'Firman en enero' });
	assert.equal(p.status, 'won');
	assert.equal(p.finished_at, '2026-10-30T10:00:00');
	assert.equal(p.closed_at, '2027-01-20T10:00:00');
	assert.deepEqual(
		repo.getPoc(poc.id).activity.filter((a) => a.poc_id === poc.id && a.kind !== 'created').map((a) => a.kind),
		['won', 'finished'],
	);

	// Reactivarla borra la fecha de fin.
	assert.equal(repo.setPocStatus(poc.id, { status: 'active' }).finished_at, null);

	// Las RFPs no tienen este estado.
	const rfp = repo.createPoc({ name: 'Licitación', kind: 'rfp' });
	assert.throws(() => repo.setPocStatus(rfp.id, { status: 'finished' }), /no válido para una RFP/);
});

test('fecha de fin de una PoC: se corrige a mano, con su historial, y solo si ya terminó', () => {
	const poc = repo.createPoc({ name: 'Empresa 33', company: 'Empresa 33', country: 'ES', start_date: '2026-09-01' });
	assert.throws(() => repo.updatePoc(poc.id, { finished_at: '2026-10-01' }), /ya ha terminado/);

	at('2026-10-30T10:00:00');
	repo.setPocStatus(poc.id, { status: 'finished' });
	let p = repo.updatePoc(poc.id, { finished_at: '2026-10-20' });
	assert.equal(p.finished_at, '2026-10-20T10:00:00', 'conserva la hora');
	const ev = repo.getPoc(poc.id).activity.find((a) => a.kind === 'finished');
	assert.equal(ev.occurred_at, '2026-10-20T10:00:00', 'el historial se mueve con ella');
	assert.equal(repo.stats(12).regions.find((r) => r.region === 'iberia').avg_days, 49, 'del 1 de septiembre al 20 de octubre');

	assert.throws(() => repo.updatePoc(poc.id, { finished_at: '2026-10-31' }), /futura/);
	assert.throws(() => repo.updatePoc(poc.id, { finished_at: '2026-08-31' }), /antes de su fecha de inicio/);
	assert.throws(() => repo.updatePoc(poc.id, { finished_at: '' }), /no válida/);

	// Ganada directamente, sin pasar por finalizada: la fecha de fin se puede fijar igualmente.
	const other = repo.createPoc({ name: 'Otra', country: 'ES', start_date: '2026-10-01' });
	at('2026-10-30T12:00:00');
	repo.setPocStatus(other.id, { status: 'won' });
	p = repo.updatePoc(other.id, { finished_at: '2026-10-15' });
	assert.equal(p.finished_at, '2026-10-15T12:00:00');
	assert.equal(p.closed_at, '2026-10-30T12:00:00', 'la fecha de la decisión no cambia');
});

test('duración media por región: hasta que se finalizó la prueba o, sin pasar por finalizada, hasta su cierre', () => {
	// Iberia: finalizada el día 20 y ganada un mes después (cuenta hasta el 20) y otra perdida directamente el día 11.
	const a = repo.createPoc({ name: 'Empresa 25', country: 'ES', start_date: '2026-10-01' });
	const b = repo.createPoc({ name: 'Repsol', country: 'PT', start_date: '2026-10-01' });
	const c = repo.createPoc({ name: 'Empresa 8', country: 'PE', start_date: '2026-10-01' }); // activa: no cuenta
	at('2026-10-11T10:00:00');
	repo.setPocStatus(b.id, { status: 'lost' });
	at('2026-10-21T10:00:00');
	repo.setPocStatus(a.id, { status: 'finished' });
	at('2026-11-21T10:00:00');
	repo.setPocStatus(a.id, { status: 'won' });
	const regions = Object.fromEntries(repo.stats(12).regions.map((r) => [r.region, r]));
	assert.equal(regions.iberia.avg_days, 15); // (20 + 10) / 2
	assert.equal(regions.iberia.ended, 2);
	assert.equal(regions.latam.avg_days, null);
	assert.equal(regions.latam.ended, 0);
	assert.equal(regions.latam.active, 1);
	assert.ok(c);
});

test('migración 012: rehacer la tabla de PoCs no borra sus tareas, contactos ni historial', () => {
	const db = openDb(':memory:');
	const r = createRepo(db, { now: () => clock });
	const poc = r.createPoc({ name: 'Empresa 25', company: 'Empresa 25', partner: 'Partner 4' });
	r.createItem({ category: 'poc', poc_id: poc.id, title: 'Kickoff' });
	r.addPocAdmin(poc.id, { name: 'Nombre 12', kind: 'main' });
	r.setPocStatus(poc.id, { status: 'paused' });
	const count = (t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
	const before = ['items', 'poc_admins', 'activity', 'pocs'].map(count);
	db.pragma('user_version = 11');
	migrate(db);
	assert.equal(db.pragma('user_version', { simple: true }), 19);
	assert.deepEqual(['items', 'poc_admins', 'activity', 'pocs'].map(count), before);
	assert.equal(db.pragma('foreign_keys', { simple: true }), 1, 'las claves foráneas vuelven a estar activas');
	assert.equal(r.getPoc(poc.id).poc.partner, 'Partner 4');
	assert.equal(r.getPoc(poc.id).poc.status, 'paused');
	// Y el borrado en cascada sigue funcionando sobre la tabla nueva.
	r.deletePoc(poc.id);
	assert.equal(count('items'), 0);
});

test('subtareas heredan categoría y PoC; mover una tarea a una PoC mueve sus subtareas', () => {
	const poc = repo.createPoc({ name: 'Empresa 1' });
	const task = repo.createItem({ category: 'task', title: 'Confirmar PoC' });
	const sub = repo.createItem({ parent_id: task.id, title: 'Escribir a Nombre 1' });
	assert.equal(sub.category, 'task');
	assert.throws(() => repo.createItem({ parent_id: sub.id, title: 'Nieta' }), /un nivel/);

	repo.updateItem(task.id, { poc_id: poc.id });
	const detail = repo.getItem(task.id);
	assert.equal(detail.item.category, 'poc');
	assert.equal(detail.subtasks[0].poc_id, poc.id);
	assert.equal(detail.item.sub_total, 1);
});

test('semana: completadas, toques y respuestas dentro de su ventana', () => {
	const a = repo.createItem({ category: 'followup', title: 'Empresa 2' });
	repo.touchItem(a.id, { channel: 'email' });
	const b = repo.createItem({ category: 'task', title: 'Empresa 10' });
	repo.completeItem(b.id);
	at('2026-11-02T10:00:00');
	repo.replyItem(a.id, {});

	const w44 = repo.getWeek('2026-W44');
	assert.deepEqual(w44.done.map((i) => i.title), ['Empresa 10']);
	assert.equal(w44.touches.length, 1);
	assert.equal(w44.replies.length, 0);
	assert.equal(repo.getWeek('2026-W45').replies.length, 1);
	const weeks = repo.listWeeks();
	assert.equal(weeks[0].week, '2026-W45');
	assert.equal(weeks[1].done, 1);
});

test('papelera, restaurar y vaciar', () => {
	const t = repo.createItem({ category: 'task', title: 'Borrar' });
	repo.createItem({ parent_id: t.id, title: 'Sub' });
	repo.deleteItem(t.id);
	assert.equal(repo.listItems('tasks').items.length, 0);
	assert.equal(repo.listItems('trash').items.length, 1, 'solo la madre, no sus subtareas');
	repo.restoreItem(t.id);
	assert.equal(repo.listItems('tasks').items.length, 1);
	repo.deleteItem(t.id);
	assert.equal(repo.emptyTrash(), 1);
	assert.equal(repo.counts().trash, 0);
});

test('búsqueda sin acentos y por prefijo; sugerencias de empresa y contacto', () => {
	repo.createItem({ category: 'followup', title: 'Llamar a Nombre 3', company: 'Empresa 13', contact: 'Nombre 3' });
	repo.createItem({ category: 'task', title: 'Pedir a Nombre 8 que reagende Empresa 19' });
	repo.createPoc({ name: 'Empresa 12' });
	assert.equal(repo.search('nombre 3').items.length, 1);
	assert.equal(repo.search('reag empr').items.length, 1);
	assert.equal(repo.search('empresa 12').pocs.length, 1);
	assert.deepEqual(repo.suggestions().contacts, [{ value: 'Nombre 3', company: 'Empresa 13' }]);
});

test('ajustes validados y con valores por defecto', () => {
	assert.equal(repo.getSettings().fup_days, 3);
	assert.equal(repo.setSettings({ fup_days: 5, open_at_login: true }).fup_days, 5);
	assert.throws(() => repo.setSettings({ fup_days: 0 }), /1 a 60/);
	assert.throws(() => repo.setSettings({ digest_time: '25:00' }), /Hora/);
	assert.deepEqual([repo.getSettings().appearance, repo.getSettings().theme], ['system', 'electric']);
	const s = repo.setSettings({ appearance: 'dark', theme: 'oceano' });
	assert.deepEqual([s.appearance, s.theme], ['dark', 'oceano']);
	assert.throws(() => repo.setSettings({ appearance: 'sepia' }), /Aspecto/);
	assert.throws(() => repo.setSettings({ theme: 'rosa' }), /Tema/);
});

test('recordatorios pendientes', () => {
	const t = repo.createItem({ category: 'task', title: 'Llamar', remind_at: '2026-10-26T09:30' });
	assert.deepEqual(repo.dueReminders().map((i) => i.id), [t.id]);
	repo.markNotified(t.id);
	assert.equal(repo.dueReminders().length, 0);
	repo.updateItem(t.id, { remind_at: '2026-10-26T09:45' });
	assert.equal(repo.dueReminders().length, 1, 'cambiar la hora reactiva el aviso');
});

test('ficha de la PoC: owner, fecha de inicio y admins del cliente', () => {
	const poc = repo.createPoc({ name: 'Empresa 1', owner: 'Nombre 18', start_date: '2026-11-03' });
	assert.equal(poc.owner, 'Nombre 18');
	assert.equal(poc.start_date, '2026-11-03');
	assert.equal(poc.admin_count, 0);
	assert.throws(() => repo.updatePoc(poc.id, { start_date: '3 nov' }), /inicio/);

	const nombre1 = repo.addPocAdmin(poc.id, { name: 'Nombre 1 Apellido 1', email: 'Nombre1@Empresa1.example', role: 'CISO' });
	assert.equal(nombre1.email, 'nombre1@empresa1.example');
	repo.addPocAdmin(poc.id, { name: 'Nombre 14 Apellido 14' });
	assert.throws(() => repo.addPocAdmin(poc.id, { name: 'X', email: 'no-es-email' }), /email/);
	assert.throws(() => repo.addPocAdmin(poc.id, { email: 'a@b.co' }), /nombre/);

	const detail = repo.getPoc(poc.id);
	assert.equal(detail.poc.admin_count, 2);
	assert.deepEqual(detail.contacts.map((a) => a.name), ['Nombre 1 Apellido 1', 'Nombre 14 Apellido 14']);
	assert.equal(repo.updatePocAdmin(nombre1.id, { role: 'Responsable de seguridad' }).role, 'Responsable de seguridad');
	repo.deletePocAdmin(nombre1.id);
	assert.equal(repo.getPoc(poc.id).contacts.length, 1);

	assert.equal(repo.search('nombre 14').pocs.length, 1, 'se encuentra la PoC por sus admins');
	assert.equal(repo.search('nombre 18').pocs.length, 1, 'y por su owner');
	assert.deepEqual(repo.suggestions().owners, ['Nombre 18']);
	repo.deletePoc(poc.id);
	assert.equal(repo.search('nombre 14').pocs.length, 0, 'los admins se borran con la PoC');
});

test('Hoy incluye lo que no tiene fecha y te toca, también de PoCs activas', () => {
	const poc = repo.createPoc({ name: 'Empresa 1', company: 'Empresa 1' });
	const paused = repo.createPoc({ name: 'Empresa 12' });
	repo.createItem({ category: 'task', title: 'Sin fecha' });
	repo.createItem({ category: 'poc', poc_id: poc.id, title: 'Kickoff' });
	repo.createItem({ category: 'poc', poc_id: paused.id, title: 'De una PoC en pausa' });
	repo.setPocStatus(paused.id, { status: 'paused' });
	const waiting = repo.createItem({ category: 'followup', title: 'Esperando sin fecha' });
	repo.touchItem(waiting.id, { next_date: null });
	repo.createItem({ category: 'task', title: 'Con fecha', due_date: '2026-11-20' });
	repo.createItem({ category: 'task', title: 'Destacada sin fecha', flagged: true });

	const today = repo.listItems('today');
	assert.deepEqual(today.undated.map((i) => i.title), ['Kickoff', 'Sin fecha']);
	assert.equal(today.undated[0].poc_name, 'Empresa 1');
	assert.deepEqual(today.items.map((i) => i.title), ['Destacada sin fecha'], 'lo destacado sigue en su grupo');
	assert.equal(repo.counts().undated, 2);
});

test('lo que tiene fecha no sale en Inicio hasta ese día', () => {
	const fup = repo.createItem({ category: 'followup', title: 'FUP a Nombre 2', due_date: '2026-10-29' });
	repo.createItem({ category: 'task', title: 'Destacada para el jueves', due_date: '2026-10-29', flagged: true });
	const parent = repo.createItem({ category: 'followup', title: 'Empresa 17' });
	const sub = repo.createItem({ parent_id: parent.id, title: 'Okta', due_date: '2026-10-29' });
	const mixed = repo.createItem({ category: 'task', title: 'Revisar deals' });
	repo.createItem({ parent_id: mixed.id, title: 'Empresa 15', due_date: '2026-11-02' });
	repo.createItem({ parent_id: mixed.id, title: 'Empresa 1' });

	let today = repo.listItems('today');
	assert.deepEqual(today.items, [], 'ni lo destacado con fecha futura');
	assert.deepEqual(today.undated.map((i) => i.id), [mixed.id], 'la madre sale si alguna subtarea no tiene fecha');
	assert.equal(repo.counts().today, 0);

	at('2026-10-29T08:00:00');
	today = repo.listItems('today');
	assert.deepEqual(today.items.map((i) => i.id).sort(), [fup.id, sub.id, today.items.find((i) => i.flagged).id].sort());
	assert.ok(!today.undated.some((i) => i.id === parent.id));
});

test('cuentas: agrupa por empresa (o la de su PoC) sin distinguir mayúsculas ni acentos', () => {
	const poc = repo.createPoc({ name: 'Confirmación PoC', company: 'Empresa 1' });
	repo.addPocAdmin(poc.id, { name: 'Nombre 1', email: 'b@empresa1.example' });
	repo.createItem({ category: 'poc', poc_id: poc.id, title: 'Kickoff', contact: 'Nombre 1' });
	const fup = repo.createItem({ category: 'followup', title: 'Llamar', company: 'EMPRESA 1', contact: 'Nombre 15' });
	repo.createItem({ category: 'task', title: 'Precio', company: 'Empresa 9' });
	repo.touchItem(fup.id, { channel: 'call' });
	at('2026-10-28T10:00:00');
	repo.replyItem(fup.id, { body: 'Ok' });

	const list = repo.listAccounts();
	assert.deepEqual(list.map((a) => a.name).sort(), ['Empresa 1', 'Empresa 9']);
	const empresa1 = list.find((a) => a.name === 'Empresa 1');
	assert.equal(empresa1.followups + empresa1.poc_items, 2);
	assert.equal(empresa1.pocs.length, 1);

	const detail = repo.getAccount('empresa 1');
	assert.equal(detail.open.length, 2);
	assert.deepEqual(detail.contacts.map((c) => c.name).sort(), ['Nombre 1', 'Nombre 15']);
	assert.equal(detail.contacts.find((c) => c.name === 'Nombre 1').email, 'b@empresa1.example');
	assert.equal(detail.stats.avg_response_days, 2);
	assert.ok(detail.activity.some((a) => a.kind === 'reply'));
	assert.deepEqual(repo.search('empresa 9').accounts, ['Empresa 9']);
	assert.throws(() => repo.getAccount('nadie'), /no existe/);
});

test('historial de cuenta: entran las subtareas sin empresa propia y las tareas de sus PoCs', () => {
	const poc = repo.createPoc({ name: 'Empresa 1 PoC', company: 'Empresa 1' });
	const enPoc = repo.createItem({ category: 'poc', poc_id: poc.id, title: 'Kickoff' });
	const fup = repo.createItem({ category: 'followup', title: 'Perseguir', company: 'Empresa 1' });
	const sub = repo.createItem({ parent_id: fup.id, title: 'Hablar con compras' });
	repo.touchItem(sub.id, { channel: 'email' });
	repo.addNote({ item_id: enPoc.id, body: 'Kickoff hecho' });

	assert.equal(repo.getItem(sub.id).item.parent_company, 'Empresa 1');
	const detail = repo.getAccount('empresa 1');
	const toque = detail.activity.find((a) => a.kind === 'touch');
	assert.equal(toque.item_id, sub.id);
	assert.equal(toque.item_parent_id, fup.id);
	assert.ok(detail.activity.some((a) => a.body === 'Kickoff hecho'));
	assert.equal(repo.listAccounts().find((a) => a.name === 'Empresa 1').touches_30d, 1);
});

test('notas de una empresa: van a su historial y crean la cuenta si no existía', () => {
	const poc = repo.createPoc({ name: 'Empresa 1 PoC', company: 'Empresa 1' });
	repo.addNote({ company: 'Nueva Empresa', body: 'Primer contacto en la feria' });
	repo.addNote({ poc_id: poc.id, company: 'Empresa 1', body: 'Les gusta el piloto' });
	assert.throws(() => repo.addNote({ body: 'Sin dueño' }), /Falta la empresa/);

	assert.ok(repo.listAccounts().some((a) => a.name === 'Nueva Empresa'));
	assert.ok(repo.suggestions().companies.includes('Nueva Empresa'));
	const nueva = repo.getAccount('nueva empresa');
	assert.deepEqual(nueva.activity.map((a) => a.body), ['Primer contacto en la feria']);
	assert.equal(nueva.open.length, 0);
	assert.ok(repo.getPoc(poc.id).activity.some((a) => a.body === 'Les gusta el piloto'));
	assert.ok(repo.getAccount('empresa 1').activity.some((a) => a.body === 'Les gusta el piloto'));
});

test('PoCs sin movimiento: 7 días laborables sin nada nuevo en la PoC o su cuenta; editar no cuenta', () => {
	const empresa1 = repo.createPoc({ name: 'Empresa 1', company: 'Empresa 1' });
	const empresa4 = repo.createPoc({ name: 'Empresa 4', company: 'Empresa 4' });
	repo.createPoc({ name: 'Futura', company: 'Futura', start_date: '2026-11-20' });
	const t = repo.createItem({ category: 'poc', poc_id: empresa1.id, title: 'Kickoff' });
	assert.deepEqual(repo.stalePocs(), []);

	at('2026-11-03T09:00:00'); // 6 laborables después (8 naturales): aún no
	assert.deepEqual(repo.stalePocs(), []);
	at('2026-11-04T09:00:00'); // 7 laborables (9 naturales: un fin de semana en medio)
	assert.deepEqual(repo.stalePocs().map((p) => [p.name, p.days, p.calendar_days]), [['Empresa 1', 7, 9], ['Empresa 4', 7, 9]]);
	repo.updateItem(t.id, { title: 'Kickoff con IT' }); // editar no es movimiento
	repo.createItem({ category: 'task', title: 'Llamar', company: 'Empresa 4' }); // tarea de la cuenta sí
	assert.deepEqual(repo.stalePocs().map((p) => p.name), ['Empresa 1']);
	repo.addNote({ company: 'empresa 1', body: 'Nota suelta de la cuenta' });
	assert.deepEqual(repo.stalePocs(), []);

	at('2026-11-16T09:00:00');
	assert.deepEqual(repo.stalePocs().map((p) => [p.name, p.days]), [['Empresa 1', 8], ['Empresa 4', 8]]);
	repo.snoozeStalePoc(empresa4.id, '2026-11-23');
	assert.deepEqual(repo.stalePocs().map((p) => p.name), ['Empresa 1']);
	at('2026-11-23T09:00:00');
	assert.deepEqual(repo.stalePocs().map((p) => p.name), ['Empresa 1', 'Empresa 4']);
	repo.setPocStatus(empresa1.id, { status: 'paused' });
	assert.deepEqual(repo.stalePocs().map((p) => p.name), ['Empresa 4']);
});

test('deals sin movimiento: se marcan en la cuenta desde cualquier tarea y avisan tras 7 días laborables quietos', () => {
	const t = repo.createItem({ category: 'followup', title: 'FUP propuesta', company: 'Empresa 7' });
	const poc = repo.createPoc({ name: 'Empresa 6 (Partner 2)', company: 'Empresa 6' });
	const pt = repo.createItem({ category: 'poc', poc_id: poc.id, title: 'FUP si no contesta Nombre 6' });
	repo.setPocStatus(poc.id, { status: 'paused' }); // en pausa: el aviso de la cuenta es el del deal
	assert.equal(repo.getItem(t.id).item.account_deal_open, false);

	repo.setAccountDeal('empresa 7', true);
	repo.setAccountDeal('Empresa 6', true);
	assert.equal(repo.getItem(t.id).item.account_deal_open, true, 'la tarea ve el deal de su cuenta');
	assert.equal(repo.getItem(pt.id).item.account_deal_open, true, 'y la de una PoC, el de la empresa de la PoC');
	assert.equal(repo.listAccounts().find((x) => x.key === 'empresa 7').deal_open, true);
	assert.deepEqual(repo.staleDeals(), []);

	at('2026-11-04T09:00:00'); // 7 días laborables después
	assert.deepEqual(repo.staleDeals().map((d) => [d.name, d.days]), [['Empresa 6', 7], ['Empresa 7', 7]]);
	repo.updateItem(t.id, { due_date: '2026-11-05' }); // reprogramar no es movimiento
	repo.completeItem(t.id); // completar sí, y el deal sigue aunque la tarea esté hecha
	assert.deepEqual(repo.staleDeals().map((d) => d.name), ['Empresa 6']);
	repo.touchItem(pt.id, {}); // un toque en la PoC cuenta para la cuenta
	assert.deepEqual(repo.staleDeals(), []);

	at('2026-11-16T09:00:00');
	assert.deepEqual(repo.staleDeals().map((d) => [d.name, d.days]), [['Empresa 6', 8], ['Empresa 7', 8]]);
	repo.snoozeStaleDeal('Empresa 7', '2026-11-23');
	assert.deepEqual(repo.staleDeals().map((d) => d.name), ['Empresa 6']);
	repo.addNote({ company: 'empresa 6', body: 'Nota suelta' });
	assert.deepEqual(repo.staleDeals(), []);
	at('2026-11-25T09:00:00'); // vuelve el silenciado, y la nota de hace 7 días laborables ya no basta
	assert.deepEqual(repo.staleDeals().map((d) => d.name), ['Empresa 7', 'Empresa 6']);
	repo.setAccountDeal('Empresa 7', false);
	assert.deepEqual(repo.staleDeals().map((d) => d.name), ['Empresa 6']);
	assert.equal(repo.getItem(t.id).item.account_deal_open, false);
	assert.throws(() => repo.snoozeStaleDeal('Empresa 7', '2026-11-30'), /no existe/);

	repo.setAccountDeal('Nueva', true);
	repo.setSettings({ deal_stale_days: 0 });
	at('2026-12-30T09:00:00');
	assert.deepEqual(repo.staleDeals(), [], 'con 0 días no avisa');
});

test('sin movimiento: una tarea o follow-up abierto con fecha, aunque sea lejana, quita el aviso de la cuenta', () => {
	const empresa1 = repo.createPoc({ name: 'Empresa 1', company: 'Empresa 1' });
	const kick = repo.createItem({ category: 'poc', poc_id: empresa1.id, title: 'Kickoff' });
	repo.createPoc({ name: 'Empresa 4', company: 'Empresa 4' });
	repo.setAccountDeal('Empresa 7', true);
	repo.setAccountDeal('Empresa 3', true);
	const sinFecha = repo.createItem({ category: 'task', title: 'Pensar algo', company: 'Empresa 3' });

	at('2026-11-04T09:00:00');
	assert.deepEqual(repo.stalePocs().map((p) => p.name), ['Empresa 1', 'Empresa 4']);
	assert.deepEqual(repo.staleDeals().map((d) => d.name), ['Empresa 3', 'Empresa 7'], 'una tarea sin fecha no basta');

	repo.updateItem(kick.id, { due_date: '2027-03-01' }); // la de la PoC, a meses vista
	const fup = repo.createItem({ category: 'followup', title: 'FUP Q1', company: 'Empresa 7', due_date: '2027-02-15' });
	const madre = repo.createItem({ category: 'task', title: 'Plan Empresa 4', company: 'Empresa 4' });
	repo.createItem({ category: 'task', title: 'Llamar a compras', parent_id: madre.id, due_date: '2027-01-10' });
	at('2026-11-20T09:00:00'); // mucho después, sin nada nuevo
	assert.deepEqual(repo.stalePocs(), [], 'ni la PoC con tarea, ni la cuenta con subtarea fechada');
	assert.deepEqual(repo.staleDeals().map((d) => d.name), ['Empresa 3']);
	repo.updateItem(sinFecha.id, { due_date: '2026-12-01' });
	assert.deepEqual(repo.staleDeals(), []);

	repo.completeItem(fup.id); // sin nada pendiente con fecha, vuelve a contar desde lo último
	at('2026-12-01T09:00:00'); // 7 laborables desde el viernes 20
	assert.deepEqual(repo.staleDeals().map((d) => [d.name, d.days]), [['Empresa 7', 7]]);
	repo.deleteItem(kick.id);
	assert.ok(repo.stalePocs().some((p) => p.name === 'Empresa 1'), 'sin la tarea, la PoC vuelve a avisar');
});

test('deal y PoC en la misma cuenta: avisa la PoC mientras está en curso y el deal cuando se pausa o termina', () => {
	const poc = repo.createPoc({ name: 'Empresa 1 (piloto)', company: 'Empresa 1' });
	repo.setAccountDeal('Empresa 1', true);
	const rfp = repo.createPoc({ name: 'Empresa 4 licitación', company: 'Empresa 4', kind: 'rfp' });
	repo.setAccountDeal('Empresa 4', true);
	const later = repo.createPoc({ name: 'Empresa 3', company: 'Empresa 3', start_date: '2026-12-01' });
	repo.setAccountDeal('Empresa 3', true);

	at('2026-11-04T09:00:00');
	assert.deepEqual(repo.stalePocs().map((p) => p.name), ['Empresa 1 (piloto)', 'Empresa 4 licitación']);
	assert.deepEqual(repo.staleDeals().map((d) => d.name), ['Empresa 3'], 'la PoC que aún no ha empezado no tapa el deal');

	repo.setPocStatus(poc.id, { status: 'paused' }); // pausar es movimiento: el deal cuenta desde aquí
	assert.deepEqual(repo.stalePocs().map((p) => p.name), ['Empresa 4 licitación']);
	assert.deepEqual(repo.staleDeals().map((d) => d.name), ['Empresa 3']);
	at('2026-11-13T09:00:00');
	assert.deepEqual(repo.staleDeals().map((d) => [d.name, d.days]), [['Empresa 3', 14], ['Empresa 1', 7]]);

	repo.setSettings({ rfp_stale_days: 0 }); // si las RFPs no avisan, avisa el deal
	assert.deepEqual(repo.staleDeals().map((d) => d.name), ['Empresa 3', 'Empresa 4', 'Empresa 1']);
	repo.setSettings({ rfp_stale_days: 7 });
	repo.snoozeStalePoc(rfp.id, '2026-11-30'); // silenciar la PoC no hace saltar el deal
	assert.deepEqual(repo.staleDeals().map((d) => d.name), ['Empresa 3', 'Empresa 1']);

	at('2026-12-02T09:00:00'); // Empresa 3 ya ha empezado: avisa la PoC, no el deal
	assert.ok(later.id);
	assert.deepEqual(repo.staleDeals().map((d) => d.name), ['Empresa 1']);
});

test('sin movimiento: no cuentan los festivos de la ubicación de la cuenta, y se dice cuáles', () => {
	at('2026-11-30T10:00:00'); // lunes
	repo.addNote({ company: 'Empresa 27 Madrid', body: 'Primera reunión' });
	repo.addNote({ company: 'Empresa 28', body: 'Primera reunión' });
	repo.setAccountDeal('Empresa 27 Madrid', true);
	repo.setAccountDeal('Empresa 28', true);
	repo.setAccountLocation('Empresa 27 Madrid', { country: 'ES', city: 'Madrid' }); // la región sale de la ciudad
	const empresa27 = repo.listAccounts().find((a) => a.key === 'empresa 27 madrid');
	assert.deepEqual(empresa27.location, { country: 'ES', region: 'MD', city: 'Madrid' });
	assert.equal(empresa27.location_label, 'Madrid · Comunidad de Madrid · España');
	assert.equal(repo.listAccounts().find((a) => a.key === 'empresa 28').location_source, 'default');

	repo.setSettings({ deal_stale_days: 5 });
	at('2026-12-10T09:00:00'); // jueves: 10 días naturales con el puente de diciembre
	const rows = Object.fromEntries(repo.staleDeals().map((d) => [d.name, d]));
	// Madrid: no cuentan el lunes 7 (traslado de la Constitución en la Comunidad) ni el martes 8.
	assert.equal(rows['Empresa 27 Madrid'].days, 6);
	assert.deepEqual(rows['Empresa 27 Madrid'].holidays.map((h) => [h.date, h.place]), [
		['2026-12-07', 'Comunidad de Madrid'],
		['2026-12-08', 'España'],
	]);
	// Sin ubicación: los nacionales de España (el 7 no es festivo nacional).
	assert.equal(rows['Empresa 28'].days, 7);
	assert.deepEqual(rows['Empresa 28'].holidays.map((h) => h.date), ['2026-12-08']);
	assert.equal(rows['Empresa 28'].calendar_days, 10);

	// Desenlazar HubSpot no borra la ubicación; dejarlo todo vacío, sí.
	repo.setAccountHubspot('Empresa 27 Madrid', '12345');
	repo.setAccountHubspot('Empresa 27 Madrid', null);
	assert.equal(repo.listAccounts().find((a) => a.key === 'empresa 27 madrid').city, 'Madrid');
	assert.throws(() => repo.setAccountLocation('Empresa 27 Madrid', { country: 'ES', region: 'XX' }), /región/);
	assert.throws(() => repo.setAccountLocation('No existe', { country: 'ES' }), /no existe/);
	repo.setAccountLocation('Empresa 27 Madrid', { country: null, region: null, city: null });
	assert.equal(repo.listAccounts().find((a) => a.key === 'empresa 27 madrid').location_source, 'default');
});

test('tu ubicación: tus festivos tampoco cuentan, los follow-ups los saltan y ese día no hay resumen', () => {
	at('2026-11-30T10:00:00'); // lunes
	repo.addNote({ company: 'Empresa 28', body: 'Primera reunión' });
	repo.setAccountDeal('Empresa 28', true);
	repo.setAccountLocation('Empresa 28', { country: 'CO' });
	repo.setSettings({ deal_stale_days: 5 });
	assert.equal(repo.getSettings().my_location, null);
	assert.throws(() => repo.setSettings({ my_location: { country: 'ES', region: 'XX' } }), /región/);
	repo.setSettings({ my_location: { country: 'ES', city: 'Madrid' } });
	assert.deepEqual(repo.getSettings().my_location, { country: 'ES', region: 'MD', city: 'Madrid' });

	at('2026-12-10T09:00:00'); // jueves
	const [row] = repo.staleDeals();
	// Del 1 al 10: 8 laborables. No cuentan el 7 (tuyo, en Madrid) ni el 8 (en Colombia, y tuyo también).
	assert.equal(row.days, 6);
	assert.deepEqual(row.holidays.map((h) => [h.date, h.place, !!h.mine]), [
		['2026-12-07', 'Comunidad de Madrid', true],
		['2026-12-08', 'Colombia', false],
	]);
	assert.equal(row.my_location_label, 'Madrid · Comunidad de Madrid · España');

	// Un toque el viernes 4: a 3 días es el lunes 7 (festivo tuyo), luego el 8 (festivo de los dos): el 9.
	at('2026-12-04T10:00:00');
	const fup = repo.createItem({ category: 'followup', title: 'Propuesta', company: 'Empresa 28' });
	assert.equal(repo.touchItem(fup.id, {}).item.due_date, '2026-12-09');
	const off = repo.itemDaysOff(fup.id, 10);
	assert.equal(off.location_label, 'Colombia');
	assert.deepEqual(off.holidays.map((h) => h.date), ['2026-12-07', '2026-12-08']);

	// El resumen: el sábado y tu festivo no son laborables para ti.
	assert.deepEqual(repo.myDayOff('2026-12-05'), { off: true, reason: 'sábado' });
	assert.equal(repo.myDayOff('2026-12-07').off, true);
	assert.deepEqual(repo.myDayOff('2026-12-09'), { off: false, reason: null });
	// El viernes avisa de lo que cae hasta tu siguiente laborable (el miércoles 9): el 8, Empresa 28 no responderá.
	const heads = repo.holidayHeadsUp();
	assert.deepEqual(heads.map((h) => [h.date, h.accounts, h.mine]), [['2026-12-08', ['Empresa 28'], true]]);
	assert.equal(heads[0].name, 'Inmaculada Concepción');
	// En Inicio también salen los tuyos, aunque no afecten a ninguna cuenta.
	const up = repo.upcomingHolidays(7).items.find((h) => h.date === '2026-12-07');
	assert.deepEqual([up.accounts, up.mine], [[], true]);

	repo.setSettings({ my_location: null });
	assert.equal(repo.staleDeals()[0]?.my_location_label ?? null, null);
});

test('una PoC sin cuenta ubicada usa los festivos de su país', () => {
	at('2026-12-14T10:00:00'); // lunes
	repo.createPoc({ name: 'Empresa 26', company: 'Empresa 26', country: 'CO' });
	at('2026-12-23T09:00:00');
	const [row] = repo.stalePocs();
	assert.equal(row.location_label, 'Colombia');
	assert.equal(row.days, 7, 'del 15 al 23, sin el fin de semana (el 8 de diciembre ya pasó)');
});

test('festivos de los próximos días donde están las cuentas vivas, juntando los mismos', () => {
	at('2026-12-03T10:00:00'); // jueves
	repo.addNote({ company: 'Empresa 27', body: 'Reunión' });
	repo.setAccountDeal('Empresa 27', true);
	repo.setAccountLocation('Empresa 27', { country: 'ES', city: 'Madrid' });
	repo.createItem({ category: 'task', title: 'Llamar', company: 'Empresa 35' });
	repo.setAccountLocation('Empresa 35', { country: 'ES', region: 'CT' });
	repo.createItem({ category: 'task', title: 'Escribir', company: 'Sin sitio' });
	const up = repo.upcomingHolidays(7);
	assert.equal(up.from, '2026-12-03');
	assert.equal(up.to, '2026-12-09');
	assert.equal(up.unlocated, 1);
	const byDate = Object.fromEntries(up.items.map((h) => [h.date, h]));
	assert.deepEqual(byDate['2026-12-07'].places, [{ label: 'Comunidad de Madrid', scope: 'regional' }]);
	assert.deepEqual(byDate['2026-12-07'].accounts, ['Empresa 27']);
	assert.deepEqual(byDate['2026-12-08'].places, [{ label: 'España', scope: 'national' }]);
	assert.deepEqual(byDate['2026-12-08'].accounts, ['Empresa 27', 'Empresa 35', 'Sin sitio']);

	at('2026-12-28T10:00:00');
	repo.setSettings({ custom_holidays: [{ city: 'Madrid', date: '2026-12-29', name: 'Cierre de oficina', yearly: false }] });
	const local = repo.upcomingHolidays(3).items.find((h) => h.date === '2026-12-29');
	assert.deepEqual(local.places, [{ label: 'Madrid', scope: 'local' }]);
	assert.throws(() => repo.setSettings({ custom_holidays: [{ city: 'Madrid', date: 'mañana', name: 'x' }] }), /Fecha/);

	at('2026-12-10T10:00:00');
	const none = repo.upcomingHolidays(7); // del 10 al 16: nada, el siguiente es Navidad
	assert.deepEqual(none.items, []);
	assert.deepEqual(none.next.map((h) => [h.date, h.name]), [['2026-12-25', 'Natividad del Señor']]);

	// Cada país llama a la Navidad a su manera: sale una sola vez, con todos los sitios.
	repo.createItem({ category: 'task', title: 'Revisar', company: 'Empresa 36' });
	repo.setAccountLocation('Empresa 36', { country: 'PT' });
	repo.createItem({ category: 'task', title: 'Revisar', company: 'Empresa 37' });
	repo.setAccountLocation('Empresa 37', { country: 'CO' });
	at('2026-12-24T10:00:00');
	const xmas = repo.upcomingHolidays(2).items.filter((h) => h.date === '2026-12-25');
	assert.equal(xmas.length, 1);
	assert.equal(xmas[0].name, 'Navidad');
	assert.deepEqual(xmas[0].places.map((p) => p.label), ['Colombia', 'España', 'Portugal']);
	assert.ok(xmas[0].accounts.includes('Empresa 36') && xmas[0].accounts.includes('Empresa 27'));
});

test('estadísticas del periodo: totales, respuesta, espera y canales', () => {
	const a = repo.createItem({ category: 'followup', title: 'Empresa 2', company: 'Empresa 2' });
	const b = repo.createItem({ category: 'followup', title: 'Empresa 3', company: 'Empresa 3' });
	repo.touchItem(a.id, { channel: 'email' });
	repo.touchItem(b.id, { channel: 'whatsapp' });
	repo.completeItem(repo.createItem({ category: 'task', title: 'Hecha' }).id);
	at('2026-10-30T10:00:00');
	repo.replyItem(a.id, {});

	const s = repo.stats(4);
	assert.equal(s.weekly.length, 4);
	assert.equal(s.weekly.at(-1).week, '2026-W44');
	assert.deepEqual(s.totals, { done: 1, touches: 2, replies: 1 });
	assert.equal(s.response.rate, 50);
	assert.equal(s.response.avg_days, 4);
	assert.equal(s.now.waiting, 1);
	assert.equal(s.waiting_buckets[1].n, 1, 'Empresa 3 lleva 4 días esperando');
	assert.deepEqual(s.channels.map((c) => c.channel).sort(), ['email', 'whatsapp']);
	assert.equal(s.accounts[0].name, 'Empresa 2');
});

test('importe manual de una PoC', () => {
	const poc = repo.createPoc({ name: 'Empresa 10', country: 'AD', amount: '12.500', currency: 'eur' });
	assert.equal(poc.amount, 12500);
	assert.equal(poc.currency, 'EUR');
	assert.equal(repo.updatePoc(poc.id, { amount: 9000.5 }).amount, 9000.5);
	assert.equal(repo.updatePoc(poc.id, { amount: '' }).amount, null);
	assert.throws(() => repo.updatePoc(poc.id, { amount: 'mucho' }), /número/);
	assert.throws(() => repo.updatePoc(poc.id, { currency: 'euros' }), /tres letras/);
});

test('estadísticas por región y país', () => {
	const simon = repo.createPoc({ name: 'Empresa 6', company: 'Empresa 6', country: 'ES', start_date: '2026-09-18', amount: 20000, currency: 'EUR' });
	repo.createPoc({ name: 'Empresa 8', company: 'Empresa 8', country: 'PE', start_date: '2026-10-08', amount: 15000, currency: 'USD' });
	const empresa16 = repo.createPoc({ name: 'Empresa 16', company: 'Empresa 16', country: 'AR', amount: 20000, currency: 'USD' });
	repo.updatePoc(empresa16.id, {});
	repo.applyHubspotDeal(empresa16.id, { id: '1', name: 'Empresa 16', closeDate: '2026-11-30', amount: 20000, currency: 'USD' });
	repo.setPocStatus(repo.createPoc({ name: 'Ganada', country: 'PT' }).id, { status: 'won' });

	// Un follow-up sin PoC pero de la misma cuenta que Empresa 6 cuenta como Iberia.
	const fup = repo.createItem({ category: 'followup', title: 'FUP Empresa 6', company: 'empresa 6' });
	repo.touchItem(fup.id, { channel: 'email' });
	const lat = repo.createItem({ category: 'poc', poc_id: empresa16.id, title: 'FUP Empresa 16' });
	repo.touchItem(lat.id, { channel: 'whatsapp' });
	repo.touchItem(repo.createItem({ category: 'task', title: 'Sin región' }).id, {});

	const all = repo.stats(4);
	assert.equal(all.totals.touches, 3);
	assert.deepEqual(all.activity_by_region.map((r) => [r.region, r.touches]), [['iberia', 1], ['latam', 1], ['dach', 0], ['none', 1]]);
	assert.deepEqual(all.regions.map((r) => [r.region, r.active, r.won]), [['iberia', 1, 1], ['latam', 2, 0]]);
	assert.deepEqual(all.regions[1].amounts, [{ currency: 'USD', value: 35000 }]);

	const iberia = repo.stats(4, 'iberia');
	assert.equal(iberia.region, 'iberia');
	assert.equal(iberia.totals.touches, 1);
	assert.deepEqual(iberia.channels.map((c) => c.channel), ['email']);
	assert.equal(iberia.now.waiting, 1);
	assert.deepEqual(iberia.countries.map((c) => c.country), ['ES']);
	assert.deepEqual(iberia.poc_days.map((p) => [p.name, p.days]), [['Empresa 6', 38]]);

	const latam = repo.stats(4, 'latam');
	assert.deepEqual(latam.countries.map((c) => c.country), ['AR', 'PE']);
	assert.equal(latam.closes[1].month, '2026-11');
	assert.equal(latam.closes[1].latam, 1);
	assert.equal(latam.pocs.active, 2);
	assert.equal(simon.country, 'ES');
});

test('DACH es su propia región: no cuenta como LATAM', () => {
	repo.createPoc({ name: 'Empresa 30', company: 'Empresa 30', country: 'DE', expected_close_date: '2026-11-15' });
	repo.createPoc({ name: 'Empresa 31', company: 'Empresa 31', country: 'CH' });
	repo.createPoc({ name: 'Empresa 32', company: 'Empresa 32', country: 'MX' });
	assert.deepEqual(repo.stats(4).regions.map((r) => [r.region, r.active]), [['iberia', 0], ['latam', 1], ['dach', 2]]);
	const dach = repo.stats(4, 'dach');
	assert.equal(dach.region, 'dach');
	assert.equal(dach.pocs.active, 2);
	assert.deepEqual(dach.countries.map((c) => c.country), ['CH', 'DE']);
	assert.equal(dach.closes.find((c) => c.month === '2026-11').dach, 1);
	assert.equal(repo.stats(4, 'otra').region, 'all');
});

test('apartado de cada PoC y RFP en su tablero', () => {
	const poc = repo.createPoc({ name: 'Empresa 33' });
	const rfp = repo.createPoc({ kind: 'rfp', name: 'RFP 33' });
	const move = (p, status) => boardGroup(repo.setPocStatus(p.id, { status, ...(status === 'lost' ? { reasons: ['budget'] } : {}) }));
	assert.deepEqual([boardGroup(poc), boardGroup(rfp)], ['active', 'active']);
	assert.deepEqual(['paused', 'finished', 'won', 'lost', 'active'].map((s) => move(poc, s)), ['paused', 'pending', 'won', 'lost', 'active']);
	assert.deepEqual(['submitted', 'won', 'lost', 'declined', 'preparing'].map((s) => move(rfp, s)), ['pending', 'won', 'lost', 'declined', 'active']);
});

test('el país tiene que existir', () => {
	assert.equal(repo.createPoc({ name: 'Empresa 24', country: 'mx' }).country, 'MX');
	assert.throws(() => repo.createPoc({ name: 'Nada', country: 'XX' }), /No conozco el país/);
	assert.throws(() => repo.createPoc({ name: 'Nada', country: 'Mexico' }), /No conozco el país/);
});

test('partner y tipos de contacto de la PoC', () => {
	const poc = repo.createPoc({ name: 'Empresa 11', company: 'Empresa 11', partner: 'Partner 3' });
	assert.equal(poc.partner, 'Partner 3');
	repo.addPocAdmin(poc.id, { name: 'Nombre 4', kind: 'main', role: 'CISO' });
	repo.addPocAdmin(poc.id, { name: 'Nombre 5', kind: 'partner' });
	repo.addPocAdmin(poc.id, { name: 'Nombre 12', email: 'nombre12@empresa11.example' });
	assert.throws(() => repo.addPocAdmin(poc.id, { name: 'X', kind: 'jefe' }), /Tipo/);

	const { poc: p, contacts } = repo.getPoc(poc.id);
	assert.deepEqual(contacts.map((c) => [c.name, c.kind]), [['Nombre 4', 'main'], ['Nombre 5', 'partner'], ['Nombre 12', 'admin']]);
	assert.equal(p.admin_count, 1, 'solo cuenta los admins');
	assert.equal(repo.search('partner 3').pocs.length, 1);
	assert.deepEqual(repo.suggestions().partners, ['Partner 3']);
	const account = repo.getAccount('empresa 11');
	assert.equal(account.contacts.find((c) => c.name === 'Nombre 5').kind, 'partner');
});

test('con subtareas abiertas, el contador pasa de la tarea a cada subtarea', () => {
	const parent = repo.createItem({ category: 'task', title: 'Revisar los 3 deals de LATAM', due_date: '2026-10-26' });
	assert.deepEqual(repo.listItems('today').items.map((i) => i.title), ['Revisar los 3 deals de LATAM']);

	const empresa1 = repo.createItem({ parent_id: parent.id, title: 'Empresa 1', due_date: '2026-10-26' });
	const sub2 = repo.createItem({ parent_id: parent.id, title: 'Empresa 15' });
	repo.touchItem(sub2.id, { channel: 'email', next_date: '2026-10-28' });

	// En Hoy sale la subtarea con fecha, no la madre.
	assert.deepEqual(repo.listItems('today').items.map((i) => i.title), ['Empresa 1']);
	assert.deepEqual(repo.listItems('upcoming').items.map((i) => i.title), ['Empresa 15']);
	// En Tareas, la madre lleva sus subtareas con su propio estado.
	const row = repo.listItems('tasks').items.find((i) => i.id === parent.id);
	assert.deepEqual(row.subs.map((s) => [s.title, s.state]), [['Empresa 1', 'todo'], ['Empresa 15', 'waiting']]);
	assert.equal(repo.stats(4).now.waiting, 1, 'cuenta la subtarea en espera');

	// Completadas todas las subtareas, la madre recupera su contador.
	repo.completeItem(empresa1.id);
	repo.completeItem(sub2.id);
	assert.deepEqual(repo.listItems('today').items.map((i) => i.title), ['Revisar los 3 deals de LATAM']);
});

test('enlace de HubSpot de una cuenta, visible en sus tareas', () => {
	repo.setSettings({ hubspot_portal_id: '1234567' });
	const t = repo.createItem({ category: 'followup', title: 'FUP', company: 'Empresa 2' });
	const acc = repo.setAccountHubspot('empresa 2', '111111111111');
	assert.equal(acc.hubspot_url, 'https://app.hubspot.com/contacts/1234567/record/0-2/111111111111');
	assert.equal(repo.listAccounts().find((a) => a.name === 'Empresa 2').hubspot_company_id, '111111111111');
	assert.equal(repo.getItem(t.id).item.account_hubspot_url, acc.hubspot_url);
	assert.equal(repo.setAccountHubspot('Empresa 2', 'https://app.hubspot.com/contacts/1234567/record/0-2/9/').hubspot_company_id, '9');
	assert.throws(() => repo.setAccountHubspot('Empresa 2', 'https://google.com'), /No reconozco/);
	assert.equal(repo.setAccountHubspot('Empresa 2', '').hubspot_url, null);
	assert.throws(() => repo.setAccountHubspot('Nadie', '1'), /no existe/);
});

test('buscador del Inicio: título, notas, PoC e historial, sin acentos ni mayúsculas', () => {
	const poc = repo.createPoc({ name: 'Empresa 8', company: 'Empresa 8', country: 'PE' });
	const kickoff = repo.createItem({ category: 'poc', poc_id: poc.id, title: 'Kickoff con Nombre 1' });
	const fup = repo.createItem({ category: 'followup', title: 'Llamar a Nombre 2', company: 'Empresa 2', notes: 'Le interesa la integración con Okta' });
	repo.touchItem(fup.id, { body: 'Mandada la propuesta económica' });
	const done = repo.createItem({ category: 'task', title: 'Preparar demo Empresa 8' });
	repo.completeItem(done.id);
	const trashed = repo.createItem({ category: 'task', title: 'Empresa 8 borrada' });
	repo.deleteItem(trashed.id);

	const empresa8 = repo.searchItems('empresa 8');
	assert.deepEqual(empresa8.items.map((i) => i.id), [kickoff.id], 'por el nombre de su PoC, sin las de la papelera');
	assert.deepEqual(empresa8.done.map((i) => i.id), [done.id]);

	const okta = repo.searchItems('INTEGRACION okta');
	assert.deepEqual(okta.items.map((i) => i.id), [fup.id]);
	assert.equal(okta.items[0].snippet, 'Le interesa la integración con Okta');

	const hist = repo.searchItems('nombre 2 económica');
	assert.deepEqual(hist.items.map((i) => i.id), [fup.id], 'todas las palabras, aunque estén en sitios distintos');
	assert.equal(hist.items[0].snippet, 'Mandada la propuesta económica');

	assert.equal(repo.searchItems('nombre 2 empresa 8').items.length, 0);
	assert.deepEqual(repo.searchItems('  '), { items: [], done: [] });
});

test('el historial de la PoC incluye sus tareas desde que se añaden (no las de la papelera)', () => {
	const poc = repo.createPoc({ name: 'Empresa 8' });
	const task = repo.createItem({ category: 'poc', poc_id: poc.id, title: 'Mandar follow-up PoC' });
	const gone = repo.createItem({ category: 'poc', poc_id: poc.id, title: 'Borrada' });
	repo.completeItem(task.id);
	repo.deleteItem(gone.id);
	const hist = repo.getPoc(poc.id).activity.map((a) => [a.kind, a.item_title ?? null]);
	assert.deepEqual(hist, [
		['done', 'Mandar follow-up PoC'],
		['created', 'Mandar follow-up PoC'],
		['created', null],
	]);
});

test('la PoC enseña lo que se apunta en su cuenta: tareas abiertas e historial mientras está abierta', () => {
	const before = repo.createItem({ category: 'followup', title: 'Antes de la PoC', company: 'Empresa 5' });
	repo.completeItem(before.id);
	at('2026-10-27T10:00:00');
	const poc = repo.createPoc({ name: 'Empresa 5 (Partner 1)', company: 'Empresa 5' });
	at('2026-11-03T13:04:00');
	const task = repo.createItem({ category: 'task', title: 'FUP con el partner por whatsapp', company: 'empresa 5 ' });
	repo.createItem({ category: 'task', title: 'De otra cuenta', company: 'Empresa 8' });
	const other = repo.createPoc({ name: 'Otra PoC', company: 'Empresa 5' });
	repo.createItem({ category: 'poc', poc_id: other.id, title: 'De la otra PoC' });
	const got = repo.getPoc(poc.id);
	assert.deepEqual(got.account_items.map((i) => i.title), ['FUP con el partner por whatsapp']);
	assert.deepEqual(
		got.activity.map((a) => [a.kind, a.item_title ?? null, a.from_account]),
		[
			['created', 'FUP con el partner por whatsapp', true],
			['created', null, false],
		],
	);
	repo.completeItem(task.id);
	assert.equal(repo.getPoc(poc.id).account_items.length, 0);
	assert.equal(repo.getPoc(poc.id).activity[0].kind, 'done');
	// Cerrada la PoC, lo que venga después de la cuenta ya no es suyo.
	repo.setPocStatus(poc.id, { status: 'won' });
	at('2026-11-10T10:00:00');
	repo.createItem({ category: 'task', title: 'Después de ganarla', company: 'Empresa 5' });
	const closed = repo.getPoc(poc.id);
	assert.equal(closed.account_items.length, 0);
	assert.ok(!closed.activity.some((a) => a.item_title === 'Después de ganarla'));
});

test('meter en la PoC una tarea de su cuenta: sale del bloque de la cuenta y cuenta en el progreso', () => {
	const poc = repo.createPoc({ name: 'Empresa 5 (Partner 1)', company: 'Empresa 5' });
	const fup = repo.createItem({ category: 'followup', title: 'FUP con el partner', company: 'Empresa 5' });
	assert.equal(repo.getPoc(poc.id).account_items.length, 1);
	repo.updateItem(fup.id, { category: 'poc', poc_id: poc.id });
	const got = repo.getPoc(poc.id);
	assert.equal(got.account_items.length, 0);
	assert.equal(got.poc.total, 1);
	assert.equal(repo.getItem(fup.id).item.category, 'poc');
});

test('el siguiente paso de la PoC puede ser una tarea de su cuenta si llega antes', () => {
	const poc = repo.createPoc({ name: 'Empresa 5 (Partner 1)', company: 'Empresa 5' });
	repo.createItem({ category: 'poc', poc_id: poc.id, title: 'Revisar usuarios', due_date: '2026-11-10' });
	assert.equal(repo.getPoc(poc.id).poc.next.title, 'Revisar usuarios');
	repo.createItem({ category: 'task', title: 'Chequear si el partner ha respondido', company: 'Empresa 5', due_date: '2026-11-06' });
	assert.equal(repo.getPoc(poc.id).poc.next.title, 'Chequear si el partner ha respondido');
	assert.equal(repo.listPocs()[0].next.title, 'Chequear si el partner ha respondido');
	// Con la PoC ganada, lo de la cuenta ya no es su siguiente paso.
	repo.setPocStatus(poc.id, { status: 'won' });
	assert.equal(repo.getPoc(poc.id).poc.next.title, 'Revisar usuarios');
});

test('cliente o partner: se detecta al crear y la PoC dice desde cuándo espera cada uno', () => {
	const poc = repo.createPoc({ name: 'Empresa 5 (Partner 1)', company: 'Empresa 5', partner: 'Partner 1' });
	repo.addPocAdmin(poc.id, { name: 'Nombre 5 Apellido 5', kind: 'partner' });
	const viaWord = repo.createItem({ category: 'task', title: 'He hecho FUP con el partner por whatsapp', company: 'Empresa 5' });
	const viaName = repo.createItem({ category: 'poc', poc_id: poc.id, title: 'Preguntar a PARTNER 1 directamente' });
	const viaContact = repo.createItem({ category: 'followup', title: 'Llamar', contact: 'Nombre 5 Apellido 5', company: 'Empresa 5' });
	const client = repo.createItem({ category: 'poc', poc_id: poc.id, title: 'Revisar usuarios del cliente' });
	const other = repo.createItem({ category: 'task', title: 'Hablar con el partner', company: 'Empresa 8' });
	assert.deepEqual(
		[viaWord, viaName, viaContact, client, other].map((i) => i.audience),
		['partner', 'partner', 'partner', null, null],
	);
	// A mano manda lo elegido.
	assert.equal(repo.updateItem(viaName.id, { audience: 'client' }).audience, null);
	assert.equal(repo.createItem({ category: 'poc', poc_id: poc.id, title: 'Partner', audience: 'client' }).audience, null);

	repo.updateItem(viaWord.id, { state: 'waiting' });
	at('2026-10-28T09:00:00');
	repo.updateItem(client.id, { state: 'waiting' });
	const p = repo.getPoc(poc.id).poc;
	assert.equal(p.partner_waiting_since, '2026-10-26T10:00:00');
	assert.equal(p.client_waiting_since, '2026-10-28T09:00:00');
});

test('migración 007: lo ya apuntado que nombra al partner queda marcado como del partner', () => {
	const db = openDb(':memory:');
	const r = createRepo(db, { now: () => clock });
	const poc = r.createPoc({ name: 'Empresa 5 (Partner 1)', company: 'Empresa 5', partner: 'Partner 1' });
	const a = r.createItem({ category: 'task', title: 'He hecho FUP con el partner', company: 'empresa 5' });
	const b = r.createItem({ category: 'poc', poc_id: poc.id, title: 'Preguntar a Partner 1' });
	const c = r.createItem({ category: 'poc', poc_id: poc.id, title: 'Kickoff con el cliente' });
	undoRfps(db); // la 011 también se vuelve a aplicar
	db.exec('ALTER TABLE items DROP COLUMN audience');
	db.exec('ALTER TABLE activity DROP COLUMN company'); // y la 009
	db.exec('ALTER TABLE pocs DROP COLUMN stale_snoozed_until'); // y la 010
	db.pragma('user_version = 6');
	migrate(db);
	assert.deepEqual(
		[a, b, c].map((i) => db.prepare('SELECT audience FROM items WHERE id = ?').get(i.id).audience),
		['partner', 'partner', null],
	);
});

test('los datos de la versión anterior se copian con lo que haya en el WAL, y el tema antiguo se adapta', async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-desk-test-'));
	const oldDb = openDb(path.join(dir, 'old.db'));
	const old = createRepo(oldDb, { now: () => clock });
	old.createItem({ category: 'task', title: 'Sigue aquí' });
	oldDb.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('theme', '"zepo"')`).run();
	await copyDb(path.join(dir, 'old.db'), path.join(dir, 'new.db'));
	oldDb.close();
	const fresh = new (oldDb.constructor)(path.join(dir, 'new.db'));
	undoRfps(fresh); // la 011 también se vuelve a aplicar
	fresh.exec('ALTER TABLE activity DROP COLUMN company'); // y la 009
	fresh.exec('ALTER TABLE pocs DROP COLUMN stale_snoozed_until'); // y la 010
	fresh.pragma('user_version = 7');
	migrate(fresh);
	const r = createRepo(fresh, { now: () => clock });
	assert.deepEqual(r.listItems('tasks').items.map((i) => i.title), ['Sigue aquí']);
	assert.equal(r.getSettings().theme, 'electric');
	fresh.close();
	fs.rmSync(dir, { recursive: true, force: true });
});

test('RFPs: se crean con su plantilla, su ficha propia y no se mezclan con las PoCs', () => {
	repo.createPoc({ name: 'Empresa 1', company: 'Empresa 1' });
	const rfp = repo.createPoc(
		{
			kind: 'rfp',
			name: 'Licitación SOC Empresa 31',
			company: 'Empresa 31',
			submission_deadline: '2026-11-10',
			questions_deadline: '2026-10-30',
			award_date: '2026-12-15',
			portal_url: 'contrataciondelestado.es/expediente/123',
			tender_ref: 'EXP-2026/123',
		},
		{ useTemplate: true },
	);
	assert.equal(rfp.kind, 'rfp');
	assert.equal(rfp.status, 'active');
	assert.equal(rfp.portal_url, 'https://contrataciondelestado.es/expediente/123');
	assert.equal(rfp.tender_ref, 'EXP-2026/123');
	assert.equal(rfp.total, 6, 'usa las «Tareas de RFP», no las de PoC');
	assert.equal(repo.listItems('poc', { pocId: rfp.id }).items[0].title, 'Leer los pliegos y resumir requisitos');
	assert.throws(() => repo.updatePoc(rfp.id, { submission_deadline: '10/11/2026' }), /entrega no válida/);
	assert.throws(() => repo.createPoc({ kind: 'licitacion', name: 'X' }), /Tipo no válido/);
	assert.equal(repo.updatePoc(rfp.id, { kind: 'poc' }).kind, 'rfp', 'el tipo no cambia después de crearla');
	assert.deepEqual(
		repo.counts().pocs.map((p) => [p.name, p.kind]),
		[['Empresa 1', 'poc'], ['Licitación SOC Empresa 31', 'rfp']],
	);
	assert.equal(repo.stats(4).pocs.active, 1, 'las estadísticas de PoCs no cuentan RFPs');
	at('2026-11-10T10:00:00');
	assert.deepEqual(repo.stalePocs().map((p) => [p.name, p.kind]), [['Empresa 1', 'poc'], ['Licitación SOC Empresa 31', 'rfp']]);
	repo.setSettings({ rfp_stale_days: 0 });
	assert.deepEqual(repo.stalePocs().map((p) => p.name), ['Empresa 1'], 'con 0 días las RFPs no avisan');
	repo.setSettings({ rfp_stale_days: 7, poc_stale_days: 30 });
	assert.deepEqual(repo.stalePocs().map((p) => p.name), ['Licitación SOC Empresa 31'], 'cada tipo con su umbral');
	assert.throws(() => repo.setSettings({ poc_stale_days: 91 }), /inactividad/);
});

test('RFPs: preparación → presentada → adjudicada, descartada y vuelta atrás, con su historial', () => {
	const rfp = repo.createPoc({ kind: 'rfp', name: 'RFP Banco', company: 'Banco' });
	const task = repo.createItem({ category: 'poc', poc_id: rfp.id, title: 'Responder aclaraciones', due_date: '2026-10-26' });
	assert.throws(() => repo.setPocStatus(rfp.id, { status: 'paused' }), /no válido para una RFP/);

	let p = repo.setPocStatus(rfp.id, { status: 'submitted' });
	assert.equal(p.status, 'active');
	assert.equal(p.submitted_at, '2026-10-26');
	assert.ok(
		repo.listItems('today').items.some((i) => i.id === task.id),
		'las tareas de una RFP presentada siguen saliendo en Inicio',
	);

	p = repo.setPocStatus(rfp.id, { status: 'won' });
	assert.equal(p.status, 'won');
	assert.ok(p.closed_at);
	assert.ok(!repo.listItems('today').items.some((i) => i.id === task.id), 'concluida: sus tareas salen de Inicio');

	p = repo.setPocStatus(rfp.id, { status: 'submitted' });
	assert.equal(p.status, 'active');
	assert.equal(p.submitted_at, '2026-10-26', 'reabrirla como presentada conserva la fecha en que se presentó');
	assert.equal(p.closed_at, null);

	p = repo.setPocStatus(rfp.id, { status: 'declined' });
	assert.equal(p.status, 'lost');
	assert.equal(p.close_reason, 'declined');

	p = repo.setPocStatus(rfp.id, { status: 'preparing' });
	assert.equal(p.status, 'active');
	assert.equal(p.submitted_at, null);
	assert.equal(p.close_reason, null);

	repo.setPocStatus(rfp.id, { status: 'preparing' }); // ya lo está: no se apunta otra vez
	const kinds = repo.getPoc(rfp.id).activity.filter((a) => a.poc_id === rfp.id).map((a) => a.kind);
	assert.deepEqual(kinds, ['resumed', 'declined', 'submitted', 'won', 'submitted', 'created']);
	assert.ok(repo.getPoc(rfp.id).activity.every((a) => a.poc_kind === 'rfp'));
	assert.deepEqual(
		repo.getWeek('2026-W44').poc_events.map((e) => [e.kind, e.poc_kind]),
		[['submitted', 'rfp'], ['won', 'rfp'], ['submitted', 'rfp'], ['declined', 'rfp'], ['resumed', 'rfp']],
	);
	// Las PoCs siguen con sus estados de siempre.
	const poc = repo.createPoc({ name: 'Empresa 1' });
	assert.throws(() => repo.setPocStatus(poc.id, { status: 'submitted' }), /Estado no válido/);
});

test('RFPs con entrega próxima: preguntas y entrega en 7 días, vencidas hasta presentarla', () => {
	const a = repo.createPoc({ kind: 'rfp', name: 'Empresa 30', questions_deadline: '2026-10-28', submission_deadline: '2026-11-05' });
	repo.createPoc({ kind: 'rfp', name: 'Empresa 28', submission_deadline: '2026-11-02' });
	repo.createPoc({ kind: 'rfp', name: 'Empresa 29', questions_deadline: '2026-10-20', submission_deadline: '2026-12-01' });
	repo.createPoc({ name: 'Una PoC', start_date: '2026-10-27' });
	assert.deepEqual(
		repo.rfpDeadlines().map((d) => [d.name, d.what, d.days]),
		[['Empresa 30', 'questions', 2], ['Empresa 28', 'submission', 7]],
		'Empresa 29: sus preguntas ya pasaron y la entrega queda lejos; Empresa 30 entrega en 10 días',
	);
	at('2026-11-06T09:00:00');
	assert.deepEqual(
		repo.rfpDeadlines().map((d) => [d.name, d.what, d.days]),
		[['Empresa 28', 'submission', -4], ['Empresa 30', 'submission', -1]],
		'las entregas vencidas siguen saliendo',
	);
	repo.setPocStatus(a.id, { status: 'submitted' });
	assert.deepEqual(repo.rfpDeadlines().map((d) => d.name), ['Empresa 28'], 'al presentarla deja de salir');
});

test('PoCs preventa: fin previsto, bloqueos con bitácora y borrado en cascada', () => {
	const poc = repo.createPoc({ name: 'Empresa 27', company: 'Empresa 27', start_date: '2026-10-20', target_end_date: '2026-11-10' });
	assert.equal(poc.target_end_date, '2026-11-10');
	assert.throws(() => repo.updatePoc(poc.id, { target_end_date: 'no-es-fecha' }), /Fecha de fin previsto/);

	const b1 = repo.addBlocker(poc.id, { title: 'Falta whitelisting en Defender', owner_kind: 'client', notes: 'IT pendiente' });
	at('2026-10-27T11:00:00');
	const b2 = repo.addBlocker(poc.id, { title: 'Bug en manifest', owner_kind: 'engineering' });

	let detail = repo.getPoc(poc.id);
	assert.equal(detail.poc.open_blockers_count, 2);
	assert.equal(detail.poc.top_blocker_owner, 'client');
	assert.equal(detail.poc.top_blocker_since, '2026-10-26T10:00:00');
	assert.deepEqual(detail.blockers.map((b) => b.id), [b1.id, b2.id]);

	const resolved = repo.resolveBlocker(b1.id, { resolved: true, note: 'Configurado' });
	assert.ok(resolved.resolved_at);
	detail = repo.getPoc(poc.id);
	assert.equal(detail.poc.open_blockers_count, 1);
	assert.equal(detail.poc.top_blocker_owner, 'engineering');
	assert.deepEqual(
		detail.activity.filter((a) => a.kind === 'blocked' || a.kind === 'unblocked').map((a) => a.kind),
		['unblocked', 'blocked', 'blocked'],
	);

	// Reabrir vuelve a contar como bloqueo activo.
	repo.resolveBlocker(b1.id, { resolved: false });
	assert.equal(repo.getPoc(poc.id).poc.open_blockers_count, 2);

	repo.deleteBlocker(b2.id);
	assert.equal(repo.getPoc(poc.id).poc.open_blockers_count, 1);
	repo.deletePoc(poc.id);
});

test('plan de PoC: importar, auto-fechas, re-importar conservando progreso y alertas en Inicio', () => {
	const poc = repo.createPoc({ name: 'Empresa 27', company: 'Empresa 27' });
	const parsed1 = {
		title: 'PoC Zepo - Empresa 27',
		subtitle: 'Kick-off el 26/10/2026',
		kickoff_date: '2026-10-26',
		start_date: '2026-10-27',
		tests_end_date: '2026-11-02',
		end_date: '2026-11-04',
		summary: { key_dates: [{ label: 'Inicio', value: '27/10/2026' }], objectives: [], scope: [] },
		events: [
			{ date: '2026-10-27', day_label: 'Mar', phase: 'S0', phase_title: 'S0 · Prep', title: 'Kick-off', kind: 'Hito', owner: 'Conjunto' },
			{ date: '2026-10-29', day_label: 'Jue', phase: 'S1', phase_title: 'S1 · Pruebas', title: 'Reunión semanal', kind: 'Reunión de seguimiento', owner: 'Conjunto' },
			{ date: '2026-11-10', day_label: 'Mar', phase: 'S2', phase_title: 'S2 · Cierre', title: 'Resultados', kind: 'Sesión', owner: 'Conjunto' },
		],
		prereqs: [
			{ num: 1, title: 'Whitelisting', client_action: 'Configurar Defender', vendor_action: 'Enviar IPs', due_date: '2026-10-28', lead_time: '24 h', status: 'pending' },
			{ num: 2, title: 'Acceso API', client_action: 'Responsable', vendor_action: 'Credenciales', due_date: '2026-11-05', lead_time: '1 día', status: 'pending' },
		],
		kpis: [
			{ category: 'Simulaciones', name: 'Entrega', how_to_verify: 'Salen correos', criteria: '100%', result: 'pending', comments: null },
		],
	};

	const res1 = repo.importPlan(poc.id, parsed1, { sourceFile: 'PoC_Empresa.xlsx' });
	assert.equal(res1.updated, false);
	let detail = repo.getPoc(poc.id);
	assert.equal(detail.poc.start_date, '2026-10-27', 'rellena inicio si estaba vacío');
	assert.equal(detail.poc.target_end_date, '2026-11-04', 'rellena fin previsto');
	assert.equal(detail.poc.has_plan, true);
	assert.equal(detail.poc.plan_prereqs_total, 2);

	// Alertas el 2026-10-26: Whitelisting vence el 28 (<=3d), Acceso API queda lejos; Kick-off y Reunión semanal caen en W44.
	let alerts = repo.pocPlanAlerts();
	assert.deepEqual(alerts.prereqs.map((p) => p.title), ['Whitelisting']);
	assert.deepEqual(alerts.milestones.map((m) => m.title), ['Kick-off', 'Reunión semanal']);
	assert.equal(alerts.deadlines.length, 0);

	// Marcar progreso en prerrequisito, evento y KPI.
	repo.updatePrereq(detail.plan.prereqs[0].id, { status: 'done', notes: 'OK con IT' });
	repo.updateKpi(detail.plan.kpis[0].id, { result: 'pass', comments: 'Verificado' });
	repo.updatePlanEvent(detail.plan.events[0].id, { done: true });

	// Re-importar cambiando fechas: el progreso previo debe mantenerse.
	const parsed2 = {
		...parsed1,
		end_date: '2026-11-06',
		prereqs: [
			{ ...parsed1.prereqs[0], due_date: '2026-10-30' },
			parsed1.prereqs[1],
		],
	};
	const res2 = repo.importPlan(poc.id, parsed2, { sourceFile: 'PoC_Empresa_v2.xlsx' });
	assert.equal(res2.updated, true);
	assert.equal(res2.preserved.prereqs, 1);
	assert.equal(res2.preserved.kpis, 1);
	detail = repo.getPoc(poc.id);
	assert.equal(detail.poc.target_end_date, '2026-11-06', 'actualiza fin previsto si coincidía con el plan anterior');
	assert.equal(detail.plan.prereqs[0].status, 'done');
	assert.equal(detail.plan.prereqs[0].notes, 'OK con IT');
	assert.equal(detail.plan.prereqs[0].due_date, '2026-10-30');
	assert.equal(detail.plan.kpis[0].result, 'pass');
	assert.equal(detail.plan.kpis[0].comments, 'Verificado');
	assert.equal(detail.plan.events[0].done, true);

	// Al avanzar al 2026-11-02, el fin previsto (2026-11-06) y Acceso API (2026-11-05) entran en alertas.
	at('2026-11-02T09:00:00');
	alerts = repo.pocPlanAlerts();
	assert.deepEqual(alerts.deadlines.map((d) => [d.poc_name, d.days]), [['Empresa 27', 4]]);
	assert.deepEqual(alerts.prereqs.map((p) => p.title), ['Acceso API']);

	repo.deletePlan(poc.id);
	assert.equal(repo.getPoc(poc.id).plan, null);
});

test('agenda multi-PoC: tareas, hitos del plan, prerrequisitos y RFPs en un rango de hasta 120 días', () => {
	const poc = repo.createPoc({ name: 'Empresa 27', company: 'Empresa 27', start_date: '2026-10-28', target_end_date: '2026-11-18' });
	const rfp = repo.createPoc({
		kind: 'rfp',
		name: 'Licitación Empresa 31',
		company: 'Metro',
		questions_deadline: '2026-11-02',
		submission_deadline: '2026-11-12',
		award_date: '2026-12-10',
	});
	const closedPoc = repo.createPoc({ name: 'Cerrada', start_date: '2026-10-29', target_end_date: '2026-11-05' });
	repo.setPocStatus(closedPoc.id, { status: 'won' });

	repo.createItem({ category: 'poc', poc_id: poc.id, title: 'Sesión técnica', due_date: '2026-10-30' });
	repo.createItem({ category: 'task', title: 'Lejana', due_date: '2026-12-20' });
	repo.importPlan(poc.id, {
		title: 'Plan Empresa 27',
		subtitle: null,
		kickoff_date: '2026-10-28',
		start_date: '2026-10-28',
		tests_end_date: '2026-11-18',
		end_date: '2026-11-18',
		summary: { key_dates: [], objectives: [], scope: [] },
		events: [
			{ date: '2026-10-29', phase: 'S0', title: 'Checkpoint técnico', kind: 'Hito' },
			{ date: '2026-12-05', phase: 'S3', title: 'Fuera de rango 30d', kind: 'Sesión' },
		],
		prereqs: [{ num: 1, title: 'Whitelisting', due_date: '2026-10-27', status: 'pending' }],
		kpis: [],
	});

	const ag = repo.agenda({ from: '2026-10-26', to: '2026-11-25' });
	assert.deepEqual(ag.items.map((i) => i.title), ['Sesión técnica']);
	assert.deepEqual(ag.plan_events.map((e) => e.title), ['Checkpoint técnico']);
	assert.deepEqual(ag.plan_prereqs.map((p) => p.title), ['Whitelisting']);
	assert.deepEqual(
		ag.milestones.map((m) => [m.poc_name, m.kind, m.date]),
		[
			['Empresa 27', 'poc_start', '2026-10-28'],
			['Licitación Empresa 31', 'rfp_questions', '2026-11-02'],
			['Licitación Empresa 31', 'rfp_submission', '2026-11-12'],
			['Empresa 27', 'poc_end', '2026-11-18'],
		],
	);

	// Al presentar la RFP, preguntas y entrega dejan de salir en agenda (se queda adjudicación si entra en rango).
	repo.setPocStatus(rfp.id, { status: 'submitted' });
	const agAfterSubmit = repo.agenda({ from: '2026-10-26', to: '2026-12-15' });
	assert.deepEqual(
		agAfterSubmit.milestones.filter((m) => m.poc_id === rfp.id).map((m) => m.kind),
		['rfp_award'],
	);

	assert.throws(() => repo.agenda({ from: '2026-11-10', to: '2026-11-01' }), /posterior/);
	assert.throws(() => repo.agenda({ from: '2026-10-01', to: '2027-03-01' }), /120 días/);
});

test('búsqueda global ampliada: plan de PoC, bloqueos, notas de cuenta/PoC y notas de PoC', () => {
	const poc = repo.createPoc({ name: 'Empresa 27', company: 'Empresa 27', notes: 'Tenant eu-west-1 con SSO Okta' });
	repo.addBlocker(poc.id, { title: 'Falta certificado SAML', owner_kind: 'client', notes: 'Revisar con seguridad' });
	repo.addNote({ poc_id: poc.id, body: 'Acordado piloto de smishing para noviembre' });
	repo.addNote({ company: 'Empresa 34', body: 'Reunión exploratoria de concienciación' });
	repo.importPlan(poc.id, {
		title: 'Plan Empresa 27',
		subtitle: null,
		kickoff_date: null,
		start_date: null,
		tests_end_date: null,
		end_date: null,
		summary: { key_dates: [], objectives: [], scope: [] },
		events: [{ date: '2026-10-29', phase: 'S1', title: 'Lanzamiento vishing', kind: 'Lanzamiento' }],
		prereqs: [{ num: 1, title: 'Whitelisting Defender', due_date: '2026-10-28', status: 'pending' }],
		kpis: [{ category: 'Reporting', name: 'Exportación CSV', how_to_verify: 'Panel', criteria: 'Exacto' }],
	});

	assert.equal(repo.search('okta').pocs.length, 1);
	assert.deepEqual(repo.search('defender').plan_hits.map((h) => [h.kind, h.title]), [['prereq', 'Whitelisting Defender']]);
	assert.deepEqual(repo.search('vishing').plan_hits.map((h) => [h.kind, h.title]), [['event', 'Lanzamiento vishing']]);
	assert.deepEqual(repo.search('exportacion').plan_hits.map((h) => [h.kind, h.title]), [['kpi', 'Exportación CSV']]);
	assert.deepEqual(repo.search('saml').blockers.map((b) => b.title), ['Falta certificado SAML']);
	assert.deepEqual(repo.search('smishing').notes.map((n) => n.poc_name), ['Empresa 27']);
	assert.deepEqual(repo.search('exploratoria').notes.map((n) => n.company), ['Empresa 34']);
});

test('estadísticas de preventa y RFPs: carga por owner, bloqueos, plazos y tasas de RFP', () => {
	// PoC 1: activa con owner Nombre 12, pasada de fin previsto (target 2026-10-20 vs today 2026-10-26) y con bloqueo abierto.
	const p1 = repo.createPoc({ name: 'PoC 1', country: 'ES', owner: 'Nombre 12', start_date: '2026-10-10', target_end_date: '2026-10-20', amount: 10000, currency: 'EUR' });
	repo.addBlocker(p1.id, { title: 'Falta DNS', owner_kind: 'client' });

	// PoC 2: finalizada en plazo (-2 días), con bloqueo ya resuelto.
	const p2 = repo.createPoc({ name: 'PoC 2', country: 'MX', owner: 'Nombre 13', start_date: '2026-10-01', target_end_date: '2026-10-22' });
	const b2 = repo.addBlocker(p2.id, { title: 'Bug API', owner_kind: 'engineering' });
	at('2026-10-20T12:00:00');
	repo.resolveBlocker(b2.id, { resolved: true });
	repo.setPocStatus(p2.id, { status: 'finished' });

	// PoC 3: ganada 4 días tarde.
	at('2026-10-24T12:00:00');
	const p3 = repo.createPoc({ name: 'PoC 3', country: 'ES', owner: 'Nombre 12', start_date: '2026-10-05', target_end_date: '2026-10-20' });
	repo.setPocStatus(p3.id, { status: 'won' });

	// RFPs
	const r1 = repo.createPoc({ kind: 'rfp', name: 'RFP 1', country: 'ES', amount: 30000, currency: 'EUR' });
	at('2026-10-26T10:00:00');
	repo.setPocStatus(r1.id, { status: 'submitted', date: '2026-10-26' });
	const r2 = repo.createPoc({ kind: 'rfp', name: 'RFP 2', country: 'ES', amount: 50000, currency: 'EUR' });
	repo.setPocStatus(r2.id, { status: 'won' });
	const r3 = repo.createPoc({ kind: 'rfp', name: 'RFP 3', country: 'MX', amount: 20000, currency: 'USD' });
	repo.setPocStatus(r3.id, { status: 'declined' });

	const s = repo.stats(12);
	assert.deepEqual(s.presales.by_owner.map((o) => [o.owner, o.total]), [['Nombre 12', 1], ['Nombre 13', 1]]);
	assert.equal(s.presales.schedule.measured, 2);
	assert.equal(s.presales.schedule.on_time, 1);
	assert.equal(s.presales.schedule.late, 1);
	assert.equal(s.presales.schedule.avg_deviation_days, 1); // (-2 + 4) / 2
	assert.equal(s.presales.schedule.overdue_active, 1);
	assert.equal(s.presales.blockers.open, 1);
	assert.equal(s.presales.blockers.resolved, 1);

	assert.equal(s.rfps.submitted, 1);
	assert.equal(s.rfps.won, 1);
	assert.equal(s.rfps.declined, 1);
	assert.equal(s.rfps.win_rate, 100);
	assert.equal(s.rfps.avg_prep_days, 2); // 2026-10-24 -> 2026-10-26

	const sEs = repo.stats(12, 'iberia');
	assert.equal(sEs.rfps.declined, 0, 'el filtro por región también aplica a RFPs y preventa');
	assert.equal(sEs.presales.blockers.open, 1);
	assert.equal(sEs.presales.blockers.resolved, 0);
});

test('razones de pérdida: varias, la primera es la principal; se cambian, se borran al reabrir y salen en estadísticas', () => {
	const a = repo.createPoc({ name: 'PoC A', country: 'ES', amount: 10000, currency: 'EUR' });
	const b = repo.createPoc({ name: 'PoC B', country: 'MX', amount: 5000, currency: 'USD' });
	const c = repo.createPoc({ name: 'PoC C', country: 'ES' });
	const r = repo.createPoc({ kind: 'rfp', name: 'RFP X', country: 'ES', amount: 30000, currency: 'EUR' });

	assert.throws(() => repo.setPocStatus(a.id, { status: 'lost', reasons: ['caro'] }), /Razón no válida/);
	assert.equal(repo.getPoc(a.id).poc.status, 'active', 'con una razón no válida no cambia nada');
	let p = repo.setPocStatus(a.id, { status: 'lost', reasons: ['budget', 'features', 'budget'], note: 'Se iban un 30% por encima' });
	assert.deepEqual(p.outcome_reasons, ['budget', 'features']);
	assert.equal(p.outcome_note, 'Se iban un 30% por encima');
	const lostEntry = () => repo.getPoc(a.id).activity.find((x) => x.kind === 'lost');
	assert.deepEqual(lostEntry().meta, { reasons: ['budget', 'features'] });
	assert.equal(lostEntry().body, 'Se iban un 30% por encima');

	p = repo.setOutcome(a.id, { reasons: ['competitor', 'budget'], note: '', competitor: ' Rival 1 ,Rival 2, Rival 1' });
	assert.deepEqual(p.outcome_reasons, ['competitor', 'budget']);
	assert.equal(p.outcome_note, null);
	assert.equal(p.competitor, 'Rival 1, Rival 2');
	assert.deepEqual(lostEntry().meta, { reasons: ['competitor', 'budget'], competitor: 'Rival 1, Rival 2' }, 'el historial sigue a lo vigente');
	assert.equal(lostEntry().body, null);
	assert.equal(repo.getPoc(a.id).activity.filter((x) => x.kind === 'lost').length, 1);

	repo.setPocStatus(b.id, { status: 'lost', reasons: ['budget'] });
	repo.setPocStatus(c.id, { status: 'lost' }); // sin razones
	assert.throws(() => repo.setOutcome(r.id, { reasons: ['budget'] }), /ganada, perdida o descartada/);
	repo.setPocStatus(r.id, { status: 'lost', reasons: ['technical'], competitor: 'rival 1' });

	const s = repo.stats(12);
	assert.deepEqual(
		s.poc_reasons.lost.map((x) => [x.reason, x.n, x.main]),
		[['budget', 2, 1], ['competitor', 1, 1], ['none', 1, 1]],
	);
	assert.deepEqual(s.poc_reasons.lost[0].amounts, [{ currency: 'USD', value: 5000 }], 'el importe solo cuenta en la principal');
	assert.deepEqual(s.poc_reasons.lost[1].amounts, [{ currency: 'EUR', value: 10000 }]);
	assert.deepEqual(s.rfps.reasons.lost.map((x) => [x.reason, x.n]), [['technical', 1]]);
	assert.deepEqual(s.competitors.map((x) => [x.name, x.lost, x.pocs, x.rfps]), [['Rival 1', 2, 1, 1], ['Rival 2', 1, 1, 0]]);
	assert.deepEqual(repo.suggestions().competitors, ['Rival 1', 'Rival 2']);
	assert.deepEqual(repo.stats(12, 'latam').poc_reasons.lost.map((x) => x.reason), ['budget'], 'respeta la región');

	p = repo.setPocStatus(a.id, { status: 'active' });
	assert.deepEqual(p.outcome_reasons, [], 'al reabrirla se borran las razones');
	assert.equal(p.competitor, 'Rival 1, Rival 2', 'el competidor se conserva');
});

test('razones al ganar y al descartar: cada desenlace tiene su lista', () => {
	const a = repo.createPoc({ name: 'PoC A', country: 'ES' });
	const r = repo.createPoc({ kind: 'rfp', name: 'RFP X', country: 'ES' });
	repo.setPocStatus(a.id, { status: 'won', body: 'Firmado' });
	let p = repo.setOutcome(a.id, { reasons: ['usability', 'price'] });
	assert.deepEqual(p.outcome_reasons, ['usability', 'price']);
	const entry = repo.getPoc(a.id).activity.find((x) => x.kind === 'won');
	assert.equal(entry.body, 'Firmado', 'sin detalle nuevo, el del historial se queda');
	assert.deepEqual(entry.meta, { reasons: ['usability', 'price'] });
	assert.throws(() => repo.setOutcome(a.id, { reasons: ['no_decision'] }), /Razón no válida/);

	p = repo.setPocStatus(r.id, { status: 'declined', reasons: ['directed'] });
	assert.deepEqual(p.outcome_reasons, ['directed']);
	const s = repo.stats(12);
	assert.deepEqual(s.poc_reasons.won.map((x) => x.reason), ['usability', 'price']);
	assert.deepEqual(s.rfps.reasons.declined.map((x) => x.reason), ['directed']);
	p = repo.setPocStatus(r.id, { status: 'lost' });
	assert.deepEqual(p.outcome_reasons, [], 'al cambiar de desenlace las razones de antes no valen');
});

test('migración 019: el motivo único de antes pasa a ser la razón principal, también en el historial', () => {
	const db = openDb(':memory:');
	const r = createRepo(db, { now: () => clock });
	const poc = r.createPoc({ name: 'Empresa 25' });
	r.setPocStatus(poc.id, { status: 'lost', reasons: ['timing'], note: 'En 2027' });
	// Se deja la base como estaba en la 018.
	db.exec('DROP VIEW v_week_log');
	for (const c of ['outcome_reasons', 'outcome_note', 'competitor', 'expected_close_date']) db.exec(`ALTER TABLE pocs DROP COLUMN ${c}`);
	db.exec(`ALTER TABLE pocs ADD COLUMN lost_reason TEXT; ALTER TABLE pocs ADD COLUMN lost_reason_note TEXT;
		UPDATE pocs SET lost_reason = 'timing', lost_reason_note = 'En 2027';
		UPDATE activity SET meta = '{"reason":"timing"}' WHERE kind = 'lost'`);
	db.pragma('user_version = 18');
	migrate(db);
	const d = r.getPoc(poc.id);
	assert.deepEqual(d.poc.outcome_reasons, ['timing']);
	assert.equal(d.poc.outcome_note, 'En 2027');
	assert.deepEqual(d.activity.find((x) => x.kind === 'lost').meta, { reasons: ['timing'] });
	assert.deepEqual(r.getWeek('2026-W44').poc_events[0].meta, { reasons: ['timing'] }, 'y llega al resumen de la semana');
});

test('al cerrar: las tareas abiertas se completan, se borran, pasan a la cuenta o se dejan', () => {
	const make = (name, company = name) => {
		const poc = repo.createPoc({ name, company });
		const todo = repo.createItem({ category: 'poc', poc_id: poc.id, title: 'Enviar oferta' });
		const sub = repo.createItem({ parent_id: todo.id, title: 'Pedir precios' });
		const chase = repo.createItem({ category: 'poc', poc_id: poc.id, title: 'Preguntar' });
		repo.touchItem(chase.id, { channel: 'email' });
		return { poc, todo, sub, chase };
	};
	const item = (x) => repo.getItem(x.id).item;

	const a = make('Empresa A');
	repo.setPocStatus(a.poc.id, { status: 'won', open_tasks: 'complete' });
	assert.deepEqual([item(a.todo).state, item(a.sub).state, item(a.chase).state], ['done', 'done', 'done']);

	const b = make('Empresa B');
	repo.setPocStatus(b.poc.id, { status: 'lost', open_tasks: 'delete' });
	assert.ok(item(b.todo).deleted_at && item(b.chase).deleted_at, 'a la papelera');

	const c = make('Empresa C');
	repo.setPocStatus(c.poc.id, { status: 'lost', open_tasks: 'account' });
	assert.deepEqual([item(c.todo).category, item(c.todo).company, item(c.todo).poc_id], ['task', 'Empresa C', null]);
	assert.deepEqual([item(c.chase).category, item(c.chase).state], ['followup', 'waiting'], 'lo que se perseguía sigue como follow-up');
	assert.equal(item(c.sub).poc_id, null, 'las subtareas van con su tarea');

	const d = make('Empresa D');
	repo.setPocStatus(d.poc.id, { status: 'won' });
	assert.equal(item(d.todo).state, 'todo', 'sin decir nada, se quedan');
	assert.equal(item(d.todo).poc_id, d.poc.id);

	const e = make('Sin empresa', '');
	assert.throws(() => repo.setPocStatus(e.poc.id, { status: 'lost', open_tasks: 'account' }), /empresa/);
	assert.equal(repo.getPoc(e.poc.id).poc.status, 'active', 'si no se puede, no se cierra a medias');
	assert.throws(() => repo.setPocStatus(e.poc.id, { status: 'lost', open_tasks: 'quemar' }), /tareas abiertas/);
});

test('al perderla se puede programar el follow-up para retomarla', () => {
	const poc = repo.createPoc({ name: 'Empresa A', company: 'Empresa A' });
	repo.addPocAdmin(poc.id, { name: 'Nombre 1', kind: 'main' });
	repo.setPocStatus(poc.id, { status: 'lost', reasons: ['timing'], recontact_date: '2027-01-26' });
	const [fup] = repo.listItems('followups').items;
	assert.deepEqual([fup.title, fup.company, fup.contact, fup.due_date, fup.poc_id], ['Retomar Empresa A', 'Empresa A', 'Nombre 1', '2027-01-26', null]);
	assert.match(fup.notes, /Aplazado/);
	const other = repo.createPoc({ name: 'Empresa B' });
	assert.throws(() => repo.setPocStatus(other.id, { status: 'won', recontact_date: '2027-01-26' }), /perdida/);
});

test('estadísticas: lo concluido cuenta solo si se cerró en el periodo; lo que está en curso, siempre', () => {
	at('2026-03-02T10:00:00');
	const old = repo.createPoc({ name: 'Vieja', country: 'ES', partner: 'Partner 1', amount: 1000, currency: 'EUR' });
	const live = repo.createPoc({ name: 'En curso', country: 'ES', partner: 'Partner 1' });
	const rfp = repo.createPoc({ kind: 'rfp', name: 'RFP vieja', country: 'ES' });
	repo.setPocStatus(old.id, { status: 'won', reasons: ['price'], competitor: 'Rival 1' });
	repo.setPocStatus(rfp.id, { status: 'lost', reasons: ['budget'] });
	at('2026-10-26T10:00:00');
	repo.setPocStatus(repo.createPoc({ name: 'Nueva', country: 'ES', partner: 'Partner 1' }).id, { status: 'lost', reasons: ['budget'] });

	const short = repo.stats(12);
	assert.deepEqual([short.pocs.active, short.pocs.won, short.pocs.lost, short.pocs.win_rate], [1, 0, 1, 0]);
	assert.deepEqual([short.rfps.lost, short.competitors.length, short.partners[0].won, short.partners[0].open], [0, 0, 0, 1]);
	const long = repo.stats(52);
	assert.deepEqual([long.pocs.active, long.pocs.won, long.pocs.lost, long.pocs.win_rate], [1, 1, 1, 50]);
	assert.deepEqual([long.rfps.lost, long.competitors[0].won, long.partners[0].won], [1, 1, 1]);
	assert.ok(live);
});

test('pausa: la fecha para retomarla tiene que ser futura y se puede cambiar', () => {
	const poc = repo.createPoc({ name: 'Empresa A' });
	assert.throws(() => repo.setPocStatus(poc.id, { status: 'paused', paused_until: '2026-10-26' }), /posterior a hoy/);
	repo.setPocStatus(poc.id, { status: 'paused', paused_until: '2026-11-10' });
	assert.equal(repo.setPocStatus(poc.id, { status: 'paused', paused_until: '2026-12-01' }).paused_until, '2026-12-01');
	at('2026-12-01T08:00:00');
	assert.equal(repo.housekeeping(), 1);
	assert.equal(repo.getPoc(poc.id).poc.status, 'active');
});

test('cierre previsto a mano: sale en «Cierres previstos por mes»; el del deal enlazado manda', () => {
	const poc = repo.createPoc({ name: 'Empresa A', country: 'ES' });
	assert.throws(() => repo.updatePoc(poc.id, { expected_close_date: 'pronto' }), /cierre prevista/);
	assert.equal(repo.updatePoc(poc.id, { expected_close_date: '2026-12-15' }).expected_close_date, '2026-12-15');
	const month = (m) => repo.stats(12).closes.find((c) => c.month === m).iberia;
	assert.equal(month('2026-12'), 1);
	repo.applyHubspotDeal(poc.id, { id: '1', name: 'Deal', closeDate: '2027-01-20' });
	assert.deepEqual([month('2026-12'), month('2027-01')], [0, 1]);
});

test('decisiones pendientes: PoCs finalizadas hace días y RFPs con la adjudicación pasada', () => {
	const poc = repo.createPoc({ name: 'Empresa A', company: 'Empresa A', country: 'ES' });
	const rfp = repo.createPoc({ kind: 'rfp', name: 'RFP 1', company: 'Empresa B', country: 'ES', award_date: '2026-10-30' });
	const draft = repo.createPoc({ kind: 'rfp', name: 'RFP sin presentar', country: 'ES', award_date: '2026-10-30' });
	repo.setPocStatus(poc.id, { status: 'finished' });
	repo.setPocStatus(rfp.id, { status: 'submitted' });
	at('2026-10-30T10:00:00');
	assert.deepEqual(repo.pendingDecisions(), [], 'el mismo día todavía no');
	at('2026-11-10T10:00:00');
	assert.deepEqual(repo.pendingDecisions().map((x) => [x.id, x.since, x.days]), [[poc.id, '2026-10-26', 15], [rfp.id, '2026-10-30', 11]]);
	assert.ok(!repo.stalePocs().some((x) => x.id === rfp.id), 'no sale además como «sin movimiento»');
	assert.ok(repo.stalePocs().some((x) => x.id === draft.id));

	repo.snoozeStalePoc(rfp.id, '2026-11-17');
	repo.createItem({ category: 'followup', title: 'Preguntar', company: 'Empresa A', due_date: '2026-11-12' });
	assert.deepEqual(repo.pendingDecisions(), [], 'ni lo silenciado ni lo que ya tiene algo con fecha');
});

test('IDs de HubSpot en Ajustes: solo números, y sin owner no se buscan deals', async () => {
	assert.equal(repo.getSettings().hubspot_owner_id, '');
	repo.setSettings({ hubspot_owner_id: ' 123 ', hubspot_pipeline_id: '456' });
	assert.equal(repo.getSettings().hubspot_owner_id, '123');
	assert.equal(repo.getSettings().hubspot_pipeline_id, '456');
	assert.throws(() => repo.setSettings({ hubspot_owner_id: 'abc' }), /solo números/);
	repo.setSettings({ hubspot_pipeline_id: '' });
	assert.equal(repo.getSettings().hubspot_pipeline_id, '');
	await assert.rejects(() => searchDeals('', null, {}), /owner ID/);
	const deal = { id: 7, properties: { dealname: 'Deal 1', dealstage: '11', amount: '100' } };
	assert.equal(mapDeal(deal, null, { 11: 'PoC' }).stage, 'PoC');
	assert.equal(mapDeal(deal, null).stage, '11', 'sin nombres de etapa, el ID');
});

test('etapas de HubSpot a mano: se validan y se guardan limpias', async () => {
	assert.deepEqual(repo.getSettings().hubspot_stages, []);
	repo.setSettings({ hubspot_stages: [{ id: ' 11 ', name: ' PoC ' }, { id: '', name: '' }, { id: 'closedwon', name: 'Win' }] });
	assert.deepEqual(repo.getSettings().hubspot_stages, [{ id: '11', name: 'PoC' }, { id: 'closedwon', name: 'Win' }]);
	assert.throws(() => repo.setSettings({ hubspot_stages: [{ id: '11', name: 'A' }, { id: '11', name: 'B' }] }), /repetida/);
	assert.throws(() => repo.setSettings({ hubspot_stages: [{ id: '12', name: '' }] }), /Falta el nombre/);
	assert.throws(() => repo.setSettings({ hubspot_stages: [{ id: 'a b', name: 'X' }] }), /ID de una etapa/);
	assert.throws(() => repo.setSettings({ hubspot_stages: 'PoC' }), /Formato/);
});

test('cuentas a mano: se crean sin tareas, no se duplican y solo se quitan mientras estén vacías', () => {
	const acc = repo.createAccount({ name: 'Empresa 40', hubspot: '987' });
	assert.equal(acc.name, 'Empresa 40');
	assert.equal(acc.manual, true);
	assert.equal(acc.hubspot_company_id, '987');
	assert.ok(repo.listAccounts().some((a) => a.key === 'empresa 40'), 'sale en Cuentas sin tener nada');
	assert.equal(repo.getAccount('empresa 40').open.length, 0);
	assert.throws(() => repo.createAccount({ name: 'EMPRESA 40' }), /ya está en Cuentas/);
	assert.throws(() => repo.createAccount({ name: '  ' }), /nombre/);

	repo.createItem({ category: 'task', title: 'Llamar', company: 'Empresa 41' });
	assert.throws(() => repo.createAccount({ name: 'Empresa 41' }), /ya está en Cuentas/, 'una que sale sola tampoco');
	assert.throws(() => repo.deleteAccount('Empresa 41'), /creadas a mano/);

	// Con un enlace de HubSpot (fila en accounts sin manual) una cuenta que sale sola no se vuelve manual.
	repo.setAccountHubspot('Empresa 41', '555');
	assert.equal(repo.listAccounts().find((a) => a.key === 'empresa 41').manual, false);

	repo.createItem({ category: 'task', title: 'Preparar demo', company: 'Empresa 40' });
	assert.throws(() => repo.deleteAccount('Empresa 40'), /ya tiene/);

	repo.createAccount({ name: 'Empresa 42' });
	repo.deleteAccount('Empresa 42');
	assert.ok(!repo.listAccounts().some((a) => a.key === 'empresa 42'));
});

test('partners: guardados y los que salen de las PoCs, con alias, renombrado y ficha', () => {
	const p1 = repo.createPoc({ name: 'PoC 1', company: 'Empresa 50', partner: 'Partner A' });
	repo.createPoc({ name: 'PoC 2', company: 'Empresa 51', partner: 'partner a' });
	repo.createPoc({ name: 'RFP 1', kind: 'rfp', company: 'Empresa 52', partner: 'Partner B Corto' });
	repo.createPoc({ name: 'PoC 3', company: 'Empresa 53', partner: 'Partner C' });

	// Sin guardar nada, salen de las PoCs (agrupando mayúsculas y acentos).
	let list = repo.listPartners();
	assert.deepEqual(
		list.map((p) => [p.name, p.saved, p.pocs.length]),
		[
			['Partner A', false, 2],
			['Partner B Corto', false, 1],
			['Partner C', false, 1],
		],
	);

	// Guardado con un alias: recoge la RFP que lo escribe de otra forma.
	const b = repo.createPartner({ name: 'Partner B', aliases: 'Partner B Corto, partner b', hubspot_value: 'Partner B / Grupo' });
	assert.deepEqual(b.aliases, ['Partner B Corto']);
	assert.equal(b.pocs.length, 1);
	assert.equal(b.open_rfps, 1);
	assert.deepEqual(b.accounts.map((a) => a.name), ['Empresa 52']);
	assert.throws(() => repo.createPartner({ name: 'partner b corto' }), /ya está en Partners/);
	assert.equal(repo.partnerKeyOf('Partner B / Grupo'), 'partner b', 'su valor de HubSpot también lo identifica');

	// Un partner guardado sin PoCs también sale; las sugerencias lo incluyen.
	repo.createPartner({ name: 'Partner D' });
	list = repo.listPartners();
	assert.ok(list.some((p) => p.name === 'Partner D' && p.saved && p.pocs.length === 0));
	assert.ok(!list.some((p) => p.name === 'Partner B Corto'));
	assert.ok(repo.suggestions().partners.includes('Partner D'));

	// Editar uno que solo salía de las PoCs lo guarda; renombrarlo deja el nombre anterior como alias.
	const a = repo.updatePartner('partner a', { name: 'Partner A Global', notes: 'Socio principal en la zona' });
	assert.equal(a.saved, true);
	assert.equal(a.pocs.length, 2);
	assert.deepEqual(a.aliases, ['Partner A']);
	assert.equal(repo.getPartner('Partner A').name, 'Partner A Global');
	assert.equal(repo.search('global').partners[0], 'Partner A Global');

	// Contactos del partner y lo que espera respuesta del partner.
	repo.addPocAdmin(p1.id, { name: 'Nombre 60', email: 'nombre60@partner.test', kind: 'partner' });
	const item = repo.createItem({ category: 'poc', poc_id: p1.id, title: 'Pedir credenciales al partner' });
	repo.touchItem(item.id, { channel: 'email' });
	const detail = repo.getPartner('Partner A Global');
	assert.deepEqual(detail.contacts.map((c) => [c.name, c.pocs.length]), [['Nombre 60', 1]]);
	assert.deepEqual(detail.partner_items.map((i) => i.title), ['Pedir credenciales al partner']);
	assert.ok(detail.waiting_since);

	// Quitarlo borra sus datos, no sus PoCs: vuelve a salir como sin guardar.
	repo.deletePartner('Partner A Global');
	assert.equal(repo.getPartner('Partner A').saved, false);
	assert.throws(() => repo.getPartner('Nadie'), /no existe/);
	assert.throws(() => repo.deletePartner('Partner C'), /no existe/, 'uno sin guardar no se quita');
});

test('renombrar una cuenta: cambia en tareas, PoCs y notas y se lleva sus datos; con merge se junta con otra', () => {
	repo.createItem({ category: 'task', title: 'Llamar', company: 'Empresa 70' });
	const poc = repo.createPoc({ name: 'PoC 70', company: 'empresa 70' });
	repo.addNote({ body: 'Reunión', company: 'Empresa 70' });
	repo.setAccountHubspot('Empresa 70', '700');
	repo.setAccountDeal('Empresa 70', true);

	const acc = repo.renameAccount('Empresa 70', { name: 'Empresa Setenta' });
	assert.equal(acc.name, 'Empresa Setenta');
	assert.equal(acc.hubspot_company_id, '700');
	assert.equal(acc.deal_open, true);
	assert.equal(repo.getPoc(poc.id).poc.company, 'Empresa Setenta');
	assert.ok(!repo.listAccounts().some((a) => a.key === 'empresa 70'));
	assert.equal(repo.getAccount('Empresa Setenta').activity.length, 1);
	assert.throws(() => repo.renameAccount('Empresa Setenta', { name: ' ' }), /nombre/);

	repo.createItem({ category: 'task', title: 'Otra', company: 'Empresa 71' });
	repo.setAccountLocation('Empresa 71', { country: 'PE', region: null, city: null });
	assert.throws(() => repo.renameAccount('Empresa 71', { name: 'empresa setenta' }), /Ya hay una cuenta/);
	const merged = repo.renameAccount('Empresa 71', { name: 'empresa setenta', merge: true });
	assert.equal(merged.name, 'Empresa Setenta', 'se queda el nombre de la cuenta de destino');
	assert.equal(merged.hubspot_company_id, '700');
	assert.equal(merged.country, 'PE', 'lo que le faltaba lo toma de la otra');
	assert.equal(repo.getAccount('Empresa Setenta').open.length, 2);
	assert.ok(!repo.listAccounts().some((a) => a.key === 'empresa 71'));
});

test('partners: nombrarlo en una tarea o nota lo asocia a su ficha, y sus cuentas salen de PoCs, menciones y a mano', () => {
	repo.createPartner({ name: 'Partner Gamma', aliases: 'Gamma', hubspot_value: 'Partner Gamma / Delta Sec' });
	repo.createPoc({ name: 'PoC 80', company: 'Empresa 80', partner: 'Gamma' });
	const t = repo.createItem({ category: 'task', title: 'Pedir a gamma el precio para Empresa 81', company: 'Empresa 81' });
	repo.createItem({ category: 'task', title: 'Gammaray no es un partner', company: 'Empresa 82' });
	repo.addNote({ body: 'Delta Sec confirma el margen', company: 'Empresa 83' });
	// Una nota sin empresa vale si nombra a un partner; si no nombra a ninguno, no.
	repo.addNote({ body: 'Comida con Partner Gamma' });
	assert.throws(() => repo.addNote({ body: 'Comida con alguien' }), /partner de la nota/);

	const p = repo.getPartner('Partner Gamma');
	assert.deepEqual(p.mentioned_items.map((i) => i.id), [t.id]);
	assert.equal(p.activity.length, 2);
	assert.deepEqual(p.mentions, { items: 1, notes: 2 });
	assert.deepEqual(
		p.accounts.map((a) => [a.name, a.partner_via]).sort((x, y) => x[0].localeCompare(y[0])),
		[
			['Empresa 80', ['poc']],
			['Empresa 81', ['mention']],
			['Empresa 83', ['mention']],
		],
	);

	// A mano: una cuenta que no existe se crea; se puede quitar.
	repo.linkPartnerAccount('Gamma', 'Empresa 84');
	repo.linkPartnerAccount('Partner Gamma', 'Empresa 80');
	const linked = repo.getPartner('Partner Gamma').accounts;
	assert.deepEqual(linked.find((a) => a.name === 'Empresa 84').partner_via, ['manual']);
	assert.deepEqual(linked.find((a) => a.name === 'Empresa 80').partner_via, ['poc', 'manual']);
	assert.deepEqual(repo.getAccount('Empresa 84').partners.map((x) => [x.name, x.via]), [['Partner Gamma', ['manual']]]);
	assert.deepEqual(repo.getAccount('Empresa 81').partners.map((x) => x.name), ['Partner Gamma']);

	// Renombrar la cuenta se lleva el enlace.
	repo.renameAccount('Empresa 84', { name: 'Empresa 85' });
	assert.ok(repo.getPartner('Partner Gamma').accounts.some((a) => a.name === 'Empresa 85' && a.partner_via.includes('manual')));
	repo.unlinkPartnerAccount('Partner Gamma', 'Empresa 85');
	assert.ok(!repo.getPartner('Partner Gamma').accounts.some((a) => a.name === 'Empresa 85'));

	// Para detectar al escribir: todas sus formas, las más largas primero.
	const terms = repo.suggestions().partner_terms.filter((x) => x.name === 'Partner Gamma').map((x) => x.term);
	assert.deepEqual(terms, ['partner gamma / delta sec', 'partner gamma', 'delta sec', 'gamma']);
});

test('estadísticas por partner: en curso, ganadas, perdidas, éxito e importes; las RFPs descartadas no cuentan', () => {
	repo.createPartner({ name: 'Partner Eta', aliases: 'Eta' });
	const a = repo.createPoc({ name: 'PoC 90', company: 'Empresa 90', partner: 'Eta', country: 'ES', amount: 10000, currency: 'EUR' });
	const b = repo.createPoc({ name: 'PoC 91', company: 'Empresa 91', partner: 'Partner Eta', country: 'PE', amount: 5000, currency: 'USD' });
	repo.createPoc({ name: 'PoC 92', company: 'Empresa 92', partner: 'Partner Eta', country: 'ES', amount: 3000, currency: 'EUR' });
	const r = repo.createPoc({ name: 'RFP 90', kind: 'rfp', company: 'Empresa 93', partner: 'Partner Eta', country: 'ES' });
	repo.setPocStatus(a.id, { status: 'won' });
	repo.setPocStatus(b.id, { status: 'lost' });
	repo.setPocStatus(r.id, { status: 'declined' });

	const eta = repo.stats(12).partners.find((x) => x.name === 'Partner Eta');
	assert.deepEqual([eta.total, eta.open, eta.won, eta.lost, eta.win_rate], [4, 1, 1, 1, 50]);
	assert.deepEqual(eta.won_amounts, [{ currency: 'EUR', value: 10000 }]);
	assert.deepEqual(eta.open_amounts, [{ currency: 'EUR', value: 3000 }]);
	const iberia = repo.stats(12, 'iberia').partners.find((x) => x.name === 'Partner Eta');
	assert.deepEqual([iberia.total, iberia.lost, iberia.win_rate], [3, 0, 100]);
});
