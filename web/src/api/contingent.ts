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

// ───────────────────────── Доступ студентів до кабінету (S-01, core lane 1-3a) ─────────────────────────

/**
 * Стан облікового запису студента: `NONE` — немає, `GRANTED` — створено, студент ще не входив, `SIGNED_IN` —
 * уже входив, `DISABLED` — вимкнено (адміністратором або через 30 днів після виходу з групи, DEC-20).
 */
export type StudentAccountState = 'NONE' | 'GRANTED' | 'SIGNED_IN' | 'DISABLED';

/**
 * Що надання доступу робить (план) чи зробило зі студентом: `CREATE` — новий запис за e-mail з контингенту,
 * `LINK` — привʼязати наявний студентський запис з цим e-mail, `ENABLE` — увімкнути вимкнений автоматично,
 * `KEEP` — уже має робочий доступ, `KEEP_DISABLED` — вимкнений адміністратором (групове надання його не вмикає),
 * `DISABLE` — вимкнено (`DELETE`), `NO_EMAIL`, `STAFF_EMAIL` (e-mail працівника, DEC-15), `EMAIL_IN_USE`
 * (e-mail іншого облікового запису), `FAILED` — сервіс входу відмовив (`problem` — його код).
 */
export type StudentAccountAction =
  | 'CREATE'
  | 'LINK'
  | 'ENABLE'
  | 'KEEP'
  | 'KEEP_DISABLED'
  | 'DISABLE'
  | 'NO_EMAIL'
  | 'STAFF_EMAIL'
  | 'EMAIL_IN_USE'
  | 'FAILED';

export interface StudentAccountStateDto {
  studentId: Uuid;
  accountId: Uuid | null;
  accountState: StudentAccountState;
}

/** `GET /admin/groups/{groupId}/student-accounts`: стан доступу кожного зі списку групи на сьогодні. */
export interface GroupAccountStatesDto {
  groupId: Uuid;
  groupCode: string;
  students: StudentAccountStateDto[];
}

export interface StudentAccountRowDto extends StudentAccountStateDto {
  lastName: string;
  firstName: string;
  middleName: string | null;
  email: string | null;
  action: StudentAccountAction;
  /** Код відмови сервісу входу, лише для `FAILED`. */
  problem?: string;
}

/** `POST /admin/groups/{groupId}/student-accounts?dryRun=`: план (dryRun) чи результат «Надати доступ групі». */
export interface GroupAccountsDto {
  groupId: Uuid;
  groupCode: string;
  dryRun: boolean;
  /** Кожна дія, нулі теж. */
  counts: Record<StudentAccountAction, number>;
  students: StudentAccountRowDto[];
}

/** `POST|DELETE /admin/students/{id}/account`. */
export interface StudentAccountDto {
  studentId: Uuid;
  accountId: Uuid | null;
  accountState: StudentAccountState;
  action: StudentAccountAction;
  /** Версія рядка студента після зміни. */
  version: number;
}

/** Ключі доступу — під `qk.contingent.all`, тож будь-яка зміна контингенту оновлює й їх. */
export const contingentAccountKeys = {
  all: [...qk.contingent.all, 'accounts'] as const,
  group: (groupId: Uuid) => [...qk.contingent.all, 'accounts', 'group', groupId] as const,
  plan: (groupId: Uuid) => [...qk.contingent.all, 'accounts', 'plan', groupId] as const,
};

/** Стан доступу списку групи. Сервіс входу недоступний — 503: сторінка показує список без стану. */
export function useGroupAccountStates(groupId: Uuid | null | undefined) {
  return useQuery({
    queryKey: contingentAccountKeys.group(groupId ?? ''),
    queryFn: ({ signal }) => api.get<GroupAccountStatesDto>(`/admin/groups/${groupId}/student-accounts`, undefined, { signal }),
    enabled: Boolean(groupId),
    retry: false,
  });
}

/**
 * План «Надати доступ групі» (dryRun, нічого не змінює). Не кешується між відкриттями шторки: кожне відкриття
 * показує свіжий план.
 */
export function useGroupAccountsPlan(groupId: Uuid, enabled = true) {
  return useQuery({
    queryKey: contingentAccountKeys.plan(groupId),
    queryFn: ({ signal }) => api.post<GroupAccountsDto>(`/admin/groups/${groupId}/student-accounts`, undefined, { query: { dryRun: true }, signal }),
    enabled,
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });
}

function onAccountsChanged(queryClient: QueryClient): void {
  // стани доступу й картки (привʼязка змінює версію рядка студента)
  void queryClient.invalidateQueries({ queryKey: qk.contingent.all });
}

/** Надати доступ групі по-справжньому. Конфлікт одного студента групу не зупиняє: він приходить рядком. */
export function useGrantGroupAccounts(groupId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<GroupAccountsDto>(`/admin/groups/${groupId}/student-accounts`, undefined, { query: { dryRun: false } }),
    onSuccess: () => onAccountsChanged(queryClient),
    // 409 ACCOUNT_LINKED_ELSEWHERE відкочує все: план більше не правдивий
    onError: () => void queryClient.invalidateQueries({ queryKey: contingentAccountKeys.all }),
  });
}

/** Надати (створити, привʼязати чи знову увімкнути) або вимкнути доступ одному студентові. */
export function useStudentAccount(studentId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (grant: boolean) =>
      grant ? api.post<StudentAccountDto>(`/admin/students/${studentId}/account`) : api.delete<StudentAccountDto>(`/admin/students/${studentId}/account`),
    onSuccess: () => onAccountsChanged(queryClient),
  });
}
