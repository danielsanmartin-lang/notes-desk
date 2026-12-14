import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { promisify } from 'node:util';
import { createUpdater, INSTALL_SCRIPT, installBlocker } from '../electron/updater.js';
import { createReleases, normalizeRelease } from '../server/releases.js';
import { compareVersions, isNewer, parseVersion } from '../shared/version.js';

const mac = process.platform === 'darwin';
let dir;
beforeEach(() => {
	dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-desk-update-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const ghRelease = (version, extra = {}) => ({
	tag_name: `v${version}`,
	name: `Notes Desk ${version}`,
	published_at: '2026-12-01T10:00:00Z',
	body: `## Cambios\n\n- Algo nuevo en la ${version}`,
	html_url: `https://github.com/x/y/releases/tag/v${version}`,
	draft: false,
	prerelease: false,
	assets: [
		{
			name: `Notes-Desk-${version}-mac-arm64.zip`,
			browser_download_url: `https://example.test/${version}.zip`,
			size: 4,
			digest: `sha256:${sha(Buffer.from('data'))}`,
			state: 'uploaded',
		},
	],
	...extra,
});
const jsonResponse = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

test('versiones: compara mayor, menor y parche, con o sin «v»', () => {
	assert.deepEqual(parseVersion('v1.10.2'), [1, 10, 2]);
	assert.equal(parseVersion('1.8'), null);
	assert.ok(compareVersions('1.10.0', '1.9.9') > 0, '10 > 9 como número, no como texto');
	assert.equal(compareVersions('v1.8.0', '1.8.0'), 0);
	assert.ok(isNewer('1.8.1', '1.8.0'));
	assert.ok(!isNewer('1.8.0', '1.8.0'));
	assert.ok(!isNewer('rara', '1.0.0'));
});

test('releases: sin borradores ni prereleases, de la más nueva a la más antigua, con el zip y su sha256', async () => {
	assert.equal(normalizeRelease(ghRelease('2.0.0', { draft: true })), null);
	assert.equal(normalizeRelease(ghRelease('2.0.0', { prerelease: true })), null);
	let calls = 0;
	const releases = createReleases({
		fetchImpl: async () => {
			calls++;
			return jsonResponse([ghRelease('1.9.0'), ghRelease('1.10.0'), ghRelease('1.8.0', { assets: [] }), ghRelease('3.0.0', { draft: true })]);
		},
	});
	const list = await releases.list();
	assert.deepEqual(list.map((r) => r.version), ['1.10.0', '1.9.0', '1.8.0']);
	assert.equal(list[0].asset.sha256, sha(Buffer.from('data')));
	assert.equal(list[2].asset, null);
	await releases.list();
	assert.equal(calls, 1, 'la segunda vez sale de la caché');
	await releases.list({ force: true });
	assert.equal(calls, 2);
});

test('releases: sin red devuelve lo último que se supo, y sin nada da un error claro', async () => {
	let fail = false;
	const releases = createReleases({
		fetchImpl: async () => {
			if (fail) throw new Error('offline');
			return jsonResponse([ghRelease('1.9.0')]);
		},
	});
	await releases.list();
	fail = true;
	assert.equal((await releases.list({ force: true }))[0].version, '1.9.0');
	const empty = createReleases({ fetchImpl: async () => new Response('', { status: 403 }) });
	await assert.rejects(empty.list(), /GitHub ha limitado/);
});

/** Un actualizador con GitHub y la descarga de mentira; run imita ditto/plutil/codesign. */
function fakeUpdater({ releases, payload = Buffer.from('data'), version = '1.9.0', bundle = null, ...rest }) {
	const states = [];
	const ran = [];
	const run = async (cmd, args) => {
		ran.push(path.basename(cmd));
		if (cmd.endsWith('ditto')) fs.mkdirSync(path.join(args[3], 'Notes Desk.app', 'Contents'), { recursive: true });
		if (cmd.endsWith('plutil')) return { stdout: `${version}\n` };
		return { stdout: '' };
	};
	const target = bundle ?? path.join(dir, 'Applications', 'Notes Desk.app');
	fs.mkdirSync(target, { recursive: true });
	const updater = createUpdater({
		releases: { list: async () => releases.map(normalizeRelease) },
		currentVersion: '1.8.0',
		dir: path.join(dir, 'updates'),
		bundle: target,
		fetchImpl: async () => new Response(payload, { status: 200, headers: { 'content-length': String(payload.length) } }),
		run,
		onState: (s) => states.push(s.status),
		log: { warn: () => {} },
		...rest,
	});
	return { updater, states, ran, target };
}

test('actualizador: descarga la nueva, comprueba sha256, versión y firma, y queda lista', async () => {
	let readyFor = null;
	const { updater, states, ran } = fakeUpdater({ releases: [ghRelease('1.9.0'), ghRelease('1.8.0')], onReady: (s) => (readyFor = s.version) });
	const s = await updater.check();
	assert.equal(s.status, 'ready');
	assert.equal(s.version, '1.9.0');
	assert.equal(readyFor, '1.9.0');
	assert.deepEqual([...new Set(states)], ['checking', 'downloading', 'ready']);
	assert.deepEqual(ran, ['ditto', 'plutil', 'codesign', 'xattr']);
	assert.ok(fs.existsSync(s.staged));
	assert.ok(!fs.existsSync(path.join(dir, 'updates', 'Notes-Desk-1.9.0.zip')), 'el zip se borra al descomprimir');

	// Al volver a arrancar sin instalar, no la descarga otra vez.
	const again = fakeUpdater({ releases: [ghRelease('1.9.0')], fetchImpl: async () => assert.fail('no debería descargar') });
	assert.equal((await again.updater.check()).status, 'ready');
});

test('actualizador: al día, sha256 que no cuadra y versión equivocada', async () => {
	assert.equal((await fakeUpdater({ releases: [ghRelease('1.8.0')] }).updater.check()).status, 'up-to-date');
	const bad = await fakeUpdater({ releases: [ghRelease('1.9.0')], payload: Buffer.from('DATA') }).updater.check();
	assert.equal(bad.status, 'error');
	assert.match(bad.error, /sha256/);
	const wrong = await fakeUpdater({ releases: [ghRelease('1.9.0')], version: '1.7.0' }).updater.check();
	assert.match(wrong.error, /trae la versión 1\.7\.0/);
});

test('actualizador: donde no puede instalarse sola, solo avisa (y en desarrollo no instala)', async () => {
	assert.match(installBlocker('/x/Notes Desk.app', { packaged: false }), /desarrollo/);
	assert.match(installBlocker('/private/var/folders/AppTranslocation/abc/d/Notes Desk.app'), /Aplicaciones/);
	const { updater } = fakeUpdater({ releases: [ghRelease('1.9.0')], packaged: false });
	const s = await updater.check();
	assert.equal(s.status, 'available');
	assert.equal(s.canInstall, false);
	assert.equal(updater.install(), false);
});

test('actualizador: instalar lanza el script, cierra la app y el siguiente arranque sabe si salió bien', async () => {
	let quit = false;
	let spawned = null;
	const { updater, target } = fakeUpdater({
		releases: [ghRelease('1.9.0')],
		quit: () => (quit = true),
		spawnImpl: (cmd, args) => {
			spawned = { cmd, args };
			return { unref() {} };
		},
	});
	await updater.check();
	assert.equal(updater.install(), true);
	assert.ok(quit);
	assert.equal(updater.state.status, 'installing');
	assert.equal(spawned.args[3], target);

	const ok = createUpdater({ releases: { list: async () => [] }, currentVersion: '1.9.0', dir: path.join(dir, 'updates'), bundle: target });
	assert.deepEqual(ok.takeInstallResult(), { ok: true, from: '1.8.0', to: '1.9.0' });
	assert.equal(ok.takeInstallResult(), null, 'solo se avisa una vez');

	fs.writeFileSync(path.join(dir, 'updates', 'pending-install.json'), JSON.stringify({ from: '1.8.0', to: '1.9.0' }));
	const failed = createUpdater({ releases: { list: async () => [] }, currentVersion: '1.8.0', dir: path.join(dir, 'updates'), bundle: target });
	assert.equal(failed.takeInstallResult().ok, false);
	assert.equal(failed.state.status, 'error');
});

test('al abrir: con versión nueva la instala sin preguntar ni avisar; desactivado o tras un fallo, no', async () => {
	const launch = async ({ installOnLaunch = true, enabled = true } = {}) => {
		let quit = false;
		let notified = false;
		const { updater } = fakeUpdater({
			releases: [ghRelease('1.9.0')],
			isEnabled: () => enabled,
			onReady: () => (notified = true),
			quit: () => (quit = true),
			spawnImpl: () => ({ unref() {} }),
		});
		updater.start({ installOnLaunch });
		await new Promise((r) => setTimeout(r, 50));
		updater.stop();
		return { quit, notified, status: updater.state.status };
	};
	assert.deepEqual(await launch(), { quit: true, notified: false, status: 'installing' });
	assert.deepEqual(await launch({ installOnLaunch: false }), { quit: false, notified: true, status: 'ready' }, 'tras un fallo: solo avisa');
	assert.deepEqual(await launch({ enabled: false }), { quit: false, notified: false, status: 'idle' });
});

test('script de instalación: espera a que la app se cierre y cambia el .app', { skip: process.platform === 'win32' }, async () => {
	const script = path.join(dir, 'install.sh');
	fs.writeFileSync(script, INSTALL_SCRIPT, { mode: 0o755 });
	const target = path.join(dir, 'Apps', 'Notes Desk.app');
	const fresh = path.join(dir, 'stage', 'Notes Desk.app');
	for (const [p, v] of [[target, 'vieja'], [fresh, 'nueva']]) {
		fs.mkdirSync(p, { recursive: true });
		fs.writeFileSync(path.join(p, 'version'), v);
	}
	const app = spawn('sleep', ['1']); // la «app» que se está cerrando
	const log = path.join(dir, 'install.log');
	const started = Date.now();
	// En asíncrono: así Node recoge el sleep al terminar (si no, queda zombi y el script lo ve vivo).
	await promisify(execFile)('/bin/bash', [script, String(app.pid), fresh, target, path.join(dir, 'old.app'), log], {
		env: { ...process.env, ND_OPEN: 'true' },
	});
	assert.ok(Date.now() - started >= 800, 'esperó a que la app se cerrara');
	assert.equal(fs.readFileSync(path.join(target, 'version'), 'utf8'), 'nueva');
	assert.ok(!fs.existsSync(path.join(dir, 'old.app')), 'la anterior se borra');
	assert.match(fs.readFileSync(log, 'utf8'), /Instalada/);
});

test('zip real: ditto, versión del Info.plist y firma ad hoc', { skip: !mac }, async () => {
	const { extractAndVerify } = await import('../electron/updater.js');
	const src = path.join(dir, 'src', 'Notes Desk.app');
	fs.mkdirSync(path.join(src, 'Contents', 'MacOS'), { recursive: true });
	fs.writeFileSync(
		path.join(src, 'Contents', 'Info.plist'),
		`<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>1.9.0</string><key>CFBundleExecutable</key><string>nd</string><key>CFBundleIdentifier</key><string>app.notesdesk.test</string></dict></plist>`,
	);
	fs.copyFileSync('/usr/bin/true', path.join(src, 'Contents', 'MacOS', 'nd'));
	execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', src]);
	const zip = path.join(dir, 'app.zip');
	execFileSync('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', src, zip]);

	const app = await extractAndVerify(zip, path.join(dir, 'out'), '1.9.0');
	assert.ok(fs.existsSync(path.join(app, 'Contents', 'Info.plist')));
	await assert.rejects(extractAndVerify(zip, path.join(dir, 'out2'), '2.0.0'), /trae la versión 1\.9\.0/);
	fs.appendFileSync(path.join(dir, 'out', 'Notes Desk.app', 'Contents', 'MacOS', 'nd'), 'x');
	const { verifyApp } = await import('../electron/updater.js');
	await assert.rejects(verifyApp(app, '1.9.0'), /firma/);
});
