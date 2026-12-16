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
	| { kind: 'partners' }
	| { kind: 'partner'; name: string }
	| { kind: 'stats' }
	| { kind: 'weeks'; week?: string }
	| { kind: 'trash' }
	| { kind: 'versions' }
	| { kind: 'settings' };

const VIEW_KEY = 'zd.view';
/** Pasos que se recuerdan hacia atrás (solo en memoria: se pierden al cerrar la app). */
const HISTORY_MAX = 50;

/** Cómo se llega a una vista: navegando a ella, o con Atrás / Adelante. */
type NavMode = 'push' | 'back' | 'forward';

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
	pendingMode: NavMode;
	/** Vistas anteriores (la última es la más reciente) y las que se dejaron al ir atrás. */
	back: View[];
	forward: View[];
	/** Cambia de vista. La ficha abierta se cierra, salvo con keepSelection (la tarea está en la vista de destino). */
	go: (view: View, opts?: { keepSelection?: boolean }) => void;
	goBack: () => void;
	goForward: () => void;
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

export const useUI = create<UIState>((set, get) => {
	/** Cambia de vista y apunta el paso en el historial según cómo se llegó. */
	const apply = (view: View, mode: NavMode, keepSelection = false) => {
		const { view: cur, back, forward, selectedId } = get();
		saveView(view);
		const nav =
			mode === 'back'
				? { back: back.slice(0, -1), forward: [cur, ...forward].slice(0, HISTORY_MAX) }
				: mode === 'forward'
					? { back: [...back, cur].slice(-HISTORY_MAX), forward: forward.slice(1) }
					: sameView(cur, view)
						? {}
						: { back: [...back, cur].slice(-HISTORY_MAX), forward: [] };
		// Al cambiar de sección se cierra la ficha de la derecha; quedarse en la misma vista no la toca.
		const close = !keepSelection && !sameView(cur, view);
		set({
			view,
			...nav,
			selectedId: close ? null : selectedId,
			touchOpen: false,
			replyOpen: false,
			pendingView: null,
			pendingMode: 'push',
		});
	};
	/** Con cambios sin guardar en Ajustes, pide confirmación antes de salir. */
	const navigate = (view: View, mode: NavMode, keepSelection = false) => {
		const cur = get();
		if (cur.view.kind === 'settings' && cur.settingsDirty && view.kind !== 'settings') {
			set({ pendingView: view, pendingMode: mode });
			return;
		}
		apply(view, mode, keepSelection);
	};
	return {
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
		pendingMode: 'push',
		back: [],
		forward: [],
		go: (view, opts) => navigate(view, 'push', opts?.keepSelection),
		goBack: () => {
			const prev = get().back.at(-1);
			if (prev) navigate(prev, 'back');
		},
		goForward: () => {
			const next = get().forward[0];
			if (next) navigate(next, 'forward');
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
			const { pendingView, pendingMode } = get();
			if (!pendingView) return;
			set({ settingsDirty: false });
			apply(pendingView, pendingMode);
		},
		cancelLeaveSettings: () => set({ pendingView: null, pendingMode: 'push' }),
	};
});

export const sameView = (a: View, b: View) =>
	a.kind === b.kind &&
	(a.kind !== 'poc' || (b.kind === 'poc' && a.id === b.id)) &&
	(a.kind !== 'account' || (b.kind === 'account' && a.name.toLowerCase() === b.name.toLowerCase())) &&
	(a.kind !== 'partner' || (b.kind === 'partner' && a.name.toLowerCase() === b.name.toLowerCase()));
