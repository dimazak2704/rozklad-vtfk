/**
 * Область «Базовий розклад» (CONTRACTS §2 Timetable): версії, заняття шаблону, конфлікти, метрики,
 * порівняння версій і публікація. Хуки TanStack Query; ключі — лише `qk.admin.timetable`.
 */
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api } from './client';
import { isApiError } from './errors';
import { usePublicGroups, usePublicRooms, usePublicTeachers } from './public';
import { qk } from './queryKeys';
import type {
  Conflict,
  ConflictKind,
  CreateVersionRequest,
  DisciplineDto,
  MetricsDto,
  MoveLessonRequest,
  Page,
  PublicGroupDto,
  PublicRoomDto,
  PublicTeacherDto,
  PublishVersionResponse,
  TemplateLessonDto,
  TemplateLessonRequest,
  TimetableVersionDto,
  Uuid,
  VersionDiffDto,
} from './types';

// ───────────────────────── Типи області (доповнюють types.ts) ─────────────────────────

/** Мʼякі види конфліктів (CHANGELOG-CONTRACTS, Foundation: `Conflict.kind`). */
export type SoftConflictKind = 'WINDOW' | 'BROKEN_DAY' | 'DAY_OVERLOAD' | 'DISCIPLINE_REPEAT' | 'UNWANTED';
export type TimetableConflictKind = ConflictKind | SoftConflictKind;

/** Конфлікт розкладу з повним переліком видів (жорсткі з CONTRACTS + мʼякі). */
export interface TimetableConflict extends Omit<Conflict, 'kind'> {
  kind: TimetableConflictKind;
}

/** GET …/versions/{id}/conflicts з мʼякими видами. */
export interface TimetableConflictsDto {
  hard: TimetableConflict[];
  soft: TimetableConflict[];
}

/**
 * Відповідь на POST/PUT заняття і на move (у т.ч. `?dryRun=true`): заняття (для dryRun — яким воно стало б)
 * і конфлікти зачепленого слота. Для move контракт каже лише «200 або 409 conflicts». @inferred
 */
export interface LessonMutationResult {
  lesson: TemplateLessonDto;
  conflicts: TimetableConflict[];
}

/** Результат перевірки переміщення: `ok` — можна (можливо, з мʼякими попередженнями), `blocked` — 409. */
export type MovePreview =
  | { status: 'ok'; conflicts: TimetableConflict[] }
  | { status: 'blocked'; conflicts: TimetableConflict[]; message: string };

/** Що змінюється при переміщенні; `room` — лише для миттєвого показу в кеші до відповіді сервера. */
export interface MoveLessonVariables {
  lessonId: Uuid;
  target: MoveLessonRequest;
  room?: TemplateLessonDto['room'];
}

/** Довідники для редактора: групи (курс, відділення, зміна), викладачі, аудиторії, дисципліни. */
export interface PlanningCatalog {
  groups: PublicGroupDto[];
  teachers: PublicTeacherDto[];
  rooms: PublicRoomDto[];
  disciplines: DisciplineDto[];
}

// ───────────────────────── Шляхи ─────────────────────────

const versionsPath = '/admin/timetable/versions';
const versionPath = (versionId: Uuid) => `${versionsPath}/${encodeURIComponent(versionId)}`;
const lessonPath = (versionId: Uuid, lessonId: Uuid) => `${versionPath(versionId)}/lessons/${encodeURIComponent(lessonId)}`;

// ───────────────────────── Довідники ─────────────────────────

const CATALOG_STALE_MS = 10 * 60_000;
/** Найбільша сторінка, яку приймає сервер (PageQuery.MAX_SIZE): увесь каталог коледжу — один запит. */
const DISCIPLINE_PAGE_SIZE = 200;

/**
 * Усі дисципліни каталогу: список сторінковий, тож після першої сторінки (вона каже `total`) решту
 * читаємо паралельно, а не по черзі.
 */
export async function fetchAllDisciplines(signal?: AbortSignal): Promise<DisciplineDto[]> {
  const page = (number: number) =>
    api.get<Page<DisciplineDto>>('/admin/disciplines', { page: number, size: DISCIPLINE_PAGE_SIZE, sort: 'shortName,asc' }, { signal });
  const first = await page(0);
  if (first.items.length === 0 || first.items.length >= first.total) return first.items;
  const pages = Math.ceil(first.total / DISCIPLINE_PAGE_SIZE);
  const rest = await Promise.all(Array.from({ length: pages - 1 }, (_, index) => page(index + 1)));
  return [first, ...rest].flatMap((chunk) => chunk.items);
}

export function usePlanningCatalog() {
  const groups = usePublicGroups();
  const teachers = usePublicTeachers();
  const rooms = usePublicRooms();
  const disciplines = useQuery({
    queryKey: qk.admin.catalog.list('disciplines', { all: true }),
    queryFn: ({ signal }) => fetchAllDisciplines(signal),
    staleTime: CATALOG_STALE_MS,
  });
  const queries = [groups, teachers, rooms, disciplines];
  const data: PlanningCatalog | undefined =
    groups.data && teachers.data && rooms.data && disciplines.data
      ? { groups: groups.data, teachers: teachers.data, rooms: rooms.data, disciplines: disciplines.data }
      : undefined;
  return {
    data,
    isPending: queries.some((query) => query.isPending),
    /** `paused` — чогось із довідників ще немає, і запит чекає мережі (`waitsForNetwork`). */
    fetchStatus: queries.some((query) => query.isPending && query.fetchStatus === 'paused') ? 'paused' : 'idle',
    error: queries.find((query) => query.error)?.error ?? null,
    refetch: () => {
      for (const query of queries) if (query.error) void query.refetch();
    },
  };
}

// ───────────────────────── Запити ─────────────────────────

/** Версії розкладу семестру: редактор, генерація й «Вивести з розкладу» навантаження ділять один кеш. */
export function useTimetableVersions(semesterId: Uuid | null | undefined) {
  const id = semesterId ?? undefined;
  return useQuery({
    queryKey: qk.admin.timetable.versions(id),
    queryFn: ({ signal }) => api.get<TimetableVersionDto[]>(versionsPath, { semesterId: id }, { signal }),
    enabled: Boolean(semesterId),
  });
}

export function useVersionLessons(versionId: Uuid | undefined) {
  return useQuery({
    queryKey: qk.admin.timetable.lessons(versionId ?? '', {}),
    queryFn: ({ signal }) => api.get<TemplateLessonDto[]>(`${versionPath(versionId ?? '')}/lessons`, undefined, { signal }),
    enabled: Boolean(versionId),
  });
}

export function useVersionConflicts(versionId: Uuid | undefined) {
  return useQuery({
    queryKey: qk.admin.timetable.conflicts(versionId ?? ''),
    queryFn: ({ signal }) => api.get<TimetableConflictsDto>(`${versionPath(versionId ?? '')}/conflicts`, undefined, { signal }),
    enabled: Boolean(versionId),
  });
}

/**
 * Метрики версії зі списку версій у кеші: сервер рахує їх тим самим аналізом, що й `/metrics`.
 * Редактор відкривається одразу після списку, тож окремий запит (ще один повний аналіз версії на
 * сервері поряд із конфліктами) не потрібен, поки список свіжий.
 */
export function metricsFromVersionList(
  queryClient: QueryClient,
  versionId: Uuid | undefined,
): { data: MetricsDto; updatedAt: number } | undefined {
  if (!versionId) return undefined;
  for (const query of queryClient.getQueryCache().findAll({ queryKey: [...qk.admin.timetable.all, 'versions'] })) {
    const metrics = (query.state.data as TimetableVersionDto[] | undefined)?.find((v) => v.id === versionId)?.metrics;
    if (metrics) return { data: metrics, updatedAt: query.state.dataUpdatedAt };
  }
  return undefined;
}

export function useVersionMetrics(versionId: Uuid | undefined) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: qk.admin.timetable.metrics(versionId ?? ''),
    queryFn: ({ signal }) => api.get<MetricsDto>(`${versionPath(versionId ?? '')}/metrics`, undefined, { signal }),
    enabled: Boolean(versionId),
    initialData: () => metricsFromVersionList(queryClient, versionId)?.data,
    initialDataUpdatedAt: () => metricsFromVersionList(queryClient, versionId)?.updatedAt,
  });
}

/** Різниця `base → target`: що додано, прибрано й переміщено в `target` відносно `base`. */
export function useVersionDiff(baseId: Uuid | undefined, targetId: Uuid | undefined) {
  return useQuery({
    queryKey: qk.admin.timetable.diff(baseId ?? '', targetId ?? ''),
    queryFn: ({ signal }) =>
      api.get<VersionDiffDto>(`${versionPath(baseId ?? '')}/diff/${encodeURIComponent(targetId ?? '')}`, undefined, { signal }),
    enabled: Boolean(baseId && targetId && baseId !== targetId),
  });
}

// ───────────────────────── Інвалідація ─────────────────────────

/**
 * Після правки заняття застаріли конфлікти, метрики, лічильники версій і порівняння.
 * Самі заняття вже оновлені в кеші відповіддю сервера — їх (≈1000 рядків) не перечитуємо;
 * виняток — 409/404 (`refreshIfOutdated`), коли кеш занять уже не збігається із сервером.
 */
export function invalidateVersionDerived(queryClient: QueryClient, versionId: Uuid): Promise<void> {
  return queryClient.invalidateQueries({
    queryKey: qk.admin.timetable.all,
    predicate: (query) => {
      const [, , kind, id] = query.queryKey;
      if (kind === 'lessons') return false;
      if (kind === 'conflicts' || kind === 'metrics') return id === versionId;
      return true;
    },
  });
}

function patchLessons(
  queryClient: QueryClient,
  versionId: Uuid,
  recipe: (lessons: TemplateLessonDto[]) => TemplateLessonDto[],
): TemplateLessonDto[] | undefined {
  const key = qk.admin.timetable.lessons(versionId, {});
  const previous = queryClient.getQueryData<TemplateLessonDto[]>(key);
  if (previous) queryClient.setQueryData<TemplateLessonDto[]>(key, recipe(previous));
  return previous;
}

function restoreLessons(queryClient: QueryClient, versionId: Uuid, previous: TemplateLessonDto[] | undefined): void {
  if (previous) queryClient.setQueryData(qk.admin.timetable.lessons(versionId, {}), previous);
}

/**
 * Пару вже змінив чи видалив хтось інший (409 `stale-data`, 404): наш кеш застарів. Без перечитування
 * кожна наступна дія з цією парою знову йшла б зі старою версією й отримувала 409.
 */
export function isLessonOutdated(error: unknown): boolean {
  return isApiError(error) && (error.isStaleData || error.isNotFound);
}

/** Після 409/404 перечитуємо заняття версії: наступна дія піде з версією, яку дав сервер. */
function refreshIfOutdated(queryClient: QueryClient, versionId: Uuid, error: unknown): void {
  if (isLessonOutdated(error)) void queryClient.invalidateQueries({ queryKey: qk.admin.timetable.lessons(versionId, {}) });
}

/** Заняття потоку переміщуються разом (одна пара для кількох груп): у кеші рухаємо всіх учасників. */
export function applyMoveToLessons(lessons: readonly TemplateLessonDto[], variables: MoveLessonVariables): TemplateLessonDto[] {
  const moved = lessons.find((lesson) => lesson.id === variables.lessonId);
  if (!moved) return [...lessons];
  const streamId = moved.streamId ?? null;
  return lessons.map((lesson) => {
    const isTarget = lesson.id === moved.id || (streamId !== null && lesson.streamId === streamId);
    if (!isTarget) return lesson;
    return {
      ...lesson,
      weekday: variables.target.weekday,
      pair: variables.target.pair,
      parity: variables.target.parity,
      ...(variables.target.roomId !== undefined && variables.room !== undefined ? { room: variables.room } : {}),
    };
  });
}

// ───────────────────────── Мутації занять ─────────────────────────

/**
 * Версія уроку для правки: та, що прийшла з тілом (бачив диспетчер), або з кешу — для повторів і
 * скасувань з історії, де збережена версія вже не поточна.
 */
function withVersion<T extends { version?: number }>(
  queryClient: QueryClient,
  versionId: Uuid,
  lessonId: Uuid,
  body: T,
): T {
  if (body.version !== undefined) return body;
  const cached = queryClient
    .getQueryData<TemplateLessonDto[]>(qk.admin.timetable.lessons(versionId, {}))
    ?.find((lesson) => lesson.id === lessonId)?.version;
  return cached === undefined ? body : { ...body, version: cached };
}

export function useMoveLesson(versionId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ lessonId, target }: MoveLessonVariables) =>
      api.post<LessonMutationResult>(`${lessonPath(versionId, lessonId)}/move`, withVersion(queryClient, versionId, lessonId, target)),
    onMutate: async (variables) => {
      await queryClient.cancelQueries({ queryKey: qk.admin.timetable.lessons(versionId, {}) });
      return { previous: patchLessons(queryClient, versionId, (lessons) => applyMoveToLessons(lessons, variables)) };
    },
    onError: (error, _variables, context) => {
      restoreLessons(queryClient, versionId, context?.previous);
      refreshIfOutdated(queryClient, versionId, error);
    },
    onSuccess: (result) => {
      if (result.lesson.streamId) {
        // інші учасники потоку теж переїхали — беремо їх із сервера
        void queryClient.invalidateQueries({ queryKey: qk.admin.timetable.lessons(versionId, {}) });
      } else {
        patchLessons(queryClient, versionId, (lessons) => lessons.map((l) => (l.id === result.lesson.id ? result.lesson : l)));
      }
    },
    onSettled: () => invalidateVersionDerived(queryClient, versionId),
  });
}

/**
 * Перевірка переміщення без збереження (`?dryRun=true`) для підсвітки цілей перетягування.
 * 409 — це відповідь «не можна», а не збій: повертаємо конфлікти. Інші помилки кидаємо далі.
 */
export async function previewMove(
  versionId: Uuid,
  lessonId: Uuid,
  target: MoveLessonRequest,
  signal?: AbortSignal,
): Promise<MovePreview> {
  try {
    const result = await api.post<LessonMutationResult | undefined>(`${lessonPath(versionId, lessonId)}/move`, target, {
      query: { dryRun: true },
      signal,
    });
    return { status: 'ok', conflicts: result?.conflicts ?? [] };
  } catch (error) {
    if (isApiError(error) && error.isConflict) {
      return { status: 'blocked', conflicts: error.conflicts, message: error.message };
    }
    throw error;
  }
}

export function useCreateLesson(versionId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: TemplateLessonRequest) => api.post<LessonMutationResult>(`${versionPath(versionId)}/lessons`, body),
    onSuccess: (result) => {
      patchLessons(queryClient, versionId, (lessons) => [...lessons, result.lesson]);
    },
    onSettled: () => invalidateVersionDerived(queryClient, versionId),
  });
}

export function useUpdateLesson(versionId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ lessonId, body }: { lessonId: Uuid; body: TemplateLessonRequest }) =>
      api.put<LessonMutationResult>(lessonPath(versionId, lessonId), withVersion(queryClient, versionId, lessonId, body)),
    onSuccess: (result) => {
      patchLessons(queryClient, versionId, (lessons) => lessons.map((l) => (l.id === result.lesson.id ? result.lesson : l)));
    },
    onError: (error) => refreshIfOutdated(queryClient, versionId, error),
    onSettled: () => invalidateVersionDerived(queryClient, versionId),
  });
}

export function useDeleteLesson(versionId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (lessonId: Uuid) => api.delete(lessonPath(versionId, lessonId)),
    onMutate: async (lessonId) => {
      await queryClient.cancelQueries({ queryKey: qk.admin.timetable.lessons(versionId, {}) });
      return { previous: patchLessons(queryClient, versionId, (lessons) => lessons.filter((l) => l.id !== lessonId)) };
    },
    onError: (error, _lessonId, context) => {
      restoreLessons(queryClient, versionId, context?.previous);
      refreshIfOutdated(queryClient, versionId, error);
    },
    onSettled: () => invalidateVersionDerived(queryClient, versionId),
  });
}

// ───────────────────────── Версії ─────────────────────────

export function useCreateVersion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateVersionRequest) => api.post<TimetableVersionDto>(versionsPath, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.admin.timetable.versions() }),
  });
}

/** Видалити чернетку. Опубліковану й архівну сервер не видаляє (409): вони — історія розкладу. */
export function useDeleteVersion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (versionId: Uuid) => api.delete(versionPath(versionId)),
    onSuccess: (_result, versionId) => {
      // зі списку — одразу: сторінка не повертається до видаленої версії, поки їде свіжий список
      queryClient.setQueriesData<TimetableVersionDto[]>({ queryKey: qk.admin.timetable.versions() }, (list) =>
        list?.filter((version) => version.id !== versionId),
      );
      // задача генератора посилалась на цю чернетку
      void queryClient.invalidateQueries({ queryKey: qk.admin.generation.all });
    },
    // і після відмови: чернетку могли вже опублікувати чи видалити з іншого вікна
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: qk.admin.timetable.versions() });
    },
  });
}

export function usePublishVersion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ versionId, effectiveFrom }: { versionId: Uuid; effectiveFrom: string }) =>
      api.post<PublishVersionResponse>(`${versionPath(versionId)}/publish`, { effectiveFrom }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.admin.timetable.all });
      // опублікований шаблон матеріалізовано в заняття на дати — публічний розклад теж змінився
      void queryClient.invalidateQueries({ queryKey: qk.public.scheduleAll });
      // план годин рахується за парами опублікованого розкладу в дні теорії групи
      void queryClient.invalidateQueries({ queryKey: qk.admin.load() });
      void queryClient.invalidateQueries({ queryKey: qk.admin.accounting.all });
    },
  });
}
