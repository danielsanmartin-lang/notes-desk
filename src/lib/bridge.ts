// Puente con el proceso principal de Electron (electron/preload.cjs). En el navegador (npm run dev:web) no
// existe y todo cae a su equivalente web.

/** Estado del actualizador (electron/updater.js). */
export interface UpdateState {
	status: 'idle' | 'checking' | 'up-to-date' | 'available' | 'downloading' | 'ready' | 'installing' | 'error';
	current: string;
	/** Versión nueva encontrada (available, downloading, ready). */
	version?: string | null;
	release?: { version: string; name: string; url: string | null; published_at: string | null } | null;
	/** Descarga, de 0 a 1. */
	progress?: number | null;
	error?: string | null;
	checkedAt?: string;
	/** Si se puede instalar sola; si no, blocker dice por qué (en desarrollo, fuera de Aplicaciones…). */
	canInstall: boolean;
	blocker?: string | null;
}

export interface ZdBridge {
	token: string | null;
	window: 'main' | 'quick';
	/** Modo y colores con los que pintar al abrir (los aplica index.html). */
	theme: { mode: 'light' | 'dark'; vars: Record<string, string> } | null;
	onOpenItem(cb: (id: number) => void): () => void;
	onNavigate(cb: (view: string) => void): () => void;
	onQuickShown(cb: () => void): () => void;
	closeQuick(): void;
	openItem(id: number): void;
	showInFolder(path: string): void;
	openExternal(url: string): void;
	/** Documentos de una PoC o RFP: abrir con su app, mostrar en Finder o abrir la carpeta. */
	openDocument(pocId: number, name: string): void;
	revealDocument(pocId: number, name: string): void;
	openDocumentsFolder(pocId: number): void;
	/** Actualizaciones desde las releases de GitHub. */
	getUpdate(): Promise<UpdateState | null>;
	checkUpdates(): Promise<UpdateState>;
	installUpdate(): void;
	onUpdate(cb: (state: UpdateState) => void): () => void;
	/** Manda ya el resumen diario (o un aviso de prueba si no hay nada). shown = macOS lo ha aceptado. */
	testDigest(): Promise<{ supported: boolean; shown: boolean; count: number } | null>;
}

declare global {
	interface Window {
		zd?: ZdBridge;
	}
}

export const zd = window.zd;
export const isElectron = !!window.zd;

export function openExternal(url: string) {
	if (zd) zd.openExternal(url);
	else window.open(url, '_blank', 'noopener');
}
