/**
 * Контингент (диплом; core `contingent`, docs/modules/contingent.md): студенти, історія навчання в групах
 * (зарахування, переведення, академвідпустка, відрахування, поновлення), фінансування з датами, підгрупи
 * студентів у семестрі, вставка списку групи з Google Таблиць з попереднім переглядом. Лише ADMIN.
 *
 * Дати змін — «з цього дня»: переведення з 01.02 закриває попередній період 31.01. Відмови 422 сервер пояснює
 * у `detail` з назвою групи й датою, тож сторінка показує `error.message` як є.
 */
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api } from './client';
import { qk } from './queryKeys';
import type {
  BulkStudentsRequest,
  BulkStudentsResultDto,
  FundingRequest,
  GroupStudentDto,
  GroupStudentRequest,
  IsoDate,
  MembershipChangeRequest,
  Page,
  StudentDetailDto,
  StudentDto,
  StudentRequest,
  SubgroupAssignmentDto,
  SubgroupAssignmentRequest,
  Uuid,
} from './types';

export interface StudentsQuery {
  /** Прізвище, імʼя, № залікової книжки чи e-mail. */
  q?: string;
  /** Дата стану (типово сьогодні). */
  on?: IsoDate;
  page?: number;
  size?: number;
  /** `lastName`, `firstName`, `recordBookNo`, `createdAt` (+ `,desc`). */
  sort?: string;
}

function invalidateContingent(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: qk.contingent.all });
  // склад групи й підгрупи — рядки журналів
  void queryClient.invalidateQueries({ queryKey: qk.gradebook.all });
}

/** Після зміни студента сервер віддає його картку: кладемо її в кеш, решту оновлюємо. */
function onStudentSaved(queryClient: QueryClient, detail: StudentDetailDto): void {
  queryClient.setQueryData(qk.contingent.student(detail.student.id), detail);
  invalidateContingent(queryClient);
}

export function useStudents(query: StudentsQuery = {}) {
  return useQuery({
    queryKey: qk.contingent.students({ ...query }),
    queryFn: ({ signal }) => api.get<Page<StudentDto>>('/admin/students', { ...query }, { signal }),
  });
}

/** Картка студента: студент і вся історія (навчання, фінансування, підгрупи). */
export function useStudent(id: Uuid | null | undefined) {
  return useQuery({
    queryKey: qk.contingent.student(id ?? ''),
    queryFn: ({ signal }) => api.get<StudentDetailDto>(`/admin/students/${id}`, undefined, { signal }),
    enabled: Boolean(id),
  });
}

/** Список групи на дату (типово сьогодні) за абеткою. */
export function useGroupStudents(groupId: Uuid | null | undefined, on?: IsoDate) {
  return useQuery({
    queryKey: qk.contingent.groupStudents(groupId ?? '', on),
    queryFn: ({ signal }) => api.get<GroupStudentDto[]>(`/admin/groups/${groupId}/students`, { on }, { signal }),
    enabled: Boolean(groupId),
  });
}

export function useSaveStudent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id?: Uuid | null; body: StudentRequest }) =>
      id ? api.put<StudentDetailDto>(`/admin/students/${id}`, body) : api.post<StudentDetailDto>('/admin/students', body),
    onSuccess: (detail) => onStudentSaved(queryClient, detail),
  });
}

/** Новий студент одразу в групі з `enrolledOn`. */
export function useCreateGroupStudent(groupId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: GroupStudentRequest) => api.post<StudentDetailDto>(`/admin/groups/${groupId}/students`, body),
    onSuccess: (detail) => onStudentSaved(queryClient, detail),
  });
}

/** Видалення забирає історію, фінансування й підгрупи; якщо на студента посилаються інші дані — 409. */
export function useDeleteStudent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: Uuid) => api.delete(`/admin/students/${id}`),
    onSuccess: (_data, id) => {
      queryClient.removeQueries({ queryKey: qk.contingent.student(id) });
      invalidateContingent(queryClient);
    },
  });
}

/** Зарахування, переведення, академвідпустка, відрахування, поновлення. */
export function useChangeMembership(studentId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: MembershipChangeRequest) => api.post<StudentDetailDto>(`/admin/students/${studentId}/memberships`, body),
    onSuccess: (detail) => onStudentSaved(queryClient, detail),
  });
}

export function useSetFunding(studentId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: FundingRequest) => api.post<StudentDetailDto>(`/admin/students/${studentId}/funding`, body),
    onSuccess: (detail) => onStudentSaved(queryClient, detail),
  });
}

export function useDeleteFunding(studentId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (fundingId: Uuid) => api.delete<StudentDetailDto>(`/admin/students/${studentId}/funding/${fundingId}`),
    onSuccess: (detail) => onStudentSaved(queryClient, detail),
  });
}

/**
 * Вставка списку групи. `dryRun: true` — лише перегляд (що створиться, що оновиться, помилки рядків).
 * Справжній запуск з помилками в рядках — ApiError 422 `STUDENT_PASTE_INVALID`, рядки — у `error.pasteRows`.
 */
export function useBulkStudents() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ dryRun, body }: { dryRun: boolean; body: BulkStudentsRequest }) =>
      api.post<BulkStudentsResultDto>('/admin/students/bulk', body, { query: { dryRun } }),
    onSuccess: (result) => {
      if (!result.dryRun) invalidateContingent(queryClient);
    },
  });
}

/** Підгрупи студентів групи в семестрі з історією (типові й за дисциплінами). */
export function useStudentSubgroups(groupId: Uuid | null | undefined, semesterId: Uuid | null | undefined) {
  return useQuery({
    queryKey: qk.contingent.subgroups(groupId ?? '', semesterId ?? ''),
    queryFn: ({ signal }) =>
      api.get<SubgroupAssignmentDto[]>(`/admin/groups/${groupId}/student-subgroups`, { semesterId: semesterId ?? undefined }, { signal }),
    enabled: Boolean(groupId && semesterId),
  });
}

export function useAssignStudentSubgroups(groupId: Uuid, semesterId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: SubgroupAssignmentRequest) =>
      api.put<SubgroupAssignmentDto[]>(`/admin/groups/${groupId}/student-subgroups`, body, { query: { semesterId } }),
    onSuccess: (rows) => {
      queryClient.setQueryData(qk.contingent.subgroups(groupId, semesterId), rows);
      invalidateContingent(queryClient);
    },
  });
}
