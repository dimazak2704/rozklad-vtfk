/**
 * Відмітка присутності з телефона (J-05, ROADMAP 1-2a / 1-2b): поточна чи наступна пара викладача одним списком
 * студентів (потік і лекція всієї групи поділеної дисципліни — один список) і пари сьогодні.
 *
 * Контракт веде lane 1-2a (`GET /api/me/journal/now`, `GET /api/me/journal/today`, OWNER або SUBSTITUTE на своїй
 * парі). Записи йдуть звичайним пакетом журналу (`POST …/gradebooks/{id}/entries/batch`, `atomic: false`) через
 * офлайн-чергу `lib/offline`. Без звʼязку сторінка показує знімок пари, збережений на 24 години (DEC-19).
 */
import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import { isApiError } from './errors';
import type {
  DisciplineRef,
  GradebookEntryDto,
  GradebookMarkDto,
  GroupRef,
  IsoDate,
  IsoInstant,
  IsoTime,
  LessonKind,
  Nullable,
  StudentRef,
  Uuid,
} from './types';
import { loadSnapshot, saveSnapshot } from '@/lib/offline';

// ───────────────────────── DTO (lane 1-2a) ─────────────────────────

/** CURRENT — пара йде; NEXT — найближча попереду (сьогодні чи в інший день); NONE — пар попереду немає. */
export type JournalNowState = 'CURRENT' | 'NEXT' | 'NONE';

/** Один стовпець пари: журнал групи (чи підгрупи) і стовпець LESSON у ньому. */
export interface JournalNowLessonDto {
  gradebookId: Uuid;
  columnId: Uuid;
  group: GroupRef;
  /** 0 — уся група; 1..n — підгрупа. */
  subgroupNumber: number;
  /** OWNER — власний журнал; SUBSTITUTE — заміна на цій парі. */
  role: 'OWNER' | 'SUBSTITUTE';
  /** Чи можна писати зараз (як `GradebookColumnDto.writable`). */
  writable: boolean;
  /** Чому не можна: `PAIR_NOT_STARTED`, `SUBSTITUTE_EXPIRED`, … */
  readOnlyReason: Nullable<string>;
  /** Ревізія журналу: подія `journal.changed` з більшою — перечитати. */
  revision: number;
}

/** Рядок списку: студент, у який стовпець іде його відмітка, і що там зараз. */
export interface JournalNowStudentDto {
  student: StudentRef;
  gradebookId: Uuid;
  columnId: Uuid;
  group: GroupRef;
  /** Підгрупа студента на дату пари (null — дисципліну не ділять). */
  subgroupNumber: Nullable<number>;
  /** Номер у списку журналу групи. */
  position: number;
  /** Клітинка пари (null — порожня: присутній без оцінки). */
  entry: Nullable<GradebookEntryDto>;
}

export interface JournalNowPairDto {
  date: IsoDate;
  number: number;
  startsAt: IsoTime;
  endsAt: IsoTime;
  discipline: DisciplineRef;
  lessonKind: Nullable<LessonKind>;
  lessons: JournalNowLessonDto[];
  /** Студенти всіх стовпців пари: за групою, далі за номером у списку. */
  students: JournalNowStudentDto[];
  /** Позначки, які бачить викладач (коледжу й свої; `foreign` — лише показати). */
  marks: GradebookMarkDto[];
}

/** GET /api/me/journal/now?columnId — поточна чи наступна пара; з `columnId` — саме ця пара. */
export interface JournalNowDto {
  state: JournalNowState;
  /** Серверний момент відповіді. */
  serverTime: IsoInstant;
  pair: Nullable<JournalNowPairDto>;
}

/** Пара дня в списку «сьогодні». */
export interface JournalTodayPairDto {
  number: number;
  startsAt: IsoTime;
  endsAt: IsoTime;
  discipline: DisciplineRef;
  lessons: JournalNowLessonDto[];
  studentCount: number;
  /** Скільки студентів пари з позначкою пропуску («н» тощо). */
  absentCount: number;
}

/** GET /api/me/journal/today — мої пари сьогодні з журналами. */
export interface JournalTodayDto {
  date: IsoDate;
  pairs: JournalTodayPairDto[];
}

// ───────────────────────── Ключі ─────────────────────────

/** Під `qk.me.all`: зміни розкладу (`change.updated`, `schedule.changed`) оновлюють і пару. */
export const attendanceKeys = {
  all: ['me', 'journal'] as const,
  nowAll: ['me', 'journal', 'now'] as const,
  now: (columnId?: Uuid | null) => ['me', 'journal', 'now', columnId ? { columnId } : {}] as const,
  today: () => ['me', 'journal', 'today'] as const,
};

/** Ключ знімка пари в IndexedDB. */
export const nowSnapshotKey = (columnId?: Uuid | null): string => `now:${columnId ?? 'current'}`;

// ───────────────────────── Хуки ─────────────────────────

/** Пара з мережі чи зі знімка на пристрої, коли мережі немає. */
export interface JournalNowView {
  now: JournalNowDto;
  source: 'network' | 'snapshot';
  /** Коли отримано (справжній час браузера, мс). */
  receivedAt: number;
}

/** Мережі немає чи сервер упав: тоді показуємо знімок, якщо він є. */
function canUseSnapshot(error: unknown): boolean {
  if (!isApiError(error)) return false;
  return error.kind === 'network' || error.kind === 'timeout' || (error.kind === 'http' && error.status >= 500);
}

/**
 * Читає пару: з мережі (і зберігає знімок на 24 год), а без звʼязку — зі знімка цього облікового запису.
 * `networkMode: 'always'`: без звʼязку запит не ставиться на паузу, а одразу бере знімок.
 */
export async function fetchJournalNow(owner: string, columnId: Uuid | null, signal?: AbortSignal): Promise<JournalNowView> {
  try {
    const now = await api.get<JournalNowDto>('/me/journal/now', { columnId: columnId ?? undefined }, { signal });
    const receivedAt = Date.now();
    if (now.pair) await saveSnapshot(owner, nowSnapshotKey(columnId), now, receivedAt).catch(() => undefined);
    return { now, source: 'network', receivedAt };
  } catch (error) {
    if (!canUseSnapshot(error)) throw error;
    const snapshot = await loadSnapshot<JournalNowDto>(owner, nowSnapshotKey(columnId)).catch(() => null);
    if (!snapshot) throw error;
    return { now: snapshot.data, source: 'snapshot', receivedAt: snapshot.savedAt };
  }
}

export function useJournalNow(owner: string | null, columnId: Uuid | null) {
  return useQuery({
    queryKey: attendanceKeys.now(columnId),
    queryFn: ({ signal }) => fetchJournalNow(owner as string, columnId, signal),
    enabled: owner !== null,
    networkMode: 'always',
    retry: (count, error) => !canUseSnapshot(error) && count < 1,
  });
}

/** Мої пари сьогодні з журналами (для «Мій розклад» і перемикача пар). */
export function useJournalToday(enabled = true) {
  return useQuery({
    queryKey: attendanceKeys.today(),
    queryFn: ({ signal }) => api.get<JournalTodayDto>('/me/journal/today', undefined, { signal }),
    enabled,
  });
}
