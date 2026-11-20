/**
 * Контингент (диплом, docs/diploma/PHASE-1-JOURNAL.md §3, §5, §11.10): студенти, членство в групах з датами,
 * вставка списку з таблиці (TSV) з попереднім переглядом, поділ групи на підгрупи. Лише ADMIN (`/api/admin/**`).
 * Типи — блок «Диплом» у types.ts (@inferred з дизайну, бекенд пишеться паралельно).
 */
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api } from './client';
import { qk } from './queryKeys';
import type {
  BulkStudentsRequest,
  BulkStudentsResultDto,
  GroupSubgroupsDto,
  IsoDate,
  MembershipDto,
  MembershipRequest,
  MembershipUpdateRequest,
  Page,
  StudentDto,
  StudentRequest,
  StudentStatus,
  SubgroupsUpdateRequest,
  Uuid,
} from './types';

export interface StudentsQuery {
  groupId?: Uuid;
  status?: StudentStatus;
  /** Пошук за прізвищем, імʼям, № заліковки чи e-mail. */
  q?: string;
  page?: number;
  size?: number;
}

function invalidateContingent(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: qk.contingent.all });
  // склад групи й підгрупи — рядки журналів
  void queryClient.invalidateQueries({ queryKey: qk.gradebook.all });
}

export function useStudents(query: StudentsQuery = {}) {
  return useQuery({
    queryKey: qk.contingent.students({ ...query }),
    queryFn: ({ signal }) => api.get<Page<StudentDto>>('/admin/students', { ...query }, { signal }),
  });
}

/** Студенти групи на дату (типово — сьогодні), за абеткою. */
export function useGroupStudents(groupId: Uuid | null | undefined, date?: IsoDate) {
  return useQuery({
    queryKey: qk.contingent.groupStudents(groupId ?? '', date),
    queryFn: ({ signal }) => api.get<StudentDto[]>(`/admin/groups/${groupId}/students`, { date }, { signal }),
    enabled: Boolean(groupId),
  });
}

export function useSaveStudent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id?: Uuid | null; body: StudentRequest }) =>
      id ? api.put<StudentDto>(`/admin/students/${id}`, body) : api.post<StudentDto>('/admin/students', body),
    onSuccess: () => invalidateContingent(queryClient),
  });
}

/** Видалити можна лише студента без членства й оцінок (інакше 409 `STUDENT_HAS_DATA`). */
export function useDeleteStudent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: Uuid) => api.delete(`/admin/students/${id}`),
    onSuccess: () => invalidateContingent(queryClient),
  });
}

/**
 * Вставка списку з таблиці. `dryRun: true` — лише перегляд (що створиться, що оновиться, помилки рядків);
 * збереження з помилками в рядках нічого не пише (`applied: false`).
 */
export function useBulkStudents() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ dryRun, body }: { dryRun: boolean; body: BulkStudentsRequest }) =>
      api.post<BulkStudentsResultDto>('/admin/students/bulk', body, { query: { dryRun } }),
    onSuccess: (result) => {
      if (result.applied) invalidateContingent(queryClient);
    },
  });
}

export function useMemberships(studentId: Uuid | null | undefined) {
  return useQuery({
    queryKey: qk.contingent.memberships(studentId ?? ''),
    queryFn: ({ signal }) => api.get<MembershipDto[]>(`/admin/students/${studentId}/memberships`, undefined, { signal }),
    enabled: Boolean(studentId),
  });
}

/** Нове членство (зарахування, переведення, повернення); перетин — 422 `MEMBERSHIP_OVERLAP`. */
export function useAddMembership(studentId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: MembershipRequest) => api.post<MembershipDto>(`/admin/students/${studentId}/memberships`, body),
    onSuccess: () => invalidateContingent(queryClient),
  });
}

/** Закрити чи виправити членство (академвідпустка, відрахування — `endReason`). */
export function useUpdateMembership(studentId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: Uuid; body: MembershipUpdateRequest }) =>
      api.put<MembershipDto>(`/admin/students/${studentId}/memberships/${id}`, body),
    onSuccess: () => invalidateContingent(queryClient),
  });
}

/** Поділ групи на підгрупи в семестрі; `disciplineId` — окремий поділ для дисципліни, без нього — типовий. */
export function useGroupSubgroups(groupId: Uuid | null | undefined, semesterId: Uuid | null | undefined, disciplineId?: Uuid | null) {
  return useQuery({
    queryKey: qk.contingent.subgroups(groupId ?? '', semesterId ?? '', disciplineId),
    queryFn: ({ signal }) =>
      api.get<GroupSubgroupsDto>(`/admin/groups/${groupId}/subgroup-assignments`, { semesterId: semesterId ?? undefined, disciplineId: disciplineId ?? undefined }, { signal }),
    enabled: Boolean(groupId && semesterId),
  });
}

export function useUpdateGroupSubgroups(groupId: Uuid, semesterId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: SubgroupsUpdateRequest) =>
      api.put<GroupSubgroupsDto>(`/admin/groups/${groupId}/subgroup-assignments`, body, { query: { semesterId } }),
    onSuccess: () => invalidateContingent(queryClient),
  });
}
