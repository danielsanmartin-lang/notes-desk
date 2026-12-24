export type Category = 'followup' | 'task' | 'poc';
export type Channel = 'email' | 'whatsapp' | 'call' | 'linkedin' | 'meeting';
export type ItemState = 'todo' | 'waiting' | 'done';
/** finished: la prueba terminó y falta la decisión del cliente (luego pasa a ganada o perdida). */
export type PocStatus = 'active' | 'paused' | 'finished' | 'won' | 'lost';
/** Una PoC o una RFP: comparten tabla, tareas, contactos e historial. */
export type PocKind = 'poc' | 'rfp';
/** Etapa de una RFP (sale de status, submitted_at y close_reason; ver shared/pocs.js). */
export type RfpStage = 'preparing' | 'submitted' | 'won' | 'lost' | 'declined';

/** Cómo termina una PoC o RFP (una descartada se guarda como perdida; ver outcomeOf en shared/pocs.js). */
export type Outcome = 'won' | 'lost' | 'declined';
/** Qué hacer con las tareas abiertas al cerrarla. */
export type OpenTasksChoice = 'keep' | 'complete' | 'delete' | 'account';

export interface Item {
	id: number;
	category: Category;
	poc_id: number | null;
	parent_id: number | null;
	title: string;
	notes: string | null;
	company: string | null;
	contact: string | null;
	channel: Channel | null;
	state: ItemState;
	due_date: string | null;
	remind_at: string | null;
	notified_at: string | null;
	waiting_since: string | null;
	touch_count: number;
	last_touch_at: string | null;
	message_template: string | null;
	flagged: boolean;
	/** En una PoC con partner: si va al partner. NULL = al cliente. */
	audience: 'client' | 'partner' | null;
	sort_order: number;
	created_at: string;
	updated_at: string;
	completed_at: string | null;
	deleted_at: string | null;
	poc_name: string | null;
	poc_color: string | null;
	poc_status: PocStatus | null;
	/** Si su proyecto es una PoC o una RFP. */
	poc_kind: PocKind | null;
	parent_title: string | null;
	/** Empresa de la tarea madre (en una subtarea), para saber a qué cuenta pertenece. */
	parent_company?: string | null;
	/** Enlace a la empresa en HubSpot de la cuenta de la tarea (su empresa o la de su PoC). */
	account_hubspot_url: string | null;
	/** Si la cuenta de la tarea (su empresa o la de su PoC) tiene un deal abierto. */
	account_deal_open: boolean;
	/** Solo en el buscador: trozo de nota o del historial donde aparece lo buscado. */
	snippet?: string | null;
	sub_total: number;
	sub_done: number;
	/** En las listas: sus subtareas, para enseñarlas debajo con su contador. */
	subs?: Item[];
}

export type ActivityKind =
	| 'created'
	| 'touch'
	| 'reply'
	| 'note'
	| 'done'
	| 'rescheduled'
	| 'paused'
	| 'resumed'
	| 'finished'
	| 'won'
	| 'lost'
	| 'submitted'
	| 'declined'
	| 'blocked'
	| 'unblocked';

export interface Activity {
	id: number;
	item_id: number | null;
	poc_id: number | null;
	kind: ActivityKind;
	channel: Channel | null;
	body: string | null;
	meta: { from?: string; to?: string; until?: string | null; next_date?: string | null; reasons?: string[]; competitor?: string } | null;
	occurred_at: string;
	/** Notas sueltas de una empresa (sin tarea ni PoC): a qué cuenta van. */
	company?: string | null;
	item_title?: string | null;
	item_parent_id?: number | null;
	poc_name?: string | null;
	/** En una PoC: viene de una tarea de su cuenta que no está metida en la PoC. */
	from_account?: boolean;
	/** Si lo que cambia de estado es una PoC o una RFP (para decir «RFP adjudicada» y no «PoC ganada»). */
	poc_kind?: PocKind | null;
}

export interface ItemList {
	items: Item[];
	done: Item[];
	/** Solo en Hoy: lo que no tiene fecha y te toca a ti. */
	undated?: Item[];
}

export interface ItemDetail {
	item: Item;
	subtasks: Item[];
	activity: Activity[];
}

export interface Poc {
	id: number;
	kind: PocKind;
	name: string;
	company: string | null;
	country: string | null;
	status: PocStatus;
	paused_until: string | null;
	color: string | null;
	hubspot_deal_id: string | null;
	hubspot_url: string | null;
	hubspot_name: string | null;
	hubspot_stage: string | null;
	hubspot_amount: number | null;
	hubspot_currency: string | null;
	hubspot_close_date: string | null;
	hubspot_synced_at: string | null;
	notes: string | null;
	sort_order: number;
	created_at: string;
	updated_at: string;
	closed_at: string | null;
	/** Cuándo terminó la prueba (se conserva al ganarla o perderla). */
	finished_at: string | null;
	owner: string | null;
	partner: string | null;
	start_date: string | null;
	target_end_date: string | null;
	amount: number | null;
	currency: string | null;
	/** Solo RFPs: fechas clave, portal de licitación, nº de expediente y cómo terminó. */
	submission_deadline: string | null;
	questions_deadline: string | null;
	award_date: string | null;
	submitted_at: string | null;
	portal_url: string | null;
	tender_ref: string | null;
	close_reason: 'declined' | null;
	/** Por qué terminó así (OUTCOME_REASONS en shared/pocs.js; la primera es la principal) y el detalle; solo si está concluida. */
	outcome_reasons: string[];
	outcome_note: string | null;
	/** Contra quién se compite; si son varios, separados por comas. */
	competitor: string | null;
	/** Cierre previsto puesto a mano (manda el del deal enlazado, si lo tiene; ver pocCloseDate). */
	expected_close_date: string | null;
	admin_count: number;
	/** Desde cuándo espera respuesta lo más antiguo del partner y del cliente (PoC y su cuenta). */
	partner_waiting_since: string | null;
	client_waiting_since: string | null;
	open_blockers_count: number;
	top_blocker_owner: BlockerOwner | null;
	top_blocker_since: string | null;
	has_plan: boolean;
	plan_prereqs_total: number;
	plan_prereqs_done: number;
	plan_kpis_total: number;
	plan_kpis_pass: number;
	total: number;
	done: number;
	waiting: number;
	last_activity_at: string | null;
	next: Item | null;
}

export type BlockerOwner = 'client' | 'engineering' | 'partner' | 'me';

export interface PocBlocker {
	id: number;
	poc_id: number;
	title: string;
	owner_kind: BlockerOwner;
	notes: string | null;
	created_at: string;
	resolved_at: string | null;
}

export interface PocPlanSummaryItem {
	label: string;
	value: string;
}

export interface PocPlanSummary {
	key_dates: PocPlanSummaryItem[];
	objectives: PocPlanSummaryItem[];
	scope: PocPlanSummaryItem[];
}

export interface PocPlanEvent {
	id: number;
	poc_id: number;
	date: string | null;
	day_label: string | null;
	phase: string | null;
	phase_title: string | null;
	title: string;
	kind: string;
	detail: string | null;
	owner: string | null;
	modality: string | null;
	duration: string | null;
	expected: string | null;
	done: boolean;
	sort_order: number;
}

export interface PocPlanPrereq {
	id: number;
	poc_id: number;
	num: number | null;
	title: string;
	client_action: string | null;
	vendor_action: string | null;
	due_date: string | null;
	lead_time: string | null;
	status: 'pending' | 'done';
	notes: string | null;
	sort_order: number;
}

export type KpiResult = 'pending' | 'pass' | 'issue' | 'na';

export interface PocPlanKpi {
	id: number;
	poc_id: number;
	category: string;
	name: string;
	how_to_verify: string | null;
	criteria: string | null;
	result: KpiResult;
	comments: string | null;
	sort_order: number;
}

export interface PocPlan {
	poc_id: number;
	source_file: string | null;
	title: string | null;
	subtitle: string | null;
	kickoff_date: string | null;
	start_date: string | null;
	tests_end_date: string | null;
	end_date: string | null;
	summary: PocPlanSummary;
	imported_at: string;
	updated_at: string;
	events: PocPlanEvent[];
	prereqs: PocPlanPrereq[];
	kpis: PocPlanKpi[];
}

export interface PocPlanAlerts {
	deadlines: {
		poc_id: number;
		poc_name: string;
		poc_color: string | null;
		poc_company: string | null;
		date: string;
		days: number;
	}[];
	prereqs: {
		id: number;
		poc_id: number;
		poc_name: string;
		poc_color: string | null;
		poc_company: string | null;
		title: string;
		due_date: string;
		days: number;
		client_action: string | null;
		vendor_action: string | null;
		lead_time: string | null;
	}[];
	milestones: {
		id: number;
		poc_id: number;
		poc_name: string;
		poc_color: string | null;
		poc_company: string | null;
		date: string;
		days: number;
		phase: string | null;
		title: string;
		kind: string;
		owner: string | null;
		duration: string | null;
		detail: string | null;
	}[];
}

export type ContactKind = 'main' | 'admin' | 'partner';

/** Persona de una PoC (la tabla se llama poc_admins por historia; kind dice qué es). */
export interface PocAdmin {
	id: number;
	poc_id: number;
	kind: ContactKind;
	name: string;
	email: string | null;
	role: string | null;
	sort_order: number;
	created_at: string;
}

export interface Counts {
	today: number;
	undated: number;
	overdue: number;
	upcoming: number;
	followups: number;
	followups_due: number;
	tasks: number;
	trash: number;
	pocs: Pick<
		Poc,
		| 'id'
		| 'kind'
		| 'name'
		| 'color'
		| 'status'
		| 'paused_until'
		| 'country'
		| 'total'
		| 'done'
		| 'waiting'
		| 'submitted_at'
		| 'submission_deadline'
		| 'close_reason'
		| 'target_end_date'
		| 'open_blockers_count'
	>[];
}

export interface WeekSummary {
	week: string;
	done: number;
	touches: number;
	replies: number;
}

export interface WeekLogEntry {
	/** En los cierres: razones y competidor. */
	meta: Activity['meta'];
	week: string;
	id: number;
	kind: ActivityKind;
	channel: Channel | null;
	body: string | null;
	occurred_at: string;
	item_id: number | null;
	title: string | null;
	category: Category | null;
	company: string | null;
	contact: string | null;
	parent_id: number | null;
	poc_id: number | null;
	poc_name: string | null;
	poc_kind: PocKind | null;
}

export interface WeekDetail {
	week: string;
	start: string;
	end: string;
	done: Item[];
	touches: WeekLogEntry[];
	replies: WeekLogEntry[];
	poc_events: WeekLogEntry[];
}

export type Appearance = 'system' | 'light' | 'dark';

export interface Settings {
	fup_days: number;
	/** Días sin nada nuevo para avisar de una PoC / RFP en curso. 0 = no avisar. */
	poc_stale_days: number;
	rfp_stale_days: number;
	/** Días sin nada nuevo para avisar de una cuenta con deal abierto. 0 = no avisar. */
	deal_stale_days: number;
	digest_time: string;
	shortcut: string;
	open_at_login: boolean;
	/** Buscar e instalar solas las versiones nuevas de GitHub (al abrir la app). */
	auto_update: boolean;
	poc_template: string;
	rfp_template: string;
	hubspot_portal_id: string;
	hubspot_owner_id: string;
	hubspot_pipeline_id: string;
	/** Nombres de las etapas de HubSpot puestos a mano. */
	hubspot_stages: { id: string; name: string }[];
	appearance: Appearance;
	theme: string;
	/** Festivos locales añadidos (o quitados, con cancel) a mano. */
	custom_holidays: CustomHoliday[];
	/** Último resumen diario que se mandó (lo escribe la app de escritorio). */
	/** Último resumen. skipped: por qué no se mandó ese día («sábado», el nombre de tu festivo…). */
	digest_info: { at: string; count: number; manual: boolean; skipped?: string | null } | null;
	/** Dónde estás tú: tus festivos tampoco cuentan, los follow-ups los saltan y ese día no hay resumen. */
	my_location: AccountLocation | null;
	/** El resumen diario solo en tus días laborables. */
	digest_workdays_only: boolean;
}

export interface CustomHoliday {
	city: string;
	date: string;
	name: string;
	/** Se repite cada año en ese día y mes. */
	yearly: boolean;
	/** Ese día NO es festivo en esa ciudad (quita uno de los que trae la app). */
	cancel: boolean;
}

/** Dónde está una cuenta: país ISO-2, región (código de subdivisión) y ciudad. */
export interface AccountLocation {
	country: string;
	region: string | null;
	city: string | null;
}

/** Un festivo que se ha descontado al contar los días sin movimiento. */
export interface SkippedHoliday {
	date: string;
	name: string;
	place: string;
	/** Es festivo tuyo (Ajustes → Festivos → Tu ubicación), no de la cuenta. */
	mine?: boolean;
}

/** Festivos (entre semana) de los próximos días para una tarea: los de su cuenta y los tuyos. */
export interface ItemDaysOff {
	location_label: string;
	my_location_label: string | null;
	holidays: SkippedHoliday[];
}

export type HolidayScope = 'national' | 'regional' | 'local';

export interface UpcomingHoliday {
	date: string;
	name: string;
	places: { label: string; scope: HolidayScope }[];
	/** Cuentas vivas que están en esos sitios. */
	accounts: string[];
	/** También es festivo donde estás tú. */
	mine: boolean;
}

export interface UpcomingHolidays {
	from: string;
	to: string;
	items: UpcomingHoliday[];
	/** Si no hay ninguno en el periodo: el siguiente (o varios, si caen el mismo día). */
	next: UpcomingHoliday[];
	accounts: number;
	/** Cuentas vivas sin ubicación propia (cuentan los festivos de su país). */
	unlocated: number;
	/** Tu ubicación, si la has puesto en Ajustes. */
	my_location_label: string | null;
}

export interface HolidayPlaces {
	years: [number, number];
	countries: Record<string, { name: string; regions: { code: string; name: string }[]; cities: { name: string; region: string }[] }>;
	/** Festivos locales de todos los municipios de España (festivos.io). pending: año → comunidades aún sin publicar. */
	local: { source: string | null; years: number[]; municipalities: number; pending: Record<string, string[]> };
}

export interface AccountSummary {
	key: string;
	name: string;
	followups: number;
	waiting: number;
	tasks: number;
	poc_items: number;
	overdue: number;
	next_due: string | null;
	pocs: Pick<Poc, 'id' | 'kind' | 'name' | 'color' | 'status'>[];
	last_activity_at: string | null;
	touches_30d: number;
	hubspot_company_id: string | null;
	hubspot_url: string | null;
	/** Hay un deal abierto con esta cuenta (y desde cuándo está marcado). */
	deal_open: boolean;
	deal_opened_at: string | null;
	/** Ubicación puesta a mano (null si no tiene). */
	country: string | null;
	region: string | null;
	city: string | null;
	/** La que se usa para sus festivos: la suya, la del país de sus PoCs o España. */
	location: AccountLocation;
	location_source: 'account' | 'poc' | 'default';
	location_label: string;
	/** Creada a mano desde Cuentas (sale aunque no tenga nada). */
	manual: boolean;
}

export interface PartnerSummary {
	key: string;
	name: string;
	/** Guardado en Partners; si no, solo sale porque alguna PoC o RFP lo nombra. */
	saved: boolean;
	aliases: string[];
	/** Su valor en «Partner (Primary/Secondary)» de los deals de HubSpot. */
	hubspot_value: string | null;
	hubspot_company_id: string | null;
	hubspot_url: string | null;
	website: string | null;
	notes: string | null;
	pocs: Pick<Poc, 'id' | 'kind' | 'name' | 'color' | 'status' | 'company'>[];
	accounts: { key: string; name: string; via: PartnerVia[] }[];
	/** Tareas y entradas del historial que lo nombran. */
	mentions: { items: number; notes: number };
	open_pocs: number;
	open_rfps: number;
	won: number;
	lost: number;
	/** Desde cuándo espera respuesta del partner lo más antiguo. */
	waiting_since: string | null;
	last_activity_at: string | null;
}

/** Por qué una cuenta va con un partner: por una PoC o RFP suya, puesta a mano o porque lo nombran sus tareas o notas. */
export type PartnerVia = 'poc' | 'manual' | 'mention';

export interface PartnerDetail extends Omit<PartnerSummary, 'pocs' | 'accounts'> {
	pocs: Poc[];
	accounts: (AccountSummary & { partner_via: PartnerVia[] })[];
	contacts: { name: string; email: string | null; role: string | null; pocs: { id: number; name: string; kind: PocKind }[] }[];
	partner_items: Item[];
	/** Tareas abiertas que lo nombran (fuera de las que esperan al partner). */
	mentioned_items: Item[];
	/** Entradas del historial que lo nombran. */
	activity: Activity[];
}

export interface PartnerStats {
	key: string;
	name: string;
	total: number;
	open: number;
	won: number;
	lost: number;
	win_rate: number | null;
	won_amounts: MoneySum[];
	open_amounts: MoneySum[];
}

export interface PartnerDeal extends HubspotDeal {
	role: 'primary' | 'secondary';
	mine: boolean;
	/** Empresa asociada al deal en HubSpot. */
	company: { id: string; name: string | null; url: string | null } | null;
	closed: boolean;
	won: boolean;
	poc: { id: number; kind: PocKind } | null;
}

export interface HubspotPartner {
	value: string;
	deals: number;
	mine: number;
	saved: boolean;
}

export interface AccountDetail extends AccountSummary {
	open: Item[];
	done: Item[];
	pocs: Poc[];
	contacts: {
		name: string;
		email: string | null;
		role: string | null;
		poc: string | null;
		kind: ContactKind | null;
		partner: string | null;
		tasks: number;
	}[];
	/** Partners con los que trabaja. */
	partners: { key: string; name: string; saved: boolean; via: PartnerVia[] }[];
	activity: Activity[];
	stats: { touches_30d: number; replies_30d: number; avg_response_days: number | null };
}

export type RegionKey = 'iberia' | 'latam' | 'dach' | 'none';
export interface MoneySum {
	currency: string;
	value: number;
}
export interface PocSummary {
	active: number;
	paused: number;
	finished: number;
	won: number;
	lost: number;
	win_rate: number | null;
	/** Duración media de la prueba en las PoCs terminadas (finalizadas, ganadas o perdidas), y en cuántas se basa. */
	avg_days: number | null;
	ended: number;
	amounts: MoneySum[];
	won_amounts: MoneySum[];
}

/** En cuántas aparece una razón ('none' = sin razones), en cuántas es la principal, su importe (solo de estas) y cuáles son. */
export interface ReasonStat {
	reason: string;
	n: number;
	main: number;
	amounts: MoneySum[];
	pocs: { id: number; name: string }[];
}

/** Resultados contra un competidor en el periodo. `pocs` y `rfps`: cuántas concluidas hay de cada. */
export interface CompetitorStat {
	name: string;
	won: number;
	lost: number;
	win_rate: number | null;
	lost_amounts: MoneySum[];
	pocs: number;
	rfps: number;
}

export interface Stats {
	weeks: number;
	region: 'all' | Exclude<RegionKey, 'none'>;
	activity_by_region: { region: RegionKey; touches: number; done: number; replies: number }[];
	regions: (PocSummary & { region: RegionKey })[];
	countries: { country: string; region: RegionKey; n: number; amounts: MoneySum[] }[];
	poc_days: { id: number; name: string; color: string | null; country: string | null; region: RegionKey; days: number }[];
	closes: { month: string; iberia: number; latam: number; dach: number; none: number; amounts: MoneySum[] }[];
	closes_earlier: number;
	from: string;
	to: string;
	totals: { done: number; touches: number; replies: number };
	previous: { done: number; touches: number; replies: number };
	response: { touched: number; answered: number; rate: number | null; avg_days: number | null };
	now: { mine: number; waiting: number; overdue: number };
	weekly: { week: string; done: number; touches: number; replies: number }[];
	waiting_buckets: { label: string; level: 'ok' | 'warn' | 'late' | 'cold'; n: number }[];
	channels: { channel: Channel | 'none'; n: number }[];
	accounts: { name: string; touches: number; done: number; replies: number; total: number }[];
	pocs: PocSummary;
	poc_reasons: Record<'won' | 'lost', ReasonStat[]>;
	competitors: CompetitorStat[];
	presales: {
		by_owner: { owner: string; active: number; paused: number; finished: number; total: number; amounts: MoneySum[] }[];
		schedule: { measured: number; on_time: number; late: number; avg_deviation_days: number | null; overdue_active: number };
		blockers: {
			open: number;
			resolved: number;
			avg_days: number | null;
			by_owner: { owner: BlockerOwner; open: number; resolved: number; total: number; avg_days: number }[];
		};
	};
	rfps: {
		preparing: number;
		submitted: number;
		won: number;
		lost: number;
		declined: number;
		win_rate: number | null;
		avg_prep_days: number | null;
		active_amounts: MoneySum[];
		submitted_amounts: MoneySum[];
		won_amounts: MoneySum[];
		reasons: Record<Outcome, ReasonStat[]>;
	};
	/** Resultados por partner (PoCs y RFPs). */
	partners: PartnerStats[];
}

export interface BackupEntry {
	name: string;
	date: string;
	size: number;
	modified_at: string;
	has_docs: boolean;
	kind: 'backup' | 'pre-restore';
}

export interface RestoreBackupResult {
	ok: boolean;
	restored: string;
	preventive_backup: string;
	docs_restored: boolean;
}

/** PoC o RFP activa sin nada nuevo desde hace `days` días (en ella o en su cuenta). */
export interface StalePoc {
	id: number;
	kind: PocKind;
	name: string;
	color: string | null;
	company: string | null;
	last_change_at: string | null;
	/** Fecha desde la que se cuenta: el último cambio, su creación o su fecha de inicio. */
	since: string;
	/** Días laborables (sin fines de semana ni festivos de su ubicación). */
	days: number;
	calendar_days: number;
	/** Festivos en laborable que no se han contado. */
	holidays: SkippedHoliday[];
	location_label: string;
	/** Tu ubicación (tus festivos tampoco cuentan), si la has puesto. */
	my_location_label: string | null;
}

/** Cuenta con deal abierto sin nada nuevo desde hace `days` días. */
export interface StaleDeal {
	key: string;
	name: string;
	opened_at: string;
	last_change_at: string | null;
	/** Fecha desde la que se cuenta: el último cambio en la cuenta o cuándo se marcó el deal. */
	since: string;
	/** Días laborables (sin fines de semana ni festivos de su ubicación). */
	days: number;
	calendar_days: number;
	/** Festivos en laborable que no se han contado. */
	holidays: SkippedHoliday[];
	location_label: string;
	/** Tu ubicación (tus festivos tampoco cuentan), si la has puesto. */
	my_location_label: string | null;
}

/** Fecha límite de una RFP sin presentar que vence en los próximos días (o ya vencida, si es la entrega). */
export interface RfpDeadline {
	id: number;
	name: string;
	color: string | null;
	company: string | null;
	what: 'questions' | 'submission';
	date: string;
	/** Días que faltan (negativo: vencida). */
	days: number;
}

/** PoC finalizada hace días o RFP con la adjudicación pasada, sin decisión. */
export interface PendingDecision {
	id: number;
	kind: PocKind;
	name: string;
	color: string | null;
	company: string | null;
	/** Cuándo terminó la prueba o cuándo se esperaba la adjudicación. */
	since: string;
	days: number;
}

/** Un archivo adjunto a una PoC o RFP. */
export interface PocDocument {
	name: string;
	size: number;
	modified_at: string;
	/** Cuándo se adjuntó (fecha de creación del archivo en su carpeta). */
	added_at: string;
	/** Si es un enlace (un .webloc o .url de la carpeta): adónde lleva. */
	url?: string;
}

export interface Suggestions {
	companies: string[];
	contacts: { value: string; company: string | null }[];
	owners: string[];
	partners: string[];
	competitors: string[];
	/** Formas de nombrar a cada partner (en minúsculas y sin acentos), para detectarlo al escribir. */
	partner_terms: { term: string; name: string }[];
}

export interface Meta {
	dbPath?: string;
	backupsDir?: string;
	version?: string;
	dev?: boolean;
	today: string;
}

/** Una release de GitHub (server/releases.js). */
export interface Release {
	version: string;
	tag: string;
	name: string;
	published_at: string | null;
	/** Notas en Markdown. */
	notes: string;
	url: string | null;
	asset: { name: string; url: string; size: number | null; sha256: string | null } | null;
}

export interface ReleasesInfo {
	current: string | null;
	releases: Release[];
}

export interface HubspotDeal {
	id: string;
	name: string | null;
	stage: string | null;
	amount: number | null;
	currency: string | null;
	closeDate: string | null;
	url: string | null;
}

export interface AgendaPlanEvent extends PocPlanEvent {
	poc_name: string;
	poc_color: string | null;
	poc_company: string | null;
}

export interface AgendaPlanPrereq extends PocPlanPrereq {
	poc_name: string;
	poc_color: string | null;
	poc_company: string | null;
}

export type AgendaMilestoneKind = 'poc_start' | 'poc_end' | 'rfp_questions' | 'rfp_submission' | 'rfp_award';

export interface AgendaMilestone {
	id: string;
	kind: AgendaMilestoneKind;
	poc_id: number;
	poc_name: string;
	poc_color: string | null;
	poc_company: string | null;
	date: string;
	label: string;
}

export interface AgendaData {
	from: string;
	to: string;
	items: Item[];
	plan_events: AgendaPlanEvent[];
	plan_prereqs: AgendaPlanPrereq[];
	milestones: AgendaMilestone[];
}

export interface SearchPlanHit {
	kind: 'prereq' | 'event' | 'kpi';
	id: number;
	poc_id: number;
	poc_name: string;
	poc_color: string | null;
	title: string;
	subtitle: string;
}

export interface SearchBlockerHit {
	id: number;
	poc_id: number;
	poc_name: string;
	poc_color: string | null;
	title: string;
	owner_kind: BlockerOwner;
	resolved_at: string | null;
}

export interface SearchNoteHit {
	id: number;
	poc_id: number | null;
	poc_name: string | null;
	poc_color: string | null;
	company: string | null;
	body: string;
	occurred_at: string;
}

export interface SearchDocumentHit {
	poc_id: number;
	poc_name: string;
	poc_color: string | null;
	poc_kind: PocKind;
	name: string;
	url: string | null;
}

export interface SearchResult {
	items: Item[];
	pocs: Poc[];
	accounts: string[];
	partners: string[];
	plan_hits: SearchPlanHit[];
	blockers: SearchBlockerHit[];
	notes: SearchNoteHit[];
	documents: SearchDocumentHit[];
}
