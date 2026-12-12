/**
 * Журнал оцінок викладача (диплом, docs/diploma/PHASE-1-JOURNAL.md §5, §7, §11): список журналів, журнал
 * цілком, пакетний запис клітинок з результатом кожної дії, власні стовпці, аудит, поділ на підгрупи.
 *
 * Ендпоінти — `/api/me/journal/**` (так їх називає бекенд), але в коді вебу це «gradebook» (§11.12).
 * Типи — блок «Диплом» у types.ts, як у core (docs/modules/journal.md). Запис від ADMIN (`writeNeedsReason`) скрізь
 * потребує `reason` — у тілі чи в `?reason` для DELETE, інакше 400 на `reason`.
 */
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './client';
import { invalidateFinals } from './finals';
import { gradebookQuery, prefetchGradebook } from './gradebook-query';
import { useServerEvent } from './live';
import { qk } from './queryKeys';
import { saveBlob } from '@/lib/download';
import { downloadFile, type SaveOutcome } from '@/lib/files';
import type {
  ControlPeriodComputationDto,
  ControlPeriodComputationRequest,
  GradebookAuditDto,
  GradebookColumnColourRequest,
  GradebookColumnDto,
  GradebookColumnRequest,
  GradebookDto,
  GradebookEntryBatchRequest,
  GradebookEntryBatchResponse,
  GradebookEntryDto,
  GradebookEntryOpResult,
  GradebookEntrySnapshot,
  GradebookLabelDto,
  GradebookLabelRequest,
  GradebookLessonLogDto,
  GradebookLessonLogRequest,
  GradebookMarkDto,
  GradebookMarkRequest,
  GradebookRestoreRequest,
  GradebookScaleDto,
  GradebookScaleRequest,
  GradebookStudentLabelDto,
  GradebookStudentLabelRequest,
  GradebookSubgroupsRequest,
  GradebookSummaryDto,
  Page,
  SubgroupAssignmentDto,
  Uuid,
} from './types';

/** Межа пакета на сервері (§5). Більший пакет клієнт ділить сам. */
export const GRADEBOOK_BATCH_MAX_OPS = 500;

const base = (id: Uuid) => `/me/journal/gradebooks/${id}`;

/** Мої журнали в семестрі: власні, де я заміна, і групи, де я куратор. */
export function useGradebooks(semesterId: Uuid | null | undefined) {
  return useQuery({
    queryKey: qk.gradebook.list(semesterId ?? undefined),
    queryFn: ({ signal }) =>
      api.get<GradebookSummaryDto[]>('/me/journal/gradebooks', { semesterId: semesterId ?? undefined }, { signal }),
    enabled: Boolean(semesterId),
  });
}

/** Усі журнали семестру (ADMIN); `groupId` звужує до групи. */
export function useAdminGradebooks(semesterId: Uuid | null | undefined, groupId?: Uuid | null) {
  const params = { semesterId: semesterId ?? undefined, groupId: groupId ?? undefined };
  return useQuery({
    queryKey: qk.gradebook.adminList(params),
    queryFn: ({ signal }) => api.get<GradebookSummaryDto[]>('/admin/journal/gradebooks', params, { signal }),
    enabled: Boolean(semesterId),
  });
}

/**
 * Журнали групи, які я можу переглянути (OWNER-FEEDBACK D-F2): усі дисципліни групи, де я викладаю цього семестру.
 * Писати можна лише у свої (роль у рядку); решта відкривається лише для читання.
 */
export function useGroupGradebooks(groupId: Uuid | null | undefined, semesterId?: Uuid | null, enabled = true) {
  return useQuery({
    queryKey: qk.gradebook.groupList(groupId ?? '', semesterId ?? undefined),
    queryFn: ({ signal }) =>
      api.get<GradebookSummaryDto[]>(`/me/journal/groups/${groupId as Uuid}/gradebooks`, { semesterId: semesterId ?? undefined }, { signal }),
    enabled: Boolean(groupId) && enabled,
  });
}

export { GRADEBOOK_PREFETCH_STALE_MS, gradebookIdFromPath, gradebookQuery, keepNewerGradebook } from './gradebook-query';

/** Журнал цілком: студенти, стовпці, розріджені клітинки, довідники, ревізія. */
export function useGradebook(id: Uuid | null | undefined) {
  return useQuery({ ...gradebookQuery(id ?? ''), enabled: Boolean(id) });
}

/**
 * Читання журналу наперед — разом із кодом сторінки (його вантажить `installRoutePrefetch` на ті самі події):
 * наведення, фокус чи дотик до посилання на журнал. Повторні виклики не дублюють запит (TanStack Query
 * обʼєднує їх, а свіжий кеш не перечитується). Помилку покаже сама сторінка.
 */
export function usePrefetchGradebook(): (id: Uuid) => void {
  const queryClient = useQueryClient();
  return useCallback((id: Uuid) => void prefetchGradebook(queryClient, id), [queryClient]);
}

/** Обробники посилання на журнал, що читають його наперед (наведення, фокус, дотик). */
export function useGradebookLinkPrefetch(): (id: Uuid) => { onPointerEnter: () => void; onFocus: () => void; onTouchStart: () => void } {
  const prefetch = usePrefetchGradebook();
  return useCallback(
    (id: Uuid) => {
      const run = () => prefetch(id);
      return { onPointerEnter: run, onFocus: run, onTouchStart: run };
    },
    [prefetch],
  );
}

/** Зміна журналу, яку зробив хтось інший (подія `journal.changed`): які клітинки змінились і коли. */
export interface RemoteGradebookChange {
  /** Ключі клітинок (`columnId:studentId`), зокрема значення КП, що змінилися. */
  keys: ReadonlySet<string>;
  /** Мітка часу: нова зміна з тими самими ключами знову блимає. */
  at: number;
}

/** Ознаки клітинки, зміну яких видно в сітці (версія — ні: її бачить лише запис). */
const cellFace = (entry: GradebookEntryDto | undefined): string =>
  entry ? `${entry.grade ?? ''}|${entry.markId ?? ''}|${entry.comment ?? ''}|${entry.labelId ?? ''}|${entry.overrideReason ?? ''}` : '';

/** Які клітинки змінились між двома знімками журналу (значення, позначка, коментар, мітка, значення КП). */
export function changedCells(before: Pick<GradebookDto, 'entries' | 'derived'>, after: Pick<GradebookDto, 'entries' | 'derived'>): Set<string> {
  const changed = new Set<string>();
  const was = entriesByKey(before.entries);
  const now = entriesByKey(after.entries);
  for (const key of new Set([...was.keys(), ...now.keys()])) {
    if (cellFace(was.get(key)) !== cellFace(now.get(key))) changed.add(key);
  }
  const derivedFace = (items: GradebookDto['derived']) =>
    new Map((items ?? []).map((item) => [entryKey(item.columnId, item.studentId), `${item.value ?? ''}|${item.status}|${item.reason ?? ''}`]));
  const wasDerived = derivedFace(before.derived);
  const nowDerived = derivedFace(after.derived);
  for (const key of new Set([...wasDerived.keys(), ...nowDerived.keys()])) {
    if (wasDerived.get(key) !== nowDerived.get(key)) changed.add(key);
  }
  return changed;
}

/** Скільки клітинка лишається позначеною після чужої зміни (підсвітка сходить за 1,6 с; без руху — рамка). */
export const REMOTE_FLASH_MS = 4000;

/** Що повертає живе оновлення: `flash` — щойно змінені клітинки (зникає за REMOTE_FLASH_MS), `last` — остання зміна. */
export interface GradebookLive {
  flash: RemoteGradebookChange | null;
  last: RemoteGradebookChange | null;
}

/**
 * Живе оновлення журналу (ROADMAP §5.9, J-06): подія `journal.changed` з новішою ревізією, ніж у кеші, перечитує
 * журнал і каже, які клітинки змінились (сітка їх підсвічує, а відкритий редактор попереджає про чужу зміну).
 * Власні записи вже підняли ревізію в кеші, тож їхня подія нічого не робить; сервер автору її й не шле.
 */
export function useGradebookLive(gradebookId: Uuid | null | undefined): GradebookLive {
  const queryClient = useQueryClient();
  const [live, setLive] = useState<GradebookLive>({ flash: null, last: null });
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useServerEvent('journal.changed', (event) => {
    if (!gradebookId || event.gradebookId !== gradebookId) return;
    const key = qk.gradebook.detail(gradebookId);
    const before = queryClient.getQueryData<GradebookDto>(key);
    if (before && event.revision <= before.revision) return;
    // підсумкові рахуються з КП, а закриття відомості з іншої вкладки змінює, чи можна писати (3-1b)
    invalidateFinals(queryClient, gradebookId);
    void queryClient.invalidateQueries({ queryKey: ['gradebook', 'computation'] });
    void queryClient.invalidateQueries({ queryKey: ['gradebook', 'history', gradebookId] });
    void queryClient.refetchQueries({ queryKey: key, exact: true }).then(() => {
      const after = queryClient.getQueryData<GradebookDto>(key);
      if (!before || !after || after === before) return;
      const keys = changedCells(before, after);
      if (keys.size === 0) return;
      const change = { keys, at: Date.now() };
      setLive({ flash: change, last: change });
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setLive((current) => (current.flash === change ? { ...current, flash: null } : current)), REMOTE_FLASH_MS);
    });
  });
  return live;
}

export interface GradebookHistoryQuery {
  columnId?: Uuid;
  studentId?: Uuid;
  page?: number;
  size?: number;
}

/** Аудит журналу (нові спершу); фільтр — стовпець і/або студент. */
export function useGradebookHistory(id: Uuid | null | undefined, query: GradebookHistoryQuery = {}) {
  return useQuery({
    queryKey: qk.gradebook.history(id ?? '', { ...query }),
    queryFn: ({ signal }) => api.get<Page<GradebookAuditDto>>(`${base(id as Uuid)}/history`, { ...query }, { signal }),
    enabled: Boolean(id),
  });
}

/** Значення клітинки «до» і «після» в аудиті (CREATE, UPDATE, DELETE); для інших дій — null (інша форма). */
export function cellAuditValues(row: GradebookAuditDto): { before: GradebookEntrySnapshot | null; after: GradebookEntrySnapshot | null } | null {
  if (row.op !== 'CREATE' && row.op !== 'UPDATE' && row.op !== 'DELETE') return null;
  return { before: (row.before as GradebookEntrySnapshot | null) ?? null, after: (row.after as GradebookEntrySnapshot | null) ?? null };
}

/** Ключ клітинки в мапі: стовпець + студент. */
export const entryKey = (columnId: Uuid, studentId: Uuid): string => `${columnId}:${studentId}`;

/**
 * Застосовує результати пакета до журналу в кеші: APPLIED і DUPLICATE ставлять `entry` (null — клітинку
 * видалено), CONFLICT і REJECTED нічого не міняють. Ревізію бере з відповіді. Повертає новий обʼєкт.
 */
export function applyBatchResults(gradebook: GradebookDto, response: GradebookEntryBatchResponse, ops: GradebookEntryBatchRequest['ops']): GradebookDto {
  const opsById = new Map(ops.map((op) => [op.opId, op]));
  const entries = new Map(gradebook.entries.map((entry) => [entryKey(entry.columnId, entry.studentId), entry]));
  for (const result of response.results) {
    if (result.status !== 'APPLIED' && result.status !== 'DUPLICATE') continue;
    const op = opsById.get(result.opId);
    const entry = result.entry ?? null;
    const key = entry ? entryKey(entry.columnId, entry.studentId) : op ? entryKey(op.columnId, op.studentId) : null;
    if (key === null) continue;
    if (entry) entries.set(key, entry);
    else entries.delete(key);
  }
  return { ...gradebook, entries: [...entries.values()], revision: Math.max(gradebook.revision, response.revision) };
}

/** Результати, які треба показати людині: конфлікти (обидва значення) і відмови з причиною. */
export function unresolvedResults(results: readonly GradebookEntryOpResult[]): GradebookEntryOpResult[] {
  return results.filter((result) => result.status === 'CONFLICT' || result.status === 'REJECTED');
}

function invalidateGradebook(queryClient: QueryClient, id: Uuid): void {
  void queryClient.invalidateQueries({ queryKey: qk.gradebook.detail(id) });
  void queryClient.invalidateQueries({ queryKey: ['gradebook', 'history', id] });
  void queryClient.invalidateQueries({ queryKey: ['gradebook', 'list'] });
}

/**
 * Пакетний запис клітинок. Відповідь несе результат кожної дії: застосовані кладуться в кеш одразу,
 * конфлікти й відмови сторінка показує з `unresolvedResults`. Атомарний пакет з відмовою — ApiError 422
 * `GRADEBOOK_BATCH_REJECTED`, результати — у `error.batchResults`, кеш не змінюється.
 */
export function useGradebookBatch(gradebookId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: GradebookEntryBatchRequest) =>
      api.post<GradebookEntryBatchResponse>(`${base(gradebookId)}/entries/batch`, body),
    onSuccess: (response, body) => {
      queryClient.setQueryData<GradebookDto>(qk.gradebook.detail(gradebookId), (current) =>
        current ? applyBatchResults(current, response, body.ops) : current,
      );
      void queryClient.invalidateQueries({ queryKey: ['gradebook', 'history', gradebookId] });
      void queryClient.invalidateQueries({ queryKey: ['gradebook', 'list'] });
    },
  });
}

/** Власний стовпець: створити (без `columnId`) чи змінити (з `columnId` і `version`). */
export function useSaveGradebookColumn(gradebookId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ columnId, body }: { columnId?: Uuid | null; body: GradebookColumnRequest }) =>
      columnId
        ? api.put<GradebookColumnDto>(`${base(gradebookId)}/columns/${columnId}`, body)
        : api.post<GradebookColumnDto>(`${base(gradebookId)}/columns`, body),
    onSuccess: () => invalidateGradebook(queryClient, gradebookId),
  });
}

/**
 * Колір стовпця й що він означає (OWNER-FEEDBACK §3, lane 1f-1): той самий PUT стовпця, лише з кольором,
 * для будь-якого виду стовпця. Застаріла `version` → 409 (хтось змінив стовпець раніше).
 */
export function useSetColumnColour(gradebookId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ columnId, body }: { columnId: Uuid; body: GradebookColumnColourRequest }) =>
      api.put<GradebookColumnDto>(`${base(gradebookId)}/columns/${columnId}`, body),
    onSuccess: (column) => {
      // колір видно одразу; повне перечитування журналу підтягне ревізію й аудит
      queryClient.setQueryData<GradebookDto>(qk.gradebook.detail(gradebookId), (current) =>
        current ? { ...current, columns: current.columns.map((c) => (c.id === column.id ? { ...c, ...column } : c)) } : current,
      );
      invalidateGradebook(queryClient, gradebookId);
    },
    // 409: стовпець змінив хтось інший — перечитати, щоб наступна спроба мала свіжу версію
    onError: () => invalidateGradebook(queryClient, gradebookId),
  });
}

/**
 * Тема пари (D-F3): PUT /api/me/journal/columns/{columnId}/log з версією запису (null — запису ще не було).
 * Застаріла версія → 409; тоді журнал перечитується, щоб людина побачила чужу тему.
 */
export function useSaveLessonTopic(gradebookId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ columnId, body }: { columnId: Uuid; body: GradebookLessonLogRequest }) =>
      api.put<GradebookLessonLogDto>(`/me/journal/columns/${columnId}/log`, body),
    onSuccess: (log) => {
      queryClient.setQueryData<GradebookDto>(qk.gradebook.detail(gradebookId), (current) => (current ? withLessonLog(current, log) : current));
      invalidateGradebook(queryClient, gradebookId);
    },
    onError: () => invalidateGradebook(queryClient, gradebookId),
  });
}

// ───────────────────────── Шкала оцінок (D-F1) ─────────────────────────

/**
 * Шкала журналу: PUT …/grade-scale з версією журналу. Відповідь (шкала з межами) стає в кеш одразу; журнал і
 * список перечитуються (ревізія й підказки редактора). 409 — журнал змінився: перечитати перед новою спробою.
 */
export function useSetGradeScale(gradebookId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: GradebookScaleRequest) => api.put<GradebookScaleDto>(`${base(gradebookId)}/grade-scale`, body),
    onSuccess: (scale) => {
      queryClient.setQueryData<GradebookDto>(qk.gradebook.detail(gradebookId), (current) =>
        current ? { ...current, scale, gradebook: { ...current.gradebook, gradeScale: scale.scale } } : current,
      );
      invalidateGradebook(queryClient, gradebookId);
    },
    onError: () => invalidateGradebook(queryClient, gradebookId),
  });
}

// ───────────────────────── Контрольні періоди (КП) ─────────────────────────

const computationPath = (columnId: Uuid) => `/me/journal/columns/${columnId}/computation`;

/** Розрахунок стовпця КП: період, налаштування, джерела й КП кожного студента з розкладом («з чого вийшло»). */
export function useControlPeriodComputation(columnId: Uuid | null | undefined, enabled = true) {
  return useQuery({
    queryKey: qk.gradebook.computation(columnId ?? ''),
    queryFn: ({ signal }) => api.get<ControlPeriodComputationDto>(computationPath(columnId as Uuid), undefined, { signal }),
    enabled: Boolean(columnId) && enabled,
  });
}

/**
 * Нові налаштування КП і свої значення студентів. Відповідь — новий розрахунок; журнал перечитується (значення КП у
 * сітці). 409 — налаштування чи клітинку КП щойно змінив хтось інший: розрахунок і журнал перечитуються.
 */
export function useSaveControlPeriod(gradebookId: Uuid, columnId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ControlPeriodComputationRequest) => api.put<ControlPeriodComputationDto>(computationPath(columnId), body),
    onSuccess: (computation) => {
      queryClient.setQueryData(qk.gradebook.computation(columnId), computation);
      invalidateGradebook(queryClient, gradebookId);
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: qk.gradebook.computation(columnId) });
      invalidateGradebook(queryClient, gradebookId);
    },
  });
}

/** Журнал з новим записом про пару (замінює запис того самого стовпця або додає). */
export function withLessonLog(gradebook: GradebookDto, log: GradebookLessonLogDto): GradebookDto {
  const others = gradebook.log.filter((item) => item.columnId !== log.columnId);
  return { ...gradebook, log: [...others, log] };
}

/** Видалити стовпець; з оцінками — лише з `withEntries` (інакше 409 `COLUMN_HAS_ENTRIES` з `entries`). */
export function useDeleteGradebookColumn(gradebookId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ columnId, version, withEntries, reason }: { columnId: Uuid; version: number; withEntries?: boolean; reason?: string | null }) =>
      api.delete(`${base(gradebookId)}/columns/${columnId}`, {
        query: { version, withEntries: withEntries || undefined, reason: reason || undefined },
      }),
    onSuccess: () => invalidateGradebook(queryClient, gradebookId),
  });
}

/**
 * Підгрупи студентів для дисципліни журналу: чинні рядки (дисципліни, а для студента без них — типові).
 * Власник може змінювати поділ своєї дисципліни (§11.12); не поділена дисципліна — 422 `GRADEBOOK_NOT_SPLIT`.
 */
export function useGradebookSubgroups(gradebookId: Uuid | null | undefined) {
  return useQuery({
    queryKey: qk.gradebook.subgroups(gradebookId ?? ''),
    queryFn: ({ signal }) => api.get<SubgroupAssignmentDto[]>(`${base(gradebookId as Uuid)}/subgroups`, undefined, { signal }),
    enabled: Boolean(gradebookId),
  });
}

export function useUpdateGradebookSubgroups(gradebookId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: GradebookSubgroupsRequest) => api.put<SubgroupAssignmentDto[]>(`${base(gradebookId)}/subgroups`, body),
    onSuccess: (data) => {
      queryClient.setQueryData(qk.gradebook.subgroups(gradebookId), data);
      invalidateGradebook(queryClient, gradebookId);
      void queryClient.invalidateQueries({ queryKey: qk.contingent.all });
    },
  });
}

/** Клітинка журналу за стовпцем і студентом (для сітки: мапа будується один раз на ревізію). */
export function entriesByKey(entries: readonly GradebookEntryDto[]): Map<string, GradebookEntryDto> {
  return new Map(entries.map((entry) => [entryKey(entry.columnId, entry.studentId), entry]));
}

/**
 * Пакет без хука: сітка сама керує чергою записів, накладкою й відкатом (components/gradebook/useGradebookWriter).
 * Кеш не змінює — це робить викликач через `applyBatchResults`.
 */
export function postGradebookBatch(gradebookId: Uuid, body: GradebookEntryBatchRequest): Promise<GradebookEntryBatchResponse> {
  return api.post<GradebookEntryBatchResponse>(`${base(gradebookId)}/entries/batch`, body);
}

/** Клітинка знову така, як до зміни аудиту `auditId` (новий запис в аудиті). */
export function useRestoreGradebookEntry(gradebookId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ auditId, body }: { auditId: Uuid; body?: GradebookRestoreRequest }) =>
      api.post<GradebookEntryOpResult>(`${base(gradebookId)}/history/${auditId}/restore`, body ?? {}),
    onSuccess: () => invalidateGradebook(queryClient, gradebookId),
  });
}

// ───────────────────────── Мітки студентів ─────────────────────────

/** Мітку студентові: лише в цьому журналі або (`wholeGroup`) в усіх журналах групи. */
export function useCreateStudentLabel(gradebookId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: GradebookStudentLabelRequest) => api.post<GradebookStudentLabelDto>(`${base(gradebookId)}/student-labels`, body),
    onSuccess: () => {
      invalidateGradebook(queryClient, gradebookId);
      void queryClient.invalidateQueries({ queryKey: qk.gradebook.studentLabels(gradebookId) });
    },
  });
}

export function useDeleteStudentLabel(gradebookId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, version, reason }: { id: Uuid; version: number; reason?: string | null }) =>
      api.delete(`${base(gradebookId)}/student-labels/${id}`, { query: { version, reason: reason || undefined } }),
    onSuccess: () => {
      invalidateGradebook(queryClient, gradebookId);
      void queryClient.invalidateQueries({ queryKey: qk.gradebook.studentLabels(gradebookId) });
    },
  });
}

// ───────────────────────── Довідники викладача ─────────────────────────

/** Позначки, які я бачу: коледжу (лише читання), потім мої. */
export function useMyMarks() {
  return useQuery({
    queryKey: qk.gradebook.marks(),
    queryFn: ({ signal }) => api.get<GradebookMarkDto[]>('/me/journal/marks', undefined, { signal }),
  });
}

/** Мітки, які я бачу: коледжу (лише читання), потім мої. */
export function useMyLabels() {
  return useQuery({
    queryKey: qk.gradebook.labels(),
    queryFn: ({ signal }) => api.get<GradebookLabelDto[]>('/me/journal/labels', undefined, { signal }),
  });
}

/** Довідник змінився: його бачать і сторінка налаштувань, і кожен відкритий журнал (легенда, автодоповнення). */
function invalidateDictionaries(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: qk.gradebook.marks() });
  void queryClient.invalidateQueries({ queryKey: qk.gradebook.labels() });
  void queryClient.invalidateQueries({ queryKey: ['gradebook', 'detail'] });
}

/** Моя позначка: створити (без `id`) чи змінити (з `id` і `version`). */
export function useSaveMyMark() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id?: Uuid | null; body: GradebookMarkRequest }) =>
      id ? api.put<GradebookMarkDto>(`/me/journal/marks/${id}`, body) : api.post<GradebookMarkDto>('/me/journal/marks', body),
    onSuccess: () => invalidateDictionaries(queryClient),
  });
}

export function useDeleteMyMark() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, version }: { id: Uuid; version: number }) => api.delete(`/me/journal/marks/${id}`, { query: { version } }),
    onSuccess: () => invalidateDictionaries(queryClient),
  });
}

/** Моя мітка: створити (без `id`) чи змінити (з `id` і `version`). */
export function useSaveMyLabel() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id?: Uuid | null; body: GradebookLabelRequest }) =>
      id ? api.put<GradebookLabelDto>(`/me/journal/labels/${id}`, body) : api.post<GradebookLabelDto>('/me/journal/labels', body),
    onSuccess: () => invalidateDictionaries(queryClient),
  });
}

export function useDeleteMyLabel() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, version }: { id: Uuid; version: number }) => api.delete(`/me/journal/labels/${id}`, { query: { version } }),
    onSuccess: () => invalidateDictionaries(queryClient),
  });
}

// ───────────────────────── Експорт ─────────────────────────

/**
 * CSV журналу з сервера (UTF-8 з BOM, «;», як читає українська Excel і Google Таблиці) — зберігається файлом
 * під назвою від сервера («4КІ1 СТП.csv»), `fallbackName` — якщо сервер її не дав.
 */
export async function downloadGradebookCsv(gradebookId: Uuid, fallbackName: string): Promise<void> {
  const file = await api.file(`${base(gradebookId)}/export.csv`, undefined, { timeoutMs: 60_000 });
  saveBlob(file, file.name || fallbackName);
}

/** Формати вивантаження журналу (J-07, lane 2-7a): Excel для роботи й Google Таблиць, Word і PDF для архіву. */
export type GradebookExportFormat = 'xlsx' | 'docx' | 'pdf';

/** GET /api/me/journal/gradebooks/{id}/export.{xlsx|docx|pdf} — файл журналу (ETag = ревізія). */
export const gradebookExportUrl = (gradebookId: Uuid, format: GradebookExportFormat): string => `${base(gradebookId)}/export.${format}`;

/**
 * GET /api/me/journal/groups/{groupId}/export.xlsx?semesterId — усі доступні мені журнали групи, аркуш на
 * дисципліну (викладач — свої, куратор — усі групи, адміністратор — усі). Це шлях «вивантажити у Sheets».
 */
export const groupExportUrl = (groupId: Uuid): string => `/me/journal/groups/${groupId}/export.xlsx`;

/** Документ формується довше за звичайний запит (PDF — через конвертер). */
const EXPORT_TIMEOUT_MS = 120_000;

/**
 * Завантажити журнал файлом через `lib/files.ts` (Bearer, Web Share на телефоні, iOS — у новій вкладці). Назва —
 * від сервера, `fallbackName` — якщо її немає.
 */
export function downloadGradebookExport(gradebookId: Uuid, format: GradebookExportFormat, fallbackName: string): Promise<SaveOutcome> {
  return downloadFile(gradebookExportUrl(gradebookId, format), fallbackName, { timeoutMs: EXPORT_TIMEOUT_MS });
}

/** Excel усієї групи за семестр (аркуш на дисципліну). */
export function downloadGroupExport(groupId: Uuid, semesterId: Uuid, fallbackName: string): Promise<SaveOutcome> {
  return downloadFile(groupExportUrl(groupId), fallbackName, { query: { semesterId }, timeoutMs: EXPORT_TIMEOUT_MS });
}
