/**
 * Журнал оцінок викладача (диплом, docs/diploma/PHASE-1-JOURNAL.md §5, §7, §11): список журналів, журнал
 * цілком, пакетний запис клітинок з результатом кожної дії, власні стовпці, аудит, поділ на підгрупи.
 *
 * Ендпоінти — `/api/me/journal/**` (так їх називає бекенд), але в коді вебу це «gradebook» (§11.12).
 * Типи — блок «Диплом» у types.ts; бекенд пишеться паралельно, тож вони @inferred з дизайну.
 */
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api } from './client';
import { qk } from './queryKeys';
import type {
  GradebookAuditDto,
  GradebookColumnDto,
  GradebookColumnRequest,
  GradebookDto,
  GradebookEntryBatchRequest,
  GradebookEntryBatchResponse,
  GradebookEntryDto,
  GradebookEntryOpResult,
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

/** Журнал цілком: студенти, стовпці, розріджені клітинки, довідники, ревізія. */
export function useGradebook(id: Uuid | null | undefined) {
  return useQuery({
    queryKey: qk.gradebook.detail(id ?? ''),
    queryFn: ({ signal }) => api.get<GradebookDto>(base(id as Uuid), undefined, { signal }),
    enabled: Boolean(id),
  });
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

/** Видалити стовпець; з оцінками — лише з `withEntries` (інакше 409 `COLUMN_HAS_ENTRIES`). */
export function useDeleteGradebookColumn(gradebookId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ columnId, version, withEntries }: { columnId: Uuid; version: number; withEntries?: boolean }) =>
      api.delete(`${base(gradebookId)}/columns/${columnId}`, { query: { version, withEntries: withEntries || undefined } }),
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
