import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { toast } from 'sonner';
import { toDateStr } from '../../shared/dates.js';
import { api, qs, upload } from './client';
import type {
	AccountDetail,
	AccountSummary,
	Activity,
	AgendaData,
	HubspotPartner,
	PartnerDeal,
	PartnerDetail,
	PartnerSummary,
	BackupEntry,
	Counts,
	HolidayPlaces,
	HubspotDeal,
	Item,
	ItemDaysOff,
	ItemDetail,
	ItemList,
	KpiResult,
	Meta,
	Poc,
	PocAdmin,
	PocBlocker,
	PocDocument,
	PocPlan,
	PocPlanAlerts,
	PocPlanEvent,
	PocPlanKpi,
	PocPlanPrereq,
	ReleasesInfo,
	RestoreBackupResult,
	RfpDeadline,
	SearchResult,
	Settings,
	UpcomingHolidays,
	StaleDeal,
	StalePoc,
	Stats,
	Suggestions,
	WeekDetail,
	WeekSummary,
	OpenTasksChoice,
	PendingDecision,
} from './types';

export type ListView = 'today' | 'upcoming' | 'followups' | 'tasks' | 'poc' | 'trash';

export const useItems = (view: ListView, params: { poc?: number; includePoc?: boolean } = {}) =>
	useQuery({
		queryKey: ['items', view, params],
		queryFn: () => api<ItemList>(`/items?${qs({ view, poc: params.poc, includePoc: params.includePoc })}`),
	});

export const useItem = (id: number | null) =>
	useQuery({ queryKey: ['item', id], queryFn: () => api<ItemDetail>(`/items/${id}`), enabled: id != null, retry: false });

export const useCounts = () => useQuery({ queryKey: ['counts'], queryFn: () => api<Counts>('/counts') });
export const usePocs = () => useQuery({ queryKey: ['pocs'], queryFn: () => api<Poc[]>('/pocs') });
export const usePoc = (id: number) =>
	useQuery({
		queryKey: ['poc', id],
		queryFn: () =>
			api<{
				poc: Poc;
				contacts: PocAdmin[];
				activity: Activity[];
				account_items: Item[];
				blockers: PocBlocker[];
				plan: PocPlan | null;
			}>(`/pocs/${id}`),
		retry: false,
	});
export const usePocPlanAlerts = () => useQuery({ queryKey: ['poc-plan-alerts'], queryFn: () => api<PocPlanAlerts>('/pocs/plan-alerts') });
export const usePendingDecisions = () => useQuery({ queryKey: ['pending-decisions'], queryFn: () => api<PendingDecision[]>('/pocs/decisions') });
export const useRfpDeadlines = () => useQuery({ queryKey: ['rfp-deadlines'], queryFn: () => api<RfpDeadline[]>('/rfps/deadlines') });
/** Documentos de una PoC o RFP. Se refresca al volver a la ventana: lo que se deje en la carpeta desde Finder también sale. */
export const useDocuments = (pocId: number, enabled = true) =>
	useQuery({
		queryKey: ['documents', pocId],
		queryFn: () => api<PocDocument[]>(`/pocs/${pocId}/documents`),
		enabled,
		staleTime: 0,
	});
export const useStalePocs = () => useQuery({ queryKey: ['stale-pocs'], queryFn: () => api<StalePoc[]>('/pocs/stale') });
export const useStaleDeals = () => useQuery({ queryKey: ['stale-deals'], queryFn: () => api<StaleDeal[]>('/deals/stale') });
export const useAccounts = () => useQuery({ queryKey: ['accounts'], queryFn: () => api<AccountSummary[]>('/accounts') });
export const usePartners = () => useQuery({ queryKey: ['partners'], queryFn: () => api<PartnerSummary[]>('/partners') });
export const usePartner = (name: string) =>
	useQuery({ queryKey: ['partner', name], queryFn: () => api<PartnerDetail>(`/partners/${encodeURIComponent(name)}`), retry: false });
/** Deals de HubSpot del partner (en vivo). Clave aparte de 'partner' para no repetir la llamada con cada cambio. */
export const usePartnerDeals = (name: string, value: string | null) =>
	useQuery({
		queryKey: ['hubspot-partner-deals', value],
		queryFn: () => api<PartnerDeal[]>(`/partners/${encodeURIComponent(name)}/deals`),
		enabled: !!value,
		retry: false,
		staleTime: 5 * 60_000,
	});
export const useHubspotPartners = (enabled: boolean) =>
	useQuery({
		queryKey: ['hubspot-partners'],
		queryFn: () => api<HubspotPartner[]>('/hubspot/partners'),
		enabled,
		retry: false,
		staleTime: 5 * 60_000,
	});
export const useUpcomingHolidays = (days = 7) =>
	useQuery({ queryKey: ['holidays-upcoming', days], queryFn: () => api<UpcomingHolidays>(`/holidays/upcoming?days=${days}`) });
export const useItemDaysOff = (id: number, enabled = true) =>
	useQuery({ queryKey: ['item-days-off', id], queryFn: () => api<ItemDaysOff>(`/items/${id}/days-off`), enabled, staleTime: 60_000 });
export const useHolidayPlaces = () =>
	useQuery({ queryKey: ['holiday-places'], queryFn: () => api<HolidayPlaces>('/holidays/places'), staleTime: Infinity });
export const useAccount = (name: string, enabled = true) =>
	useQuery({
		queryKey: ['account', name],
		queryFn: () => api<AccountDetail>(`/accounts/${encodeURIComponent(name)}`),
		retry: false,
		enabled: enabled && !!name,
	});
export const useStats = (weeks: number, region: string) =>
	useQuery({
		queryKey: ['stats', weeks, region],
		queryFn: () => api<Stats>(`/stats?${qs({ weeks, region: region === 'all' ? undefined : region })}`),
		placeholderData: (prev) => prev,
	});
export const useWeeks = () => useQuery({ queryKey: ['weeks'], queryFn: () => api<WeekSummary[]>('/weeks') });
export const useWeek = (week: string | undefined) =>
	useQuery({ queryKey: ['week', week], queryFn: () => api<WeekDetail>(`/weeks/${week}`), enabled: !!week });
export const useAgenda = (from: string, to: string) =>
	useQuery({
		queryKey: ['agenda', from, to],
		queryFn: () => api<AgendaData>(`/agenda?${qs({ from, to })}`),
		placeholderData: (prev) => prev,
	});
export const useSearch = (q: string) =>
	useQuery({
		queryKey: ['search', q],
		queryFn: () => api<SearchResult>(`/search?${qs({ q })}`),
		enabled: q.trim().length > 0,
		placeholderData: (prev) => prev,
	});
/** Buscador del Inicio. Va bajo 'items' para refrescarse con cada cambio en las tareas. */
export const useSearchItems = (q: string) =>
	useQuery({
		queryKey: ['items', 'search', q],
		queryFn: () => api<ItemList>(`/search/items?${qs({ q })}`),
		enabled: q.trim().length > 0,
		placeholderData: (prev) => prev,
	});
export const useSuggestions = () =>
	useQuery({ queryKey: ['suggestions'], queryFn: () => api<Suggestions>('/suggestions'), staleTime: 30_000 });
export const useSettings = () => useQuery({ queryKey: ['settings'], queryFn: () => api<Settings>('/settings') });
export const useBackups = () => useQuery({ queryKey: ['backups'], queryFn: () => api<BackupEntry[]>('/backups') });
export const useReleases = () =>
	useQuery({ queryKey: ['releases'], queryFn: () => api<ReleasesInfo>('/releases'), staleTime: 5 * 60_000, retry: false });
export const useMeta = () => useQuery({ queryKey: ['meta'], queryFn: () => api<Meta>('/meta'), refetchInterval: 60_000 });
export const useHubspotStatus = () =>
	useQuery({ queryKey: ['hubspot-status'], queryFn: () => api<{ connected: boolean }>('/hubspot/status'), staleTime: 60_000 });
export const useHubspotSearch = (q: string, enabled: boolean) =>
	useQuery({
		queryKey: ['hubspot-search', q],
		queryFn: () => api<HubspotDeal[]>(`/hubspot/search?${qs({ q })}`),
		enabled,
		retry: false,
		placeholderData: (prev) => prev,
	});

/** Hoy según el servidor (cambia a medianoche aunque la app siga abierta). */
export function useToday() {
	const { data } = useMeta();
	return data?.today ?? toDateStr(new Date());
}

type ItemInput = Partial<Omit<Item, 'flagged'>> & { flagged?: boolean };

/** Todas las escrituras. Tras cada una se refresca todo (la app es pequeña) y los errores salen en un toast. */
export function useActions() {
	const qc = useQueryClient();
	return useMemo(() => {
		const run = async <T>(p: Promise<T>): Promise<T> => {
			try {
				return await p;
			} catch (e) {
				toast.error((e as Error).message);
				throw e;
			} finally {
				qc.invalidateQueries();
			}
		};
		const post = <T>(path: string, body?: unknown) => run(api<T>(path, { method: 'POST', body: body ?? {} }));
		return {
			create: (data: ItemInput) => post<Item>('/items', data),
			update: (id: number, data: ItemInput) => run(api<Item>(`/items/${id}`, { method: 'PATCH', body: data })),
			complete: (id: number) => post<Item>(`/items/${id}/complete`),
			reopen: (id: number) => post<Item>(`/items/${id}/reopen`),
			touch: (id: number, body: { channel?: string | null; body?: string; next_date?: string | null }) =>
				post<{ item: Item; activity_id: number }>(`/items/${id}/touch`, body),
			reply: (id: number, body: { body?: string; complete?: boolean }) =>
				post<{ item: Item; activity_id: number }>(`/items/${id}/reply`, body),
			note: (id: number, body: string) => post<Activity>(`/items/${id}/note`, { body }),
			/** Nota para el historial de una PoC o, sin PoC, de una empresa. */
			addNote: (data: { body: string; poc_id?: number | null; company?: string | null }) => post<Activity>('/notes', data),
			remove: (id: number) => post<Item>(`/items/${id}/delete`),
			restore: (id: number) => post<Item>(`/items/${id}/restore`),
			purge: (id: number) => run(api(`/items/${id}`, { method: 'DELETE' })),
			emptyTrash: () => post<{ deleted: number }>('/trash/empty'),
			reorder: (ids: number[]) => post('/items/reorder', { ids }),
			deleteActivity: (id: number) => run(api(`/activity/${id}`, { method: 'DELETE' })),
			createPoc: (data: Partial<Poc> & { hubspot?: string; use_template?: boolean }) => post<Poc>('/pocs', data),
			updatePoc: (id: number, data: Partial<Poc> & { hubspot?: string | null }) =>
				run(api<Poc>(`/pocs/${id}`, { method: 'PATCH', body: data })),
			setPocStatus: (
				id: number,
				body: {
					status: string;
					paused_until?: string | null;
					body?: string;
					date?: string | null;
					reasons?: string[];
					note?: string | null;
					competitor?: string | null;
					open_tasks?: OpenTasksChoice | null;
					recontact_date?: string | null;
				},
			) => post<Poc>(`/pocs/${id}/status`, body),
			/** Razones, detalle y competidor de una ya concluida. */
			setOutcome: (id: number, body: { reasons: string[]; note: string | null; competitor?: string | null }) =>
				post<Poc>(`/pocs/${id}/outcome`, body),
			deletePoc: (id: number) => run(api(`/pocs/${id}`, { method: 'DELETE' })),
			pocNote: (id: number, body: string) => post<Activity>(`/pocs/${id}/note`, { body }),
			snoozeStale: (id: number, until: string | null) => post(`/pocs/${id}/stale-snooze`, { until }),
			addAdmin: (pocId: number, data: Partial<PocAdmin>) => post<PocAdmin>(`/pocs/${pocId}/admins`, data),
			updateAdmin: (id: number, data: Partial<PocAdmin>) =>
				run(api<PocAdmin>(`/poc-admins/${id}`, { method: 'PATCH', body: data })),
			deleteAdmin: (id: number) => run(api(`/poc-admins/${id}`, { method: 'DELETE' })),
			addBlocker: (pocId: number, data: { title: string; owner_kind: PocBlocker['owner_kind']; notes?: string | null }) =>
				post<PocBlocker>(`/pocs/${pocId}/blockers`, data),
			updateBlocker: (id: number, data: Partial<Pick<PocBlocker, 'title' | 'owner_kind' | 'notes'>>) =>
				run(api<PocBlocker>(`/poc-blockers/${id}`, { method: 'PATCH', body: data })),
			resolveBlocker: (id: number, body?: { resolved?: boolean; note?: string | null }) =>
				post<PocBlocker>(`/poc-blockers/${id}/resolve`, body),
			deleteBlocker: (id: number) => run(api(`/poc-blockers/${id}`, { method: 'DELETE' })),
			importPocPlan: (pocId: number, file: File) =>
				run(upload<{ plan: PocPlan; updated: boolean; preserved: { prereqs: number; kpis: number } }>(`/pocs/${pocId}/plan/import`, file)),
			deletePocPlan: (pocId: number) => run(api(`/pocs/${pocId}/plan`, { method: 'DELETE' })),
			updatePlanPrereq: (id: number, data: { status?: 'pending' | 'done'; notes?: string | null }) =>
				run(api<PocPlanPrereq>(`/poc-plan-prereqs/${id}`, { method: 'PATCH', body: data })),
			updatePlanKpi: (id: number, data: { result?: KpiResult; comments?: string | null }) =>
				run(api<PocPlanKpi>(`/poc-plan-kpis/${id}`, { method: 'PATCH', body: data })),
			updatePlanEvent: (id: number, data: { done?: boolean }) =>
				run(api<PocPlanEvent>(`/poc-plan-events/${id}`, { method: 'PATCH', body: data })),
			syncHubspot: (id: number) => post<Poc>(`/pocs/${id}/hubspot/sync`),
			/** Sube varios archivos a los documentos de una PoC o RFP, uno detrás de otro. */
			uploadDocuments: (pocId: number, files: File[]) =>
				run(
					(async () => {
						const out: PocDocument[] = [];
						for (const f of files) out.push(await upload<PocDocument>(`/pocs/${pocId}/documents`, f));
						return out;
					})(),
				),
			/** Adjunta un enlace (Google Doc, Sheet…) a una PoC o RFP. Sin título, el servidor pone uno. */
			addLink: (pocId: number, url: string, title?: string) => post<PocDocument>(`/pocs/${pocId}/links`, { url, title }),
			deleteDocument: (pocId: number, name: string) =>
				run(api(`/pocs/${pocId}/documents/${encodeURIComponent(name)}`, { method: 'DELETE' })),
			createAccount: (data: { name: string; hubspot?: string }) => post<AccountSummary>('/accounts', data),
			renameAccount: (name: string, next: string, merge = false) =>
				run(api<AccountSummary>(`/accounts/${encodeURIComponent(name)}/name`, { method: 'PUT', body: { name: next, merge } })),
			deleteAccount: (name: string) => run(api(`/accounts/${encodeURIComponent(name)}`, { method: 'DELETE' })),
			createPartner: (data: { name: string; hubspot_value?: string | null; aliases?: string[] | string }) =>
				post<PartnerDetail>('/partners', data),
			updatePartner: (
				name: string,
				data: Partial<Pick<PartnerSummary, 'name' | 'hubspot_value' | 'website' | 'notes'>> & { aliases?: string[] | string; hubspot?: string | null },
			) => run(api<PartnerDetail>(`/partners/${encodeURIComponent(name)}`, { method: 'PATCH', body: data })),
			linkPartnerAccount: (name: string, account: string) =>
				post<PartnerDetail>(`/partners/${encodeURIComponent(name)}/accounts`, { account }),
			unlinkPartnerAccount: (name: string, account: string) =>
				run(api<PartnerDetail>(`/partners/${encodeURIComponent(name)}/accounts/${encodeURIComponent(account)}`, { method: 'DELETE' })),
			deletePartner: (name: string) => run(api(`/partners/${encodeURIComponent(name)}`, { method: 'DELETE' })),
			setAccountHubspot: (name: string, hubspot: string | null) =>
				run(api(`/accounts/${encodeURIComponent(name)}/hubspot`, { method: 'PUT', body: { hubspot } })),
			/** Marca o desmarca que hay un deal abierto con la cuenta. */
			setAccountDeal: (name: string, open: boolean) =>
				run(api(`/accounts/${encodeURIComponent(name)}/deal`, { method: 'PUT', body: { open } })),
			setAccountLocation: (name: string, location: { country: string | null; region: string | null; city: string | null }) =>
				run(api<AccountSummary>(`/accounts/${encodeURIComponent(name)}/location`, { method: 'PUT', body: location })),
			snoozeStaleDeal: (name: string, until: string | null) => post(`/accounts/${encodeURIComponent(name)}/deal-snooze`, { until }),
			saveSettings: (patch: Partial<Settings>) => run(api<Settings>('/settings', { method: 'PATCH', body: patch })),
			createBackup: () => post<BackupEntry>('/backups'),
			restoreBackup: (name: string) => post<RestoreBackupResult>(`/backups/${encodeURIComponent(name)}/restore`),
		};
	}, [qc]);
}
