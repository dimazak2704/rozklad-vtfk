/**
 * Google Classroom біля журналу (ROADMAP I-01, лейни 3-8a бекенд і 3-8b веб, DEC-44). Один клас на журнал, повʼязаний
 * проєктним псевдонімом `p:rozklad-<gradebookId>`; система лише створює класи, додає співвикладача й читає коди, ніколи
 * не видаляє й не змінює клас у Google. Код класу — дані групи, не особисті (§5.6).
 *
 * Ендпоінти (`classroom/web/**` ядра):
 * - `GET /api/me/classroom?semesterId&groupId` — без `groupId` журнали, де я власник; з `groupId` — усі журнали групи
 *   (куратор групи, викладач групи для читання, адміністратор);
 * - `POST /api/me/classroom/create {gradebookIds[]}` — результат на кожен рядок; 429/503 Google — ProblemDetail з уже
 *   готовими рядками в `results`;
 * - `GET /api/me/classroom/courses` — мої класи в Google (`courses.list?teacherId=me`) для «Привʼязати наявний»;
 * - `POST /api/me/classroom/link {gradebookId, courseId}`;
 * - `DELETE /api/me/classroom/{gradebookId}` з `If-Match` — лише відвʼязує;
 * - `GET /api/me/classroom/export.{xlsx,pdf}?groupId` — список для куратора;
 * - `POST /api/me/classroom/send {groupId}` — коди групі через бота (`capability=false`, поки відправника немає);
 * - `GET /api/admin/classroom?semesterId&groupId`, `GET/PUT /api/admin/classroom/settings` (з `version`).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { IsoInstant, Nullable, Uuid } from './types';

/** Стан класу, як його повідомляє Google (`Course.courseState`); `UNKNOWN` — значення, якого клієнт не знає. */
export type ClassroomCourseState = 'ACTIVE' | 'ARCHIVED' | 'PROVISIONED' | 'DECLINED' | 'SUSPENDED' | 'UNKNOWN';
/** Що сталося з куратором групи під час створення класу. */
export type ClassroomCuratorState = 'ADDED' | 'INVITED' | 'SKIPPED' | 'FAILED';
/** Хто говорить з Google: демо в памʼяті, сервісний акаунт Workspace, власний доступ викладача (3-8c). */
export type ClassroomProvider = 'FAKE' | 'DOMAIN' | 'TEACHER';

/** Викладач-власник класу (той, від чийого імені його створено). */
export interface ClassroomTeacherDto {
  id: Uuid;
  shortName: string;
}

/** Клас, привʼязаний до журналу (`ClassroomDtos.LinkDto` ядра). */
export interface ClassroomLinkDto {
  courseId: string;
  name: string;
  /** `null`, поки Google не дав коду (клас ще не активний). */
  enrollmentCode: Nullable<string>;
  alternateLink: Nullable<string>;
  state: ClassroomCourseState;
  provider: ClassroomProvider;
  /** Клас демо-провайдера («демо-Classroom»). */
  demo: boolean;
  /** Клас створила система (має псевдонім), а не привʼязав викладач. */
  createdBySystem: boolean;
  /** `null` для привʼязаного наявного класу: куратора система не додавала. */
  curatorState: Nullable<ClassroomCuratorState>;
  teacher: Nullable<ClassroomTeacherDto>;
  createdAt: IsoInstant;
  createdBy: string;
  /** Для `If-Match` при відвʼязуванні. */
  version: number;
}

/** Моє відношення до журналу: класом керує лише власник, решта читає. */
export type ClassroomRowRole = 'OWNER' | 'CURATOR' | 'VIEWER' | 'ADMIN';

export interface ClassroomGroupDto {
  id: Uuid;
  code: string;
}

export interface ClassroomDisciplineDto {
  id: Uuid;
  name: string;
  shortName: string;
}

/** Рядок сторінки «Класруми»: журнал і його клас (або `null`). */
export interface ClassroomRowDto {
  gradebookId: Uuid;
  group: ClassroomGroupDto;
  discipline: ClassroomDisciplineDto;
  /** Моя роль у журналі. */
  role: ClassroomRowRole;
  /** Чи можу я створити, привʼязати чи відвʼязати клас (лише власник журналу). */
  canManage: boolean;
  /** Назва, яку отримає новий клас за шаблоном коледжу. */
  plannedName: string;
  link: Nullable<ClassroomLinkDto>;
}

export interface ClassroomSemesterDto {
  id: Uuid;
  name: string;
  /** Навчальний рік, напр. `2026/2027`. */
  years: Nullable<string>;
}

export interface ClassroomOverviewDto {
  semester: ClassroomSemesterDto;
  provider: ClassroomProvider;
  demo: boolean;
  /** Чи можна надіслати коди групі через бота (до 4-4b — ні). */
  canSend: boolean;
  /** Група, коли сторінка показує журнали групи. */
  group: Nullable<ClassroomGroupDto>;
  rows: ClassroomRowDto[];
}

export type ClassroomCreateStatus = 'CREATED' | 'LINKED_EXISTING' | 'ALREADY_LINKED' | 'FAILED';

/** Результат одного журналу з `POST /create`. */
export interface ClassroomCreateResultDto {
  gradebookId: Uuid;
  status: ClassroomCreateStatus;
  /** Код помилки рядка (`CLASSROOM_OWNER_EMAIL`, `CLASSROOM_PERMISSION_DENIED`, …). */
  code: Nullable<string>;
  /** Українське пояснення помилки рядка. */
  message: Nullable<string>;
  link: Nullable<ClassroomLinkDto>;
}

export interface ClassroomCreateResponseDto {
  created: number;
  linked: number;
  alreadyLinked: number;
  failed: number;
  results: ClassroomCreateResultDto[];
}

/** Мій клас у Google, який можна привʼязати до журналу. */
export interface ClassroomCourseDto {
  courseId: string;
  name: string;
  enrollmentCode: Nullable<string>;
  alternateLink: Nullable<string>;
  state: ClassroomCourseState;
  /** Журнал, до якого клас уже привʼязано. */
  linkedGradebookId: Nullable<Uuid>;
}

export interface ClassroomCoursesDto {
  provider: ClassroomProvider;
  demo: boolean;
  courses: ClassroomCourseDto[];
}

export interface ClassroomSendResultDto {
  capability: boolean;
  /** Скільки кодів надіслано. */
  codes: number;
  /** Скільки чатів отримали коди. */
  chats: number;
}

export interface ClassroomProviderStateDto {
  provider: ClassroomProvider;
  /** Чи налаштовано цей спосіб на сервері (ключі, домен). */
  ready: boolean;
}

/** Налаштування класів коледжу (адміністратор, DEC-31; `ClassroomDtos.SettingsDto` ядра). */
export interface ClassroomSettingsDto {
  version: number;
  nameTemplate: string;
  sectionTemplate: string;
  addCurator: boolean;
  /** Що діє зараз. */
  provider: ClassroomProvider;
  /** Вибір адміністратора; `null` — як налаштовано на сервері. */
  providerOverride: Nullable<ClassroomProvider>;
  /** Що налаштовано на сервері (`app.classroom.provider`). */
  configuredProvider: ClassroomProvider;
  providers: ClassroomProviderStateDto[];
  placeholders: string[];
  example: { name: string; section: string };
  updatedBy: Nullable<string>;
  updatedAt: Nullable<IsoInstant>;
}

export interface ClassroomSettingsRequest {
  version: number;
  nameTemplate: string;
  sectionTemplate: string;
  addCurator: boolean;
  /** Вибір адміністратора; `null` — як налаштовано на сервері. */
  provider: Nullable<ClassroomProvider>;
}

export type ClassroomExportFormat = 'xlsx' | 'pdf';

/** Коди помилок, на які сторінка відповідає по-своєму. */
export const CLASSROOM_RATE_LIMITED = 'CLASSROOM_RATE_LIMITED';
export const CLASSROOM_UNAVAILABLE = 'CLASSROOM_UNAVAILABLE';
export const CLASSROOM_GRANT_REQUIRED = 'CLASSROOM_GRANT_REQUIRED';

export const classroomKeys = {
  all: ['classroom'] as const,
  overview: (groupId: Uuid | null) => ['classroom', 'me', groupId ?? 'own'] as const,
  courses: () => ['classroom', 'courses'] as const,
  admin: (groupId: Uuid | null) => ['classroom', 'admin', groupId ?? 'all'] as const,
  settings: () => ['classroom', 'settings'] as const,
};

/** Мої журнали (`groupId = null`) або журнали групи. */
export function useClassroomOverview(groupId: Uuid | null) {
  return useQuery({
    queryKey: classroomKeys.overview(groupId),
    queryFn: ({ signal }) => api.get<ClassroomOverviewDto>('/me/classroom', groupId ? { groupId } : undefined, { signal }),
    staleTime: 30_000,
  });
}

/**
 * Журнали групи для адміністратора; без групи запиту немає (увесь коледж — сотні рядків). Читає той самий
 * `GET /me/classroom?groupId`, що й куратор: ядро дає адміністратору всі журнали групи, і привʼязані, і ні
 * (`GET /admin/classroom` перелічує лише привʼязані класи).
 */
export function useAdminClassroom(groupId: Uuid | null) {
  return useQuery({
    queryKey: classroomKeys.admin(groupId),
    queryFn: ({ signal }) => api.get<ClassroomOverviewDto>('/me/classroom', groupId ? { groupId } : undefined, { signal }),
    staleTime: 30_000,
    enabled: groupId !== null,
  });
}

export function useClassroomCourses({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: classroomKeys.courses(),
    queryFn: ({ signal }) =>
      api.get<ClassroomCoursesDto>('/me/classroom/courses', undefined, {
        signal,
      }),
    staleTime: 30_000,
    enabled,
  });
}

/** Створення класів одного запиту (сторінка шле журнали по одному, щоб показувати хід рядок за рядком). */
export function createClassrooms(gradebookIds: readonly Uuid[], signal?: AbortSignal) {
  return api.post<ClassroomCreateResponseDto>('/me/classroom/create', { gradebookIds }, { signal, timeoutMs: 60_000 });
}

export function useLinkClassroom() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { gradebookId: Uuid; courseId: string }) => api.post<ClassroomRowDto>('/me/classroom/link', body),
    onSettled: () => queryClient.invalidateQueries({ queryKey: classroomKeys.all }),
  });
}

export function useUnlinkClassroom() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ gradebookId, version }: { gradebookId: Uuid; version: number }) =>
      api.delete(`/me/classroom/${gradebookId}`, {
        headers: { 'If-Match': `"${version}"` },
      }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: classroomKeys.all }),
  });
}

export function useSendClassroomCodes() {
  return useMutation({
    mutationFn: (groupId: Uuid) => api.post<ClassroomSendResultDto>('/me/classroom/send', { groupId }),
  });
}

export function useClassroomSettings() {
  return useQuery({
    queryKey: classroomKeys.settings(),
    queryFn: ({ signal }) =>
      api.get<ClassroomSettingsDto>('/admin/classroom/settings', undefined, {
        signal,
      }),
  });
}

export function useSaveClassroomSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ClassroomSettingsRequest) => api.put<ClassroomSettingsDto>('/admin/classroom/settings', body),
    onSuccess: (saved) => {
      queryClient.setQueryData(classroomKeys.settings(), saved);
      // назви нових класів у переглядах залежать від шаблону
      void queryClient.invalidateQueries({ queryKey: ['classroom', 'me'] });
      void queryClient.invalidateQueries({ queryKey: ['classroom', 'admin'] });
    },
    onError: (error: unknown) => {
      if (typeof error === 'object' && error !== null && 'status' in error && (error as { status: number }).status === 409) {
        void queryClient.invalidateQueries({
          queryKey: classroomKeys.settings(),
        });
      }
    },
  });
}

/** Адреса експорту для куратора (`lib/files.ts` вантажить її з токеном). */
export const classroomExportPath = (format: ClassroomExportFormat) => `/me/classroom/export.${format}`;
