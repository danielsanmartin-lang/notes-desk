// Siembra data/dev.db con datos de ejemplo para desarrollar: empresas, personas y emails inventados a propósito
// («Empresa 1», «Nombre 1 Apellido 1», @example.com). Las fechas son relativas a hoy. Borra la dev.db anterior.
// La DB real no se toca.
//   npm run seed

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.js';
import { createRepo } from '../server/repo.js';
import { addDays, toDateStr } from '../shared/dates.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dbPath = path.join(root, 'data', 'dev.db');
for (const f of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) fs.rmSync(f, { force: true });

const today = toDateStr(new Date());
const day = (offset) => addDays(today, offset);
let clock = new Date();
const at = (offset, time = '10:00') => {
	clock = new Date(`${day(offset)}T${time}:00`);
};
const repo = createRepo(openDb(dbPath), { now: () => clock });

// ── Follow-ups ──
at(-18);
const preguntas = repo.createItem({
	category: 'followup',
	title: 'Empresa 2: respuesta a las preguntas de la PoC',
	company: 'Empresa 2',
	contact: 'Nombre 2',
	channel: 'email',
	notes: 'Están en PoC. Nombre 2 mandó una lista de preguntas.',
});
at(-17, '12:30');
repo.touchItem(preguntas.id, { channel: 'email', body: 'Contestadas todas sus preguntas', next_date: day(-10) });
at(-10, '09:15');
repo.touchItem(preguntas.id, { channel: 'email', body: 'Follow-up enviado', next_date: day(0) });

at(-3);
repo.createItem({
	category: 'followup',
	title: 'Llamar a Nombre 3 Apellido 3: ¿van al evento?',
	company: 'Empresa 3',
	contact: 'Nombre 3 Apellido 3',
	channel: 'call',
	due_date: day(0),
});
repo.createItem({
	category: 'followup',
	title: 'Llamar a Nombre 4 Apellido 4',
	company: 'Empresa 4',
	contact: 'Nombre 4 Apellido 4',
	channel: 'call',
	due_date: day(0),
	notes: 'Si no contesta, mensaje breve: dos líneas, nada más.',
	message_template: 'Hola, Nombre 4.\nTe escribo por lo de la PoC, ¿qué tal?',
});

at(-14);
const slots = repo.createItem({
	category: 'followup',
	title: 'Empresa 5: slots con seguridad',
	company: 'Empresa 5',
	channel: 'email',
	notes: 'Tiene que coordinar fechas con su equipo y me mandará huecos.',
});
const precio = repo.createItem({ parent_id: slots.id, title: 'Preparar precio' });
at(-12);
repo.completeItem(precio.id);
at(-11, '11:00');
repo.touchItem(slots.id, { channel: 'email', body: 'FUP', next_date: day(0) });
at(0, '09:05');
repo.touchItem(slots.id, { channel: 'email', body: 'FUP', next_date: day(3) });

// ── Tareas ──
at(-5);
repo.createItem({ category: 'task', title: 'Empresa 6: consultar con Nombre 5', company: 'Empresa 6' });
at(-4);
repo.createItem({ category: 'task', title: 'Revisar los deals de LATAM en HubSpot', due_date: day(1), flagged: true });
at(-6);
const reagendar = repo.createItem({ category: 'task', title: 'Pedir a Nombre 6 que reagende Empresa 7 y Empresa 8', contact: 'Nombre 6' });
at(0, '09:20');
repo.addNote({ item_id: reagendar.id, body: 'Reagendadas' });
repo.completeItem(reagendar.id);

// ── PoCs ──
at(-9);
const poc1 = repo.createPoc({ name: 'Empresa 1', company: 'Empresa 1', country: 'CO', owner: 'Nombre 0 Apellido 0', start_date: day(7) });
repo.addPocAdmin(poc1.id, { kind: 'main', name: 'Nombre 1 Apellido 1', role: 'Responsable de seguridad', email: 'nombre1@empresa1.example.com' });
repo.addPocAdmin(poc1.id, { name: 'Nombre 7 Apellido 7', role: 'Analista' });
const escribir = repo.createItem({ category: 'poc', poc_id: poc1.id, title: 'Escribir a Nombre 1 Apellido 1 para confirmar la PoC', contact: 'Nombre 1' });
at(-1, '17:00');
repo.completeItem(escribir.id);
at(-1, '17:05');
const confirmar = repo.createItem({ category: 'poc', poc_id: poc1.id, title: 'Confirmar la PoC con Nombre 1', contact: 'Nombre 1' });
at(0, '09:30');
repo.touchItem(confirmar.id, { channel: 'whatsapp', body: 'Enviado WhatsApp', next_date: day(2) });
at(0, '09:31');
repo.createItem({ category: 'poc', poc_id: poc1.id, title: 'Preparar el kickoff de la PoC' });

at(-12);
const poc2 = repo.createPoc({ name: 'Proyecto 9', company: 'Empresa 9', country: 'AR', owner: 'Nombre 0 Apellido 0', start_date: day(-5) });
repo.addPocAdmin(poc2.id, { name: 'Nombre 8', role: 'IT', email: 'nombre8@empresa9.example.com' });
const llamada = repo.createItem({ category: 'poc', poc_id: poc2.id, title: 'Escribir a Nombre 8 para agendar la llamada de la PoC', contact: 'Nombre 8' });
at(-8);
repo.touchItem(llamada.id, { channel: 'email', body: 'Escrito a Nombre 8', next_date: day(-5) });
at(-5);
repo.replyItem(llamada.id, { body: 'Le llama Nombre 9, que lo conoce', complete: true });
at(-2);
repo.setPocStatus(poc2.id, { status: 'paused', paused_until: addDays(today, 70), body: 'No harán la PoC hasta el próximo trimestre' });

// ── Más PoCs, para ver Iberia / LATAM, importes y concluidas ──
repo.updatePoc(poc1.id, { amount: 15000, currency: 'USD' });
at(-40);
const poc3 = repo.createPoc({ name: 'Empresa 10 (Partner 1)', company: 'Empresa 10', country: 'ES', partner: 'Partner 1', owner: 'Nombre 0 Apellido 0', start_date: day(-38) });
repo.addPocAdmin(poc3.id, { kind: 'partner', name: 'Nombre 10', role: 'Account manager', email: 'nombre10@partner1.example.com' });
repo.applyHubspotDeal(poc3.id, { id: '900000000001', name: 'Empresa 10 (Partner 1) - 2026 - Spain', stage: 'PoC', amount: 20000, currency: 'EUR', closeDate: day(35) });
repo.createItem({ category: 'poc', poc_id: poc3.id, title: 'FUP con Nombre 10 de Partner 1 si no hay noticias', due_date: day(3) });
at(-14);
repo.createPoc({ name: 'Empresa 11', company: 'Empresa 11', country: 'PT', owner: 'Nombre 11 Apellido 11', start_date: day(-12), amount: 12000, currency: 'EUR' });
at(-195);
const poc4 = repo.createPoc({ name: 'Empresa 12 (Partner 2)', company: 'Empresa 12', country: 'PA', partner: 'Partner 2', owner: 'Nombre 0 Apellido 0', start_date: day(-193) });
repo.addPocAdmin(poc4.id, { kind: 'main', name: 'Nombre 12', role: 'Responsable de seguridad' });
repo.addPocAdmin(poc4.id, { kind: 'partner', name: 'Nombre 13', role: 'Preventa', email: 'nombre13@partner2.example.com' });
repo.applyHubspotDeal(poc4.id, { id: '900000000002', name: 'Empresa 12 (Partner 2) - Panamá - 2026', stage: 'PoC', amount: 22500, currency: 'USD', closeDate: day(96) });
repo.createItem({ category: 'poc', poc_id: poc4.id, title: 'Llamada con Nombre 12 (cliente) o Nombre 13 (partner)', due_date: day(-5), channel: 'call' });
at(-3);
repo.createPoc({ name: 'Piloto interno', company: 'Empresa 13', owner: 'Nombre 0 Apellido 0' });
at(-90);
const ganada = repo.createPoc({ name: 'Empresa 14', company: 'Empresa 14', country: 'PT', owner: 'Nombre 11 Apellido 11', start_date: day(-80), amount: 18000, currency: 'EUR' });
at(-20);
repo.setPocStatus(ganada.id, { status: 'won', note: 'Firmado', reasons: ['results', 'usability'], competitor: 'Rival 1' });
at(-130);
const perdida = repo.createPoc({ name: 'Empresa 15', company: 'Empresa 15', country: 'EC', owner: 'Nombre 0 Apellido 0', start_date: day(-120), amount: 30000, currency: 'USD' });
at(-30);
repo.setPocStatus(perdida.id, { status: 'lost', note: 'Eligen otro proveedor', reasons: ['competitor', 'budget'], competitor: 'Rival 1' });

// Otra perdida por varias razones y una que terminó hace días y sigue sin decisión.
at(-70);
const perdida2 = repo.createPoc({ name: 'Empresa 19', company: 'Empresa 19', country: 'ES', partner: 'Partner 1', owner: 'Nombre 11 Apellido 11', start_date: day(-68), amount: 14000, currency: 'EUR' });
at(-12);
repo.setPocStatus(perdida2.id, { status: 'lost', reasons: ['budget', 'features', 'timing'], competitor: 'Rival 2' });
at(-60);
const sinDecision = repo.createPoc({ name: 'Empresa 20', company: 'Empresa 20', country: 'ES', owner: 'Nombre 0 Apellido 0', start_date: day(-58), amount: 9000, currency: 'EUR', expected_close_date: day(45) });
at(-50);
repo.createItem({ category: 'poc', poc_id: sinDecision.id, title: 'Enviar el informe final' });
repo.createItem({ category: 'poc', poc_id: sinDecision.id, title: 'Pedir la decisión' });
at(-20);
repo.setPocStatus(sinDecision.id, { status: 'finished' });

// DACH, una por apartado.
at(-15);
repo.createPoc({ name: 'Empresa 23', company: 'Empresa 23', country: 'DE', partner: 'Partner 3', owner: 'Nombre 11 Apellido 11', start_date: day(-10), amount: 26000, currency: 'EUR' });
at(-75);
const dachPausa = repo.createPoc({ name: 'Empresa 24', company: 'Empresa 24', country: 'AT', owner: 'Nombre 0 Apellido 0', start_date: day(-70), amount: 11000, currency: 'EUR' });
const dachFin = repo.createPoc({ name: 'Empresa 25', company: 'Empresa 25', country: 'CH', owner: 'Nombre 11 Apellido 11', start_date: day(-72), amount: 34000, currency: 'EUR' });
at(-9);
repo.setPocStatus(dachPausa.id, { status: 'paused' });
repo.setPocStatus(dachFin.id, { status: 'finished' });

// ── RFPs ──
at(-10);
const rfp1 = repo.createPoc(
	{
		kind: 'rfp',
		name: 'Licitación 1',
		company: 'Empresa 16',
		country: 'ES',
		owner: 'Nombre 0 Apellido 0',
		amount: 85000,
		currency: 'EUR',
		questions_deadline: day(1),
		submission_deadline: day(3),
		award_date: day(40),
		tender_ref: 'EXP-0000/0001',
		portal_url: 'https://example.com/licitacion',
	},
	{ useTemplate: true },
);
repo.addPocAdmin(rfp1.id, { kind: 'main', name: 'Nombre 14 Apellido 14', role: 'Responsable de compras', email: 'nombre14@empresa16.example.com' });
at(-8);
repo.completeItem(repo.listItems('poc', { pocId: rfp1.id }).items[0].id);
at(-25);
const rfp2 = repo.createPoc({ kind: 'rfp', name: 'RFP 2', company: 'Empresa 17', country: 'ES', partner: 'Partner 1', owner: 'Nombre 11 Apellido 11', submission_deadline: day(-4), award_date: day(10), amount: 40000, currency: 'EUR' });
at(-5);
repo.setPocStatus(rfp2.id, { status: 'submitted' });
repo.createItem({ category: 'poc', poc_id: rfp2.id, title: 'Preparar la defensa oral', due_date: day(2) });
at(-120);
const rfp3 = repo.createPoc({ kind: 'rfp', name: 'Licitación 3', company: 'Empresa 18', country: 'PY', owner: 'Nombre 0 Apellido 0', submission_deadline: day(-90), amount: 25000, currency: 'USD' });
at(-95);
repo.setPocStatus(rfp3.id, { status: 'submitted' });
at(-60);
repo.setPocStatus(rfp3.id, { status: 'won', note: 'Adjudicada' });
at(-50);
const rfp4 = repo.createPoc({ kind: 'rfp', name: 'Licitación 4', company: 'Empresa 21', country: 'ES', owner: 'Nombre 11 Apellido 11', submission_deadline: day(-30), award_date: day(-6), amount: 32000, currency: 'EUR' });
at(-31);
repo.setPocStatus(rfp4.id, { status: 'submitted' });
at(-45);
const rfp5 = repo.createPoc({ kind: 'rfp', name: 'Licitación 5', company: 'Empresa 22', country: 'PT' });
at(-40);
repo.setPocStatus(rfp5.id, { status: 'declined', reasons: ['requirements', 'time'] });

console.log(`dev.db sembrada en ${dbPath}`);
