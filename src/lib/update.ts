// Estado del actualizador para la UI: lo da el proceso principal (zd:update) y aquí se comparte entre
// componentes. En el navegador (npm run dev:web) no hay actualizador: siempre null.

import { useSyncExternalStore } from 'react';
import { zd, type UpdateState } from './bridge';

let state: UpdateState | null = null;
const listeners = new Set<() => void>();
const emit = (s: UpdateState | null) => {
	state = s;
	for (const l of listeners) l();
};

if (zd?.getUpdate) {
	zd.getUpdate().then((s) => s && emit(s)).catch(() => {});
	zd.onUpdate(emit);
}

const subscribe = (cb: () => void) => {
	listeners.add(cb);
	return () => listeners.delete(cb);
};

export const useUpdate = () => useSyncExternalStore(subscribe, () => state);

export const checkUpdates = () => zd?.checkUpdates().catch(() => null);
export const installUpdate = () => zd?.installUpdate();
