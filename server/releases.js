// Releases de Notes Desk en GitHub (repositorio público, sin token): el historial de versiones y lo que necesita
// el actualizador (el zip para Apple Silicon y su sha256). Se guardan unos minutos para no gastar el límite de
// la API sin autenticar (60 consultas por hora).

import { compareVersions, parseVersion } from '../shared/version.js';
import { HttpError } from './repo.js';

export const RELEASES_REPO = 'danielsanmartin-lang/notes-desk';
const TTL = 10 * 60 * 1000;
const ASSET = /mac-arm64\.zip$/i;

/** Una release de la API de GitHub, en el formato de la app (null si es borrador, prerelease o sin versión). */
export function normalizeRelease(r) {
	if (!r || r.draft || r.prerelease) return null;
	const version = parseVersion(r.tag_name)?.join('.');
	if (!version) return null;
	const asset = (r.assets ?? []).find((a) => ASSET.test(a.name ?? '') && a.state !== 'starter');
	const digest = /^sha256:([0-9a-f]{64})$/i.exec(asset?.digest ?? '');
	return {
		version,
		tag: r.tag_name,
		name: r.name || `Notes Desk ${version}`,
		published_at: r.published_at ?? r.created_at ?? null,
		notes: r.body ?? '',
		url: r.html_url ?? null,
		asset: asset
			? { name: asset.name, url: asset.browser_download_url, size: asset.size ?? null, sha256: digest ? digest[1].toLowerCase() : null }
			: null,
	};
}

export function createReleases({ repo = RELEASES_REPO, fetchImpl = globalThis.fetch, ttl = TTL, now = Date.now } = {}) {
	let cache = null; // { at, list }
	let pending = null;

	async function load() {
		const res = await fetchImpl(`https://api.github.com/repos/${repo}/releases?per_page=50`, {
			headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Notes-Desk-Updater', 'X-GitHub-Api-Version': '2022-11-28' },
			signal: AbortSignal.timeout(15_000),
		});
		if (!res.ok) throw new Error(res.status === 403 ? 'GitHub ha limitado las consultas; prueba en un rato' : `GitHub respondió ${res.status}`);
		const list = (await res.json()).map(normalizeRelease).filter(Boolean);
		return list.sort((a, b) => compareVersions(b.version, a.version));
	}

	/** Releases publicadas, de la más nueva a la más antigua. Con force, consulta GitHub aunque haya caché. */
	async function list({ force = false } = {}) {
		if (!force && cache && now() - cache.at < ttl) return cache.list;
		pending ??= load()
			.then((l) => {
				cache = { at: now(), list: l };
				return l;
			})
			.finally(() => {
				pending = null;
			});
		try {
			return await pending;
		} catch (e) {
			if (cache) return cache.list; // sin red: lo último que se supo
			throw new HttpError(502, `No se pudo consultar GitHub: ${e.message}`);
		}
	}

	return { list, repo };
}
