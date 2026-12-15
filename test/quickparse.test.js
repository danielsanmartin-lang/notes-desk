import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHubspotRef } from '../shared/hubspot.js';
import { parseQuick } from '../shared/quickparse.js';

const now = new Date(2026, 9, 26, 13, 0); // lunes 26 oct 2026
const pocs = [
	{ id: 1, name: 'Empresa 1', company: 'Empresa 1', color: '#1D9E75' },
	{ id: 2, name: 'Proyecto Ejemplo', company: 'Compañía Ejemplo', color: '#888780' },
];
const companies = ['Empresa 2', 'Empresa 14', 'Empresa 3', 'Empresa 9'];
const parse = (text) => parseQuick(text, { now, pocs, companies });

test('follow-up con día de la semana y empresa conocida', () => {
	const r = parse('FUP Nombre 2 Empresa 2 el viernes');
	assert.equal(r.title, 'FUP Nombre 2 Empresa 2');
	assert.equal(r.category, 'followup');
	assert.equal(r.dueDate, '2026-10-30');
	assert.equal(r.remindAt, null);
	assert.equal(r.company, 'Empresa 2');
});

test('etiquetas de categoría, PoC y destacada', () => {
	const r = parse('Revisar resultados @empresa mañana !');
	assert.equal(r.title, 'Revisar resultados');
	assert.equal(r.category, 'poc');
	assert.equal(r.pocId, 1);
	assert.equal(r.dueDate, '2026-10-27');
	assert.equal(r.flagged, true);

	const t = parse('Preparar precio Empresa 9 #tarea');
	assert.equal(t.category, 'task');
	assert.equal(t.title, 'Preparar precio Empresa 9');
	assert.equal(t.company, 'Empresa 9');
	assert.equal(t.dueDate, null);
});

test('#nota: es una nota y guarda el texto con sus fechas', () => {
	const r = parse('Firman el viernes, dice Nombre 2 de Empresa 2 #nota');
	assert.equal(r.category, 'note');
	assert.equal(r.text, 'Firman el viernes, dice Nombre 2 de Empresa 2');
	assert.equal(r.company, 'Empresa 2');
});

test('PoC con espacios, por empresa y sin acentos', () => {
	assert.equal(parse('Llamar a Nombre 3 @"Proyecto Ejemplo"').pocId, 2);
	assert.equal(parse('Llamar a Nombre 3 @compania').pocId, 2);
	assert.equal(parse('Llamar a Nombre 3 @proyecto').pocId, 2);
	const unknown = parse('Escribir a @nadie');
	assert.equal(unknown.pocId, null);
	assert.equal(unknown.title, 'Escribir a @nadie');
});

test('fechas en castellano que chrono no resuelve bien', () => {
	assert.equal(parse('Llamar a Nombre 9 pasado mañana').dueDate, '2026-10-28');
	assert.equal(parse('Llamar a Nombre 9 pasado mañana').title, 'Llamar a Nombre 9');
	assert.equal(parse('Reunión interna la semana que viene').dueDate, '2026-11-02');
	const r = parse('Empresa 10 el jueves que viene');
	assert.equal(r.dueDate, '2026-10-29');
	assert.equal(r.title, 'Empresa 10');
	const lab = parse('FUP Empresa 14 en 3 días laborables');
	assert.equal(lab.dueDate, '2026-10-29');
	assert.equal(lab.title, 'FUP Empresa 14');
	assert.equal(parseQuick('Llamar a Empresa 3 en 3 días hábiles', { now: new Date(2026, 9, 29, 9) }).dueDate, '2026-11-03');
});

test('con hora crea recordatorio', () => {
	const r = parse('Llamar a Nombre Apellido lunes 10:00');
	assert.equal(r.dueDate, '2026-11-02');
	assert.equal(r.remindAt, '2026-11-02T10:00:00');
	assert.equal(r.title, 'Llamar a Nombre Apellido');
	assert.equal(parse('FUP Empresa 14 en 3 días').dueDate, '2026-10-29');
	assert.equal(parse('FUP Nombre Apellido 30 oct').dueDate, '2026-10-30');
});

test('enlaces de HubSpot', () => {
	assert.deepEqual(parseHubspotRef('https://app-eu1.hubspot.com/contacts/1234567/record/0-3/98765432/'), {
		dealId: '98765432',
		url: 'https://app-eu1.hubspot.com/contacts/1234567/record/0-3/98765432/',
		portalId: '1234567',
	});
	assert.equal(parseHubspotRef('98765432').dealId, '98765432');
	assert.equal(parseHubspotRef('https://google.com'), null);
});

test('detecta un partner nombrado (nombre, alias o parte de su valor de HubSpot), sin quitarlo del título', () => {
	const partners = [
		{ term: 'partner gamma / delta sec', name: 'Partner Gamma' },
		{ term: 'partner gamma', name: 'Partner Gamma' },
		{ term: 'delta sec', name: 'Partner Gamma' },
		{ term: 'socio', name: 'Socio Tech' },
	];
	const p = parseQuick('Llamar a Delta Sec el viernes por Empresa 1', { now: new Date('2026-12-15T10:00:00'), partners });
	assert.equal(p.partner, 'Partner Gamma');
	assert.match(p.title, /Delta Sec/);
	assert.equal(parseQuick('Reunión con Socio #nota', { partners }).partner, 'Socio Tech');
	assert.equal(parseQuick('Socios varios', { partners }).partner, null, 'solo palabras completas');
});
