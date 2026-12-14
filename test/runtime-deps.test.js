import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..');

function packageName(spec) {
	if (spec.startsWith('@')) return spec.split('/').slice(0, 2).join('/');
	return spec.split('/')[0];
}

function extractImportSpecifiers(source) {
	const clean = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
	const specs = [];
	const fromRe = /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?)\s+from\s*['"]([^'"]+)['"]/g;
	const sideEffectRe = /(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g;
	const dynamicRe = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
	for (const re of [fromRe, sideEffectRe, dynamicRe]) {
		for (const m of clean.matchAll(re)) specs.push(m[1]);
	}
	return specs;
}

test('electron and server runtime entry points only import packaged dependencies', () => {
	const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
	const runtimeDeps = new Set(Object.keys(pkg.dependencies ?? {}));
	const visited = new Set();
	const violations = [];

	function walk(filePath) {
		const abs = path.resolve(filePath);
		if (visited.has(abs)) return;
		visited.add(abs);
		const src = fs.readFileSync(abs, 'utf8');
		for (const spec of extractImportSpecifiers(src)) {
			if (spec.startsWith('.')) {
				walk(path.resolve(path.dirname(abs), spec));
				continue;
			}
			if (spec.startsWith('node:') || spec === 'electron') continue;
			const name = packageName(spec);
			if (!runtimeDeps.has(name)) {
				violations.push(`${path.relative(ROOT, abs)} imports "${spec}" (package "${name}" is not in package.json dependencies)`);
			}
		}
	}

	walk(path.join(ROOT, 'electron/main.js'));
	walk(path.join(ROOT, 'server/standalone.js'));

	assert.ok(visited.size >= 15, `Expected at least 15 runtime modules, visited ${visited.size}`);
	assert.deepEqual(violations, []);
});
