// Versiones semánticas («1.8.0», «v1.10.2»): comparar la instalada con las releases de GitHub.

/** [mayor, menor, parche] o null si no es una versión. Admite la «v» de las etiquetas. */
export function parseVersion(v) {
	const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(v ?? '').trim());
	return m ? m.slice(1, 4).map(Number) : null;
}

/** <0 si a es anterior a b, 0 si son la misma, >0 si a es posterior. Lo que no es versión va al final. */
export function compareVersions(a, b) {
	const x = parseVersion(a);
	const y = parseVersion(b);
	if (!x || !y) return (x ? 1 : 0) - (y ? 1 : 0);
	for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
	return 0;
}

export const isNewer = (candidate, current) => !!parseVersion(candidate) && compareVersions(candidate, current) > 0;
