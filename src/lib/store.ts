import { create } from 'zustand';

export type View =
	| { kind: 'today' }
	| { kind: 'upcoming' }
	| { kind: 'followups' }
	| { kind: 'tasks' }
	| { kind: 'pocs' }
	| { kind: 'pocs-closed' }
	| { kind: 'rfps' }
	| { kind: 'rfps-closed' }
	/** Ficha de una PoC o de una RFP (la vista decide por su tipo). */
	| { kind: 'poc'; id: number }
	| { kind: 'accounts' }
	| { kind: 'account'; name: string }
	| { kind: 'stats' }
	| { kind: 'weeks'; week?: string }
	| { kind: 'trash' }
	| { kind: 'versions' }
	| { kind: 'settings' };

const VIEW_KEY = 'zd.view';

function loadView(): View {
	try {
		const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? 'null');
		if (v && typeof v.kind === 'string') return v;
	} catch {
		// Sin almacenamiento: se empieza en Hoy.
	}
	return { kind: 'today' };
}

function saveView(view: View) {
	try {
		localStorage.setItem(VIEW_KEY, JSON.stringify(view));
	} catch {
		// Sin almacenamiento: no se recuerda la vista.
	}
}

interface UIState {
	view: View;
	selectedId: number | null;
	paletteOpen: boolean;
	touchOpen: boolean;
	replyOpen: boolean;
	/** Diálogo de alta abierto: de PoC, de RFP o ninguno. */
	newPocOpen: false | 'poc' | 'rfp';
	/** Ids visibles en la lista actual, en orden, para moverse con ↑ ↓. */
	listIds: number[];
	/** Cambia para pedir foco en el campo de nueva tarea de la vista. */
	composerFocus: number;
	/** Hay cambios pendientes en Ajustes: pide confirmación antes de salir. */
	settingsDirty: boolean;
	pendingView: View | null;
	go: (view: View) => void;
	select: (id: number | null) => void;
	setPaletteOpen: (open: boolean) => void;
	setTouchOpen: (open: boolean) => void;
	setReplyOpen: (open: boolean) => void;
	setNewPocOpen: (open: false | 'poc' | 'rfp') => void;
	setListIds: (ids: number[]) => void;
	focusComposer: () => void;
	setSettingsDirty: (dirty: boolean) => void;
	confirmLeaveSettings: () => void;
	cancelLeaveSettings: () => void;
}

export const useUI = create<UIState>((set, get) => ({
	view: loadView(),
	selectedId: null,
	paletteOpen: false,
	touchOpen: false,
	replyOpen: false,
	newPocOpen: false,
	listIds: [],
	composerFocus: 0,
	settingsDirty: false,
	pendingView: null,
	go: (view) => {
		const cur = get();
		if (cur.view.kind === 'settings' && cur.settingsDirty && view.kind !== 'settings') {
			set({ pendingView: view });
			return;
		}
		saveView(view);
		set({ view, touchOpen: false, replyOpen: false, pendingView: null });
	},
	select: (selectedId) => set({ selectedId, touchOpen: false, replyOpen: false }),
	setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
	setTouchOpen: (touchOpen) => set({ touchOpen }),
	setReplyOpen: (replyOpen) => set({ replyOpen }),
	setNewPocOpen: (newPocOpen) => set({ newPocOpen }),
	setListIds: (listIds) => set({ listIds }),
	focusComposer: () => set((s) => ({ composerFocus: s.composerFocus + 1 })),
	setSettingsDirty: (settingsDirty) => set({ settingsDirty }),
	confirmLeaveSettings: () => {
		const next = get().pendingView;
		if (!next) return;
		saveView(next);
		set({ view: next, settingsDirty: false, pendingView: null, touchOpen: false, replyOpen: false });
	},
	cancelLeaveSettings: () => set({ pendingView: null }),
}));

export const sameView = (a: View, b: View) =>
	a.kind === b.kind &&
	(a.kind !== 'poc' || (b.kind === 'poc' && a.id === b.id)) &&
	(a.kind !== 'account' || (b.kind === 'account' && a.name.toLowerCase() === b.name.toLowerCase()));
