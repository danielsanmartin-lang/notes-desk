// Actualizaciones desde las releases de GitHub. La app está firmada ad hoc (sin notarizar), así que el
// actualizador de Electron (Squirrel) no sirve: este busca la última release, descarga su zip de Apple Silicon,
// comprueba el sha256 que publica GitHub, lo descomprime con ditto y verifica la firma y la versión del .app.
// Al abrir la app se busca enseguida y, si hay versión nueva, se instala sin preguntar. Si aparece con la app ya
// abierta (búsqueda cada 6 horas), se descarga y se avisa: se instala con «Reiniciar y actualizar» o al volver a
// abrirla. Instalar: un script espera a que la app se cierre, cambia el .app por el nuevo (si algo falla, deja
// el anterior) y la vuelve a abrir. En el siguiente arranque se comprueba si salió bien.
//
// No importa electron: main.js le pasa lo que necesita, y así se puede probar con node.

import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { isNewer } from '../shared/version.js';

const exec = promisify(execFile);
const HOUR = 60 * 60 * 1000;
export const CHECK_EVERY = 6 * HOUR;
const APP_NAME = 'Notes Desk.app';

// Espera a que termine la app (hasta 60 s), aparta el .app actual, pone el nuevo y abre el resultado. Si no
// puede poner el nuevo, devuelve el anterior a su sitio. Deja constancia en el log de la carpeta de updates.
export const INSTALL_SCRIPT = `#!/bin/bash
PID="$1"; NEW="$2"; TARGET="$3"; OLD="$4"; LOG="$5"
exec >>"$LOG" 2>&1
echo "[$(date '+%F %T')] Instalando $NEW en $TARGET"
for _ in $(seq 1 300); do kill -0 "$PID" 2>/dev/null || break; sleep 0.2; done
if kill -0 "$PID" 2>/dev/null; then echo "La app no se cerró: no se instala"; exit 1; fi
rm -rf "$OLD"
OPEN="\${ND_OPEN:-open}"
if ! mv "$TARGET" "$OLD"; then echo "No se pudo apartar la versión actual"; $OPEN "$TARGET"; exit 1; fi
if mv "$NEW" "$TARGET"; then
  rm -rf "$OLD"
  echo "Instalada"
else
  echo "No se pudo poner la versión nueva: se deja la anterior"
  mv "$OLD" "$TARGET"
fi
$OPEN "$TARGET"
`;

/** Ruta del .app que se está ejecutando, a partir del ejecutable (…/Notes Desk.app/Contents/MacOS/Notes Desk). */
export function bundleFromExe(exe) {
	const bundle = path.resolve(exe, '..', '..', '..');
	return bundle.endsWith('.app') ? bundle : null;
}

/** Por qué no se puede instalar sola en esta ruta, o null si se puede. */
export function installBlocker(bundle, { packaged = true } = {}) {
	if (!packaged || !bundle) return 'En desarrollo no se instalan actualizaciones';
	if (bundle.includes('/AppTranslocation/')) return 'Mueve Notes Desk a Aplicaciones para que pueda actualizarse sola';
	try {
		fs.accessSync(path.dirname(bundle), fs.constants.W_OK);
		fs.accessSync(bundle, fs.constants.W_OK);
		return null;
	} catch {
		return `No tengo permiso para escribir en ${path.dirname(bundle)}`;
	}
}

/** Descarga url en file y devuelve su sha256. onProgress recibe la fracción descargada (0-1) si se sabe el tamaño. */
export async function download(url, file, { fetchImpl = globalThis.fetch, onProgress, size } = {}) {
	const res = await fetchImpl(url, { headers: { 'User-Agent': 'Notes-Desk-Updater' }, signal: AbortSignal.timeout(15 * 60_000) });
	if (!res.ok || !res.body) throw new Error(`La descarga respondió ${res.status}`);
	const total = Number(res.headers.get('content-length')) || size || 0;
	const hash = crypto.createHash('sha256');
	let got = 0;
	let lastReport = 0;
	const body = Readable.fromWeb(res.body);
	body.on('data', (chunk) => {
		hash.update(chunk);
		got += chunk.length;
		if (total && onProgress && (got - lastReport > total / 50 || got === total)) {
			lastReport = got;
			onProgress(Math.min(1, got / total));
		}
	});
	await pipeline(body, fs.createWriteStream(file));
	return hash.digest('hex');
}

/** Descomprime el zip y comprueba que dentro hay un Notes Desk.app de la versión esperada y con la firma intacta. */
export async function extractAndVerify(zip, dest, version, run = exec) {
	fs.rmSync(dest, { recursive: true, force: true });
	fs.mkdirSync(dest, { recursive: true });
	await run('/usr/bin/ditto', ['-x', '-k', zip, dest]);
	const app = path.join(dest, APP_NAME);
	if (!fs.existsSync(app)) throw new Error(`El zip no trae ${APP_NAME}`);
	return verifyApp(app, version, run);
}

/** Comprueba versión y firma de un .app ya descomprimido y le quita la cuarentena. Devuelve su ruta. */
export async function verifyApp(app, version, run = exec) {
	const { stdout } = await run('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', path.join(app, 'Contents', 'Info.plist')]);
	if (stdout.trim() !== version) throw new Error(`El zip trae la versión ${stdout.trim()}, no la ${version}`);
	await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]).catch(() => {
		throw new Error('La firma de la app descargada no es válida');
	});
	// Descargada por la propia app no lleva cuarentena, pero por si acaso: así abre sin el aviso de Gatekeeper.
	await run('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', app]).catch(() => {});
	return app;
}

/**
 * Estado: { status, current, version?, progress?, error?, checkedAt?, canInstall, blocker? }, con status
 * idle | checking | up-to-date | available | downloading | ready | installing | error.
 * available: hay versión nueva pero no se descarga (no se puede instalar sola aquí): se ofrece abrir GitHub.
 */
export function createUpdater({
	releases,
	currentVersion,
	dir,
	bundle,
	packaged = true,
	isEnabled = () => true,
	onState = () => {},
	onReady = () => {},
	fetchImpl = globalThis.fetch,
	run = exec,
	quit = () => {},
	pid = process.pid,
	spawnImpl = spawn,
	log = console,
}) {
	const blocker = installBlocker(bundle, { packaged });
	let state = { status: 'idle', current: currentVersion, canInstall: !blocker, blocker };
	let busy = null;
	let timer = null;
	let firstTimer = null;
	// Primera búsqueda al abrir con instalación inmediata: mientras dura no se avisa de «lista para instalar».
	let launching = false;
	const ready = () => {
		if (!launching) onReady(state);
	};
	const pendingFile = path.join(dir, 'pending-install.json');

	const set = (patch) => {
		state = { ...state, ...patch };
		onState(state);
	};

	async function doCheck({ manual }) {
		const prev = state;
		set({ status: 'checking', error: null });
		try {
			const list = await releases.list({ force: true });
			const latest = list.find((r) => isNewer(r.version, currentVersion) && r.asset);
			const checkedAt = new Date().toISOString();
			if (!latest) return set({ status: 'up-to-date', version: null, release: null, checkedAt, progress: null });
			const release = { version: latest.version, name: latest.name, url: latest.url, published_at: latest.published_at };
			if (prev.status === 'ready' && prev.version === latest.version) return set({ ...prev, checkedAt });
			if (blocker) return set({ status: 'available', version: latest.version, release, checkedAt });
			await fetchAndStage(latest, { release, checkedAt });
		} catch (e) {
			log.warn?.('Actualización', e.message);
			// Si ya había una lista para instalar, un fallo de red al volver a mirar no la tapa.
			if (prev.status === 'ready' && !manual) return set({ ...prev });
			set({ status: 'error', error: e.message, progress: null });
		}
	}

	async function fetchAndStage(latest, extra) {
		const { version, asset } = latest;
		fs.mkdirSync(dir, { recursive: true });
		const zip = path.join(dir, `Notes-Desk-${version}.zip`);
		const stage = path.join(dir, version);
		// Ya descargada en una sesión anterior (se reinició sin instalar): basta con volver a verificarla.
		const already = path.join(stage, APP_NAME);
		if (fs.existsSync(already)) {
			const ok = await verifyApp(already, version, run).catch(() => null);
			if (ok) {
				set({ status: 'ready', version, progress: 1, staged: ok, ...extra });
				return ready();
			}
		}
		set({ status: 'downloading', version, progress: 0, ...extra });
		const sha = await download(asset.url, zip, { fetchImpl, size: asset.size, onProgress: (progress) => set({ progress }) });
		if (asset.sha256 && sha !== asset.sha256) throw new Error('El archivo descargado no coincide con el publicado (sha256)');
		if (asset.size && fs.statSync(zip).size !== asset.size) throw new Error('El archivo descargado está incompleto');
		const app = await extractAndVerify(zip, stage, version, run);
		fs.rmSync(zip, { force: true });
		// Lo de versiones anteriores ya no hace falta.
		for (const name of fs.readdirSync(dir)) {
			if (name !== version && /^\d+\.\d+\.\d+$|^Notes-Desk-.*\.zip$/.test(name)) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
		}
		set({ status: 'ready', progress: 1, staged: app });
		ready();
	}

	/** Busca versión nueva y, si se puede instalar aquí, la deja descargada. Si ya hay una búsqueda, espera a esa. */
	function check({ manual = false } = {}) {
		if (state.status === 'installing') return Promise.resolve(state);
		busy ??= doCheck({ manual }).finally(() => {
			busy = null;
		});
		return busy.then(() => state);
	}

	/** Cierra la app y cambia el .app por el descargado; el script la vuelve a abrir. */
	function install() {
		if (state.status !== 'ready' || !state.staged || blocker) return false;
		const script = path.join(dir, 'install.sh');
		fs.writeFileSync(script, INSTALL_SCRIPT, { mode: 0o755 });
		fs.writeFileSync(pendingFile, JSON.stringify({ from: currentVersion, to: state.version, at: new Date().toISOString() }));
		const old = path.join(dir, `previous-${currentVersion}.app`);
		const child = spawnImpl('/bin/bash', [script, String(pid), state.staged, bundle, old, path.join(dir, 'install.log')], {
			detached: true,
			stdio: 'ignore',
		});
		child.unref();
		set({ status: 'installing' });
		quit();
		return true;
	}

	/**
	 * Al arrancar: si se instaló una versión, dice cómo fue ({ ok, from, to }) y borra la marca; si no, null.
	 * Con ok false la app sigue en la versión anterior (el log de la carpeta cuenta por qué).
	 */
	function takeInstallResult() {
		try {
			const p = JSON.parse(fs.readFileSync(pendingFile, 'utf8'));
			fs.rmSync(pendingFile, { force: true });
			const ok = p.to === currentVersion;
			if (!ok) set({ status: 'error', error: `No se pudo instalar la ${p.to}: sigues en la ${currentVersion}. Instálala a mano desde GitHub.` });
			return { ok, from: p.from, to: p.to };
		} catch {
			return null;
		}
	}

	/**
	 * Busca nada más arrancar y luego cada CHECK_EVERY, si está activado en Ajustes. Con installOnLaunch, si la
	 * primera búsqueda deja una versión lista, la instala ya (cierra y vuelve a abrir la app) sin preguntar.
	 */
	function start({ delay = 0, installOnLaunch = false } = {}) {
		launching = installOnLaunch;
		const first = async () => {
			try {
				if (!isEnabled()) return;
				const s = await check();
				if (launching && s.status === 'ready') install();
			} finally {
				launching = false;
			}
		};
		firstTimer = setTimeout(first, delay);
		timer = setInterval(() => {
			if (isEnabled()) check();
		}, CHECK_EVERY);
	}

	return {
		check,
		install,
		start,
		stop: () => {
			clearTimeout(firstTimer);
			clearInterval(timer);
		},
		takeInstallResult,
		get state() {
			return state;
		},
	};
}
