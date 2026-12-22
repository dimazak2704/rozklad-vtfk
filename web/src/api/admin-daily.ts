/**
 * Щоденна робота диспетчера: панель, відсутності, зачеплені пари, варіанти, зміни з підтвердженням,
 * розпорядження та їхні файли (CONTRACTS §2, §6). Хуки TanStack Query; ключі — з `qk`, запити — через `api`.
 */
import {
  keepPreviousData,
  queryOptions,
  useIsMutating,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
  type FetchStatus,
  type QueryClient,
} from '@tanstack/react-query';
import { compareIsoDates } from '@/lib/date';
import { saveBlob } from '@/lib/download';
import { api } from './client';
import { isApiError, onlyWarnings } from './errors';
import { useServerEvent } from './live';
import { qk } from './queryKeys';
import type {
  AbsenceDto,
  AbsenceRequest,
  AffectedLessonDto,
  BatchChangesRequest,
  ChangeDto,
  CreateChangeRequest,
  DashboardDto,
  DayPlanDto,
  DocumentFormat,
  IsoDate,
  LessonOptionsDto,
  OptionDto,
  OrderDto,
  OrderNumberingDto,
  OrderRevisionDto,
  OrderStatus,
  OrderSummaryDto,
  Page,
  TeacherAvailabilityDto,
  UpdateChangeRequest,
  Uuid,
} from './types';

// ───────────────────────── Типи області (доповнення до types.ts) ─────────────────────────

/** Зачеплена пара з датою (відсутність може тривати кілька днів, а LessonView дати не має). */
export type AffectedLesson = AffectedLessonDto;

/** Варіант рішення в порядку сервера (рекомендатор v2, CONTRACTS §2). */
export type ChangeOption = OptionDto;
export type LessonOptions = LessonOptionsDto;

export interface OrdersQuery {
  from?: IsoDate;
  to?: IsoDate;
  q?: string;
  status?: OrderStatus;
  page?: number;
  size?: number;
  sort?: string;
}


// ───────────────────────── Запити ─────────────────────────

export function useDashboard(date: IsoDate) {
  return useQuery({
    queryKey: qk.admin.dashboard(date),
    queryFn: ({ signal }) => api.get<DashboardDto>('/admin/dashboard', { date }, { signal }),
    placeholderData: keepPreviousData,
    // строки підтверджень спливають і без подій: оновлюємо щохвилини
    refetchInterval: 60_000,
  });
}

/** Відсутності, що перетинають проміжок дат (лише активні). */
export function useAbsences(from: IsoDate, to: IsoDate) {
  return useQuery({
    queryKey: qk.admin.absences.list({ from, to }),
    queryFn: ({ signal }) => api.get<AbsenceDto[]>('/admin/absences', { from, to }, { signal }),
    placeholderData: keepPreviousData,
  });
}

/** Опції запиту зачеплених пар відсутності (для useQuery/useQueries). */
export function affectedLessonsQuery(absence: Pick<AbsenceDto, 'id' | 'dateFrom' | 'dateTo'>) {
  return queryOptions({
    queryKey: qk.admin.absences.affected(absence.id),
    queryFn: ({ signal }) => api.get<AffectedLesson[]>(`/admin/absences/${absence.id}/affected`, undefined, { signal }),
  });
}

/** Опції запиту змін дати (будь-якого стану). */
export function changesQuery(date: IsoDate) {
  return queryOptions({
    queryKey: qk.admin.changes.list({ date }),
    queryFn: ({ signal }) => api.get<ChangeDto[]>('/admin/changes', { date }, { signal }),
  });
}

interface Combined<T> {
  data: Array<T | undefined>;
  pending: boolean;
  /** Хоч один запит без даних чекає мережі (без інтернету TanStack ставить його на паузу). */
  paused: boolean;
  error: unknown;
}

/** Стабільна функція combine: результат структурно спільний, тож посилання не змінюються без потреби. */
function combineResults<T>(
  results: ReadonlyArray<{ data: T | undefined; isPending: boolean; fetchStatus: FetchStatus; error: unknown }>,
): Combined<T> {
  return {
    data: results.map((r) => r.data),
    pending: results.some((r) => r.isPending),
    paused: results.some((r) => r.isPending && r.fetchStatus === 'paused'),
    error: results.find((r) => r.error)?.error ?? null,
  };
}

/** Зачеплені пари кожної відсутності (окремий запит на відсутність, як у контракті). */
export function useAffectedLessons(absences: ReadonlyArray<Pick<AbsenceDto, 'id' | 'dateFrom' | 'dateTo'>>): Combined<AffectedLesson[]> {
  return useQueries({ queries: absences.map((absence) => affectedLessonsQuery(absence)), combine: combineResults<AffectedLesson[]> });
}

/** Зміни кількох дат (тиждень на екрані «Заміни»). */
export function useChangesForDates(dates: readonly IsoDate[]): Combined<ChangeDto[]> {
  return useQueries({ queries: dates.map((date) => changesQuery(date)), combine: combineResults<ChangeDto[]> });
}

export function useLessonOptions(lessonId: Uuid | null) {
  return useQuery({
    queryKey: qk.admin.lessonOptions(lessonId ?? 'none'),
    queryFn: ({ signal }) => api.get<LessonOptions>(`/admin/lessons/${lessonId ?? ''}/options`, undefined, { signal }),
    enabled: lessonId !== null,
  });
}

/**
 * Стан кожного активного викладача на парі заняття (ручне «Інший викладач…»): вільні першими, далі за абеткою.
 * `q` фільтрує на сервері за прізвищем.
 */
export function useTeacherAvailability(lessonId: Uuid | null, q: string) {
  const query = q.trim();
  return useQuery({
    queryKey: qk.admin.teacherAvailability(lessonId ?? 'none', query),
    queryFn: ({ signal }) =>
      api.get<TeacherAvailabilityDto[]>(`/admin/lessons/${lessonId ?? ''}/teacher-availability`, query ? { q: query } : undefined, { signal }),
    enabled: lessonId !== null,
    placeholderData: keepPreviousData,
  });
}

/** Пропозиція на всі невирішені пари відсутності за дату. Нічого не створює. */
export function useDayPlan(absenceId: Uuid | null, date: IsoDate) {
  return useQuery({
    queryKey: qk.admin.dayPlan(absenceId ?? 'none', date),
    queryFn: ({ signal }) => api.get<DayPlanDto>(`/admin/absences/${absenceId ?? ''}/plan`, { date }, { signal }),
    enabled: absenceId !== null,
  });
}

/** Усі зміни дати (будь-якого стану): рішення, історія, строки підтвердження. */
export function useChanges(date: IsoDate) {
  return useQuery({ ...changesQuery(date), placeholderData: keepPreviousData });
}

/**
 * Чернетка розпорядження на дату (сервер будує або оновлює її під час запиту). Копії для наступного відкриття сторінки
 * не тримаємо: поки людина була деінде, чернетку могли опублікувати, і примітки писали б у документ, якого вже немає.
 */
export function useOrderDraft(date: IsoDate, enabled = true) {
  return useQuery({
    queryKey: qk.admin.orders.draft(date),
    queryFn: ({ signal }) => api.get<OrderDto>('/admin/orders/draft', { date }, { signal }),
    enabled,
    gcTime: 0,
  });
}

export function useOrder(id: Uuid | null) {
  return useQuery({
    queryKey: qk.admin.orders.detail(id ?? 'none'),
    queryFn: ({ signal }) => api.get<OrderDto>(`/admin/orders/${id ?? ''}`, undefined, { signal }),
    enabled: id !== null,
    // чернетку могли опублікувати, поки її не було на екрані: копію з памʼяті завжди перечитуємо
    staleTime: (query) => (query.state.data?.status === 'DRAFT' ? 0 : 30_000),
  });
}

/** Попередні версії виправленого розпорядження (найновіша першою); для невиправленого — не питаємо. */
export function useOrderRevisions(id: Uuid | null, enabled = true) {
  return useQuery({
    queryKey: qk.admin.orders.revisions(id ?? 'none'),
    queryFn: ({ signal }) => api.get<OrderRevisionDto[]>(`/admin/orders/${id ?? ''}/revisions`, undefined, { signal }),
    enabled: id !== null && enabled,
  });
}

export function useOrders(query: OrdersQuery, enabled = true) {
  return useQuery({
    queryKey: qk.admin.orders.list({ ...query }),
    queryFn: ({ signal }) => api.get<Page<OrderSummaryDto>>('/admin/orders', { ...query }, { signal }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/**
 * Номер, який отримає розпорядження: останній опублікований у межах семестру + 1 (DOMAIN §8).
 * Остаточний номер присвоює сервер під час публікації — це лише попередження в діалозі.
 */
export function useNextOrderNumber(semester: { id: Uuid } | undefined) {
  // номер дає сервер (GET /admin/orders/numbering): max(останній + 1, перший номер семестру); список
  // розпоряджень відсортовано за датою, тож «перше в списку» — не обовʼязково з найбільшим номером
  const query = useQuery({
    queryKey: qk.admin.orders.numbering(semester?.id ?? ''),
    queryFn: ({ signal }) =>
      api.get<OrderNumberingDto>('/admin/orders/numbering', { semesterId: semester?.id }, { signal }),
    enabled: semester !== undefined,
  });
  return { ...query, lastNumber: query.data?.lastNumber ?? null, nextNumber: query.data?.nextNumber ?? null };
}

// ───────────────────────── Зміни стану ─────────────────────────

/** Після будь-якої дії диспетчера оновлюємо все, що з неї випливає: пари, варіанти, панель, чернетку. */
export function invalidateDaily(queryClient: QueryClient): void {
  for (const queryKey of [qk.admin.changes.all, qk.admin.absences.all, ['admin', 'dashboard'], ['admin', 'lesson-options'], qk.admin.orders.all]) {
    void queryClient.invalidateQueries({ queryKey });
  }
}

/**
 * 409: дію не прийнято, бо день уже інший (пару вирішив колега, викладача зайняли, відсутність змінили) — показуємо
 * свіжий стан. Лише попередження (`onlyWarnings`) — не розбіжність: диспетчер ще вирішує, чи зберегти все одно.
 */
function refreshOnConflict(queryClient: QueryClient, error: unknown): void {
  if (isApiError(error) && error.isConflict && !onlyWarnings(error)) invalidateDaily(queryClient);
}

/** Чи припадає відсутність хоч на один день проміжку. */
export function absenceTouches(absence: Pick<AbsenceDto, 'dateFrom' | 'dateTo'>, from: IsoDate, to: IsoDate): boolean {
  return compareIsoDates(absence.dateFrom, to) <= 0 && compareIsoDates(from, absence.dateTo) <= 0;
}

/**
 * Збережена відсутність — одразу в списках днів, на які вона припадає, і ні в яких інших: поки вони перечитуються,
 * екран не каже, що її «вже немає».
 */
function rememberAbsence(queryClient: QueryClient, saved: AbsenceDto): void {
  for (const [queryKey, list] of queryClient.getQueriesData<AbsenceDto[]>({ queryKey: [...qk.admin.absences.all, 'list'] })) {
    const { from, to } = queryKey[3] as { from: IsoDate; to: IsoDate };
    if (!list) continue;
    const others = list.filter(({ id }) => id !== saved.id);
    // порядок — як у сервера, щоб після перечитування рядки не стрибали
    const next = absenceTouches(saved, from, to)
      ? [...others, saved].sort((a, b) => compareIsoDates(a.dateFrom, b.dateFrom) || a.createdAt.localeCompare(b.createdAt))
      : others;
    queryClient.setQueryData(queryKey, next);
  }
}

export function useCreateAbsence() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: AbsenceRequest) => api.post<AbsenceDto>('/admin/absences', body),
    onSuccess: (saved) => {
      rememberAbsence(queryClient, saved);
      invalidateDaily(queryClient);
    },
    onError: (error) => refreshOnConflict(queryClient, error),
  });
}

/** PUT відсутності з `version` (оптимістичне блокування): на 409 `stale-data` одразу перечитуємо дані. */
export function useUpdateAbsence() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: Uuid; body: AbsenceRequest }) => api.put<AbsenceDto>(`/admin/absences/${id}`, body),
    onSuccess: (saved) => {
      rememberAbsence(queryClient, saved);
      invalidateDaily(queryClient);
    },
    onError: (error) => refreshOnConflict(queryClient, error),
  });
}

/**
 * Свіжа відсутність із сервера (`GET /admin/absences/{id}`, будь-який стан) — після 409 `stale-data`
 * діалог бере версію й поля звідси, а не зі знімка сторінки. Ключ — під `absences.all`, тож
 * `invalidateDaily` його теж оновлює.
 */
export function fetchAbsence(queryClient: QueryClient, id: Uuid): Promise<AbsenceDto> {
  return queryClient.fetchQuery({
    queryKey: [...qk.admin.absences.all, 'detail', id],
    queryFn: ({ signal }) => api.get<AbsenceDto>(`/admin/absences/${id}`, undefined, { signal }),
    staleTime: 0,
  });
}

const CANCEL_ABSENCE = ['admin', 'absences', 'cancel'] as const;

/** Чи скасовуємо ми цю відсутність просто зараз: жива подія прибирає її зі списку ще до відповіді на сам запит. */
export function useIsCancellingAbsence(id: string | null): boolean {
  return useIsMutating({ mutationKey: CANCEL_ABSENCE, predicate: (mutation) => mutation.state.variables === id }) > 0;
}

export function useCancelAbsence() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: CANCEL_ABSENCE,
    mutationFn: (id: Uuid) => api.delete(`/admin/absences/${id}`),
    onSuccess: () => invalidateDaily(queryClient),
    onError: (error) => refreshOnConflict(queryClient, error),
  });
}

/**
 * Створені рішення — одразу в кеш дня: поки списки перечитуються, пара вже показує своє рішення, а не варіанти з кнопкою,
 * якою можна було б надіслати те саме вдруге.
 */
function rememberDecisions(queryClient: QueryClient, created: readonly ChangeDto[]): void {
  for (const change of created) {
    queryClient.setQueryData(changesQuery(change.date).queryKey, (list) => list && [...list.filter(({ id }) => id !== change.id), change]);
    if (change.absenceId === null) continue;
    queryClient.setQueryData(qk.admin.absences.affected(change.absenceId), (items: AffectedLesson[] | undefined) =>
      items?.map((item) =>
        item.lesson.id === change.originalLessonId
          ? { ...item, decision: { changeId: change.id, status: change.status, kind: change.kind } }
          : item,
      ),
    );
  }
}

export function useCreateChange() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateChangeRequest) => api.post<ChangeDto>('/admin/changes', body),
    onSuccess: (created) => {
      rememberDecisions(queryClient, [created]);
      invalidateDaily(queryClient);
    },
    onError: (error) => refreshOnConflict(queryClient, error),
  });
}

/** Кілька рішень однією транзакцією: будь-яка 400/409 — не створено нічого (`changes[i].поле`). */
export function useCreateChangesBatch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: BatchChangesRequest) => api.post<ChangeDto[]>('/admin/changes/batch', body),
    onSuccess: (created) => {
      rememberDecisions(queryClient, created);
      invalidateDaily(queryClient);
    },
    onError: (error) => refreshOnConflict(queryClient, error),
  });
}

/**
 * Змінити причину чи аудиторію рішення (PUT з `version`). Інший викладач чи дисципліна — лише через
 * скасування й нове рішення. На 409 `stale-data` (рішення вже змінив бот чи інший диспетчер) перечитуємо зміни.
 */
export function useUpdateChange() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: Uuid; body: UpdateChangeRequest }) => api.put<ChangeDto>(`/admin/changes/${id}`, body),
    onSuccess: () => invalidateDaily(queryClient),
    onError: (error) => refreshOnConflict(queryClient, error),
  });
}

/** Скасувати рішення (DELETE → CANCELLED): пара знову потребує рішення. */
export function useCancelChange() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: Uuid) => api.delete(`/admin/changes/${id}`),
    onSuccess: () => invalidateDaily(queryClient),
    onError: (error) => refreshOnConflict(queryClient, error),
  });
}

export function useResendConfirmation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: Uuid) => api.post<ChangeDto>(`/admin/changes/${id}/request-confirmation`),
    onSuccess: () => invalidateDaily(queryClient),
    onError: (error) => refreshOnConflict(queryClient, error),
  });
}

/** Підтвердити за викладача (диспетчер домовився телефоном). */
export function useConfirmChange() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: Uuid) => api.post<ChangeDto>(`/admin/changes/${id}/confirm`),
    onSuccess: () => invalidateDaily(queryClient),
    onError: (error) => refreshOnConflict(queryClient, error),
  });
}

interface OrderNotesInput {
  id: Uuid;
  notes: string[];
  version: number;
}

export function useUpdateOrderNotes() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: qk.admin.orders.notes,
    mutationFn: ({ id, notes, version }: OrderNotesInput) => api.put<OrderDto>(`/admin/orders/${id}/notes`, { notes, version }),
    onSuccess: (order) => {
      // лише поверх чернетки на екрані: нової копії після виходу зі сторінки не лишаємо
      queryClient.setQueryData(qk.admin.orders.draft(order.date), (shown: OrderDto | undefined) => shown && order);
      void queryClient.invalidateQueries({ queryKey: qk.admin.orders.all });
    },
    // чернетку змінили, опублікували чи прибрали: перечитуємо, щоб наступне збереження знало версію, а сторінка — документ
    onError: (error) => {
      refreshOnConflict(queryClient, error);
      if (isApiError(error) && (error.isNotFound || error.status === 422)) {
        void queryClient.invalidateQueries({ queryKey: qk.admin.orders.all });
      }
    },
  });
}

/** Чи зберігаються зараз примітки цього документа — навіть якщо редактор за цей час перемалювали. */
export function useSavingOrderNotes(id: Uuid): boolean {
  return (
    useIsMutating({ mutationKey: qk.admin.orders.notes, predicate: ({ state }) => (state.variables as OrderNotesInput | undefined)?.id === id }) > 0
  );
}

/**
 * `DELETE /admin/orders/{id}` для імпортованого паперового розпорядження з помилкою в номері чи даті:
 * його видаляють і імпортують знову. Розпорядження, яке опублікувала система, — 422, з доповненнями — 409.
 */
export function useDeleteImportedOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: Uuid) => api.delete(`/admin/orders/${id}`),
    onSuccess: () => invalidateDaily(queryClient),
    onError: (error) => refreshOnConflict(queryClient, error),
  });
}

/**
 * 409 публікації: після формування чернетки змінилися підтверджені зміни (core OrderPublication.STALE_DRAFT).
 * Публікується лише те, що бачив диспетчер. Окремого коду сервер для цього не має, тож упізнаємо за його реченням:
 * решта 409 (конфлікт у розкладі, документ уже змінили) мають свій текст, і його треба показати.
 */
export function isStaleDraft(error: unknown): boolean {
  return isApiError(error) && error.isConflict && (error.detail?.startsWith('Чернетка застаріла') ?? false);
}

const PUBLISH_ORDER = ['admin', 'orders', 'publish'] as const;

export function usePublishOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: PUBLISH_ORDER,
    mutationFn: (id: Uuid) => api.post<OrderDto>(`/admin/orders/${id}/publish`),
    onSuccess: (order, id) => {
      queryClient.setQueryData(qk.admin.orders.detail(order.id), order);
      // чернетки більше немає: поки нова їде, на її місці — опублікований документ, а не стара, яку ще можна правити
      queryClient.setQueryData(qk.admin.orders.draft(order.date), (shown: OrderDto | undefined) => shown && order);
      if (id !== order.id) queryClient.removeQueries({ queryKey: qk.admin.orders.detail(id) });
      invalidateDaily(queryClient);
    },
    // відмова — сервер уже бачить інше (409 — зміни, 422 — опубліковано, 404 — чернетку прибрано), а без відповіді він
    // міг і опублікувати: перечитуємо чернетку й зміни
    onError: () => invalidateDaily(queryClient),
  });
}

/** Чи це чернетка, яку щойно опублікували: саме розпорядження або його виправлення (воно виходить під id розпорядження). */
function isPublishedDraft(order: Partial<OrderDto> | undefined, published: OrderSummaryDto): boolean {
  if (order?.status !== 'DRAFT') return false;
  return order.id === published.id || (order.kind === 'CORRECTION' && order.parentId === published.id && Boolean(published.correctedAt));
}

/** Чернетку опублікував хтось інший: прибираємо її з екрана одразу, а не коли приїде свіжа. Незбережений текст живе окремо. */
function dropPublishedDraft(queryClient: QueryClient, published: OrderSummaryDto): void {
  // власну публікацію замінить відповідь на неї: до того вікно публікації ще відкрите над цією чернеткою
  if (queryClient.isMutating({ mutationKey: PUBLISH_ORDER }) > 0) return;
  for (const queryKey of [qk.admin.orders.draft(published.date), [...qk.admin.orders.all, 'detail']]) {
    for (const [key, order] of queryClient.getQueriesData<OrderDto>({ queryKey })) {
      if (isPublishedDraft(order, published)) void queryClient.resetQueries({ queryKey: key, exact: true });
    }
  }
}

/** Живі оновлення сторінок щоденної роботи: варіанти й чернетка залежать від кожної зміни. */
export function useDailyLiveSync(): void {
  const queryClient = useQueryClient();
  useServerEvent('change.updated', () => {
    void queryClient.invalidateQueries({ queryKey: ['admin', 'lesson-options'] });
    void queryClient.invalidateQueries({ queryKey: qk.admin.orders.all });
  });
  useServerEvent('order.published', (order) => dropPublishedDraft(queryClient, order));
  useServerEvent('absence.created', () => {
    void queryClient.invalidateQueries({ queryKey: ['admin', 'lesson-options'] });
  });
  useServerEvent('absence.updated', () => {
    void queryClient.invalidateQueries({ queryKey: ['admin', 'lesson-options'] });
  });
}

// ───────────────────────── Файли розпорядження ─────────────────────────

export const DOCUMENT_LABEL: Record<DocumentFormat, string> = { docx: 'DOCX', pdf: 'PDF', png: 'PNG' };

/** Імʼя файлу для збереження: «Розпорядження №36 від 09.11.2026.pdf». */
export function orderFileName(order: Pick<OrderDto, 'number' | 'date' | 'kind'>, format: DocumentFormat): string {
  const [year, month, day] = order.date.split('-');
  const kind = order.kind === 'AMENDMENT' ? 'Доповнення' : 'Розпорядження';
  return `${kind} №${order.number ?? 'без номера'} від ${day}.${month}.${year}.${format}`;
}

/** Файл готується після публікації кілька секунд: скільки ще чекати перед кожною наступною спробою. */
const FILE_RETRY_MS = [1_000, 2_000, 3_000];

/** Документ, чий файл беремо; `revision` — версія, яку видно на сторінці (в архіві її не знаємо). */
type OrderFileSource = Pick<OrderDto, 'id'> & Partial<Pick<OrderDto, 'revision'>>;

/**
 * Файл саме тієї версії розпорядження, яку видно на сторінці: старішу (до виправлення) сервер не віддає, а відповідає
 * 404, поки нова не готова. Тож 404 тут — «ще готується»: чекаємо кілька секунд і лише тоді кажемо про це.
 */
export async function fetchOrderFile(order: OrderFileSource, format: DocumentFormat): Promise<Blob> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await api.blob(`/documents/orders/${order.id}.${format}`, { revision: order.revision }, { timeoutMs: 60_000 });
    } catch (error) {
      if (!isApiError(error) || !error.isNotFound) throw error;
      const pause = FILE_RETRY_MS[attempt];
      if (pause === undefined) throw new Error('Файл ще готується. Спробуйте за хвилину.', { cause: error });
      await new Promise((resolve) => setTimeout(resolve, pause));
    }
  }
}

/** Завантажує файл опублікованого розпорядження (браузер зберігає його під зрозумілою назвою). */
export async function downloadOrderFile(
  order: OrderFileSource & Pick<OrderDto, 'number' | 'date' | 'kind'>,
  format: DocumentFormat,
): Promise<void> {
  saveBlob(await fetchOrderFile(order, format), orderFileName(order, format));
}

/** Чи вміє браузер класти зображення в буфер обміну. */
export function canCopyImages(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.clipboard?.write === 'function' && typeof ClipboardItem !== 'undefined';
}

/**
 * PNG розпорядження в буфер обміну (для Instagram і чатів). Обіцянка передається в ClipboardItem одразу,
 * щоб Safari не вважав запис поза жестом користувача. Не дав файла сервер — кажемо його словами; не дозволив
 * браузер — своїми: його власна помилка англійською і людині нічого не пояснює.
 */
export async function copyOrderPng(order: OrderFileSource): Promise<void> {
  if (!canCopyImages()) throw new Error('Цей браузер не вміє копіювати зображення. Завантажте PNG і вставте файл.');
  const png = fetchOrderFile(order, 'png').then((blob) => (blob.type === 'image/png' ? blob : new Blob([blob], { type: 'image/png' })));
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
  } catch {
    await png;
    throw new Error('Браузер не дозволив записати зображення в буфер обміну. Завантажте PNG і вставте файл.');
  }
}
