/**
 * Відмітка присутності з телефона (J-05, ROADMAP 1-2a / 1-2b): поточна чи наступна пара викладача одним списком
 * студентів (потік і лекція всієї групи поділеної дисципліни — один список) і пари сьогодні.
 *
 * Контракт веде lane 1-2a (`journal/internal/now/NowDtos.java`: `GET /api/me/journal/now`,
 * `GET /api/me/journal/today`, OWNER або SUBSTITUTE на своїй парі). Записи йдуть звичайним пакетом журналу
 * (`POST …/gradebooks/{id}/entries/batch`, `atomic: false`) через офлайн-чергу `lib/offline`. Без звʼязку сторінка
 * показує знімок пари, збережений на 24 години (DEC-19).
 */
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { api } from './client';
import { isApiError } from './errors';
import type {
  DisciplineRef,
  GradebookEntryBatchRequest,
  GradebookEntryBatchResponse,
  GradebookEntryDto,
  GradebookMarkDto,
  GradebookRole,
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

// ───────────────────────── DTO (lane 1-2a, NowDtos) ─────────────────────────

/** PAST — минула; CURRENT — іде (пара сьогодні без дзвінків — увесь день); NEXT — перша попереду; LATER — після неї. */
export type NowPairState = 'PAST' | 'CURRENT' | 'NEXT' | 'LATER';

/** Один стовпець пари: куди йдуть клітинки (журнал групи чи підгрупи і стовпець LESSON у ньому). */
export interface PairTargetDto {
  gradebookId: Uuid;
  columnId: Uuid;
  group: GroupRef;
  discipline: DisciplineRef;
  /** 0 — уся група; 1..n — підгрупа. */
  subgroupNumber: number;
  /** OWNER — свій журнал чи пара за розкладом; SUBSTITUTE — пара заміни. */
  role: GradebookRole;
  lessonKind: Nullable<LessonKind>;
  online: boolean;
  /** Тема пари з журналу занять; null — не записана. */
  topic: Nullable<string>;
  /** Ревізія журналу на момент читання: подія `journal.changed` з більшою — перечитати. */
  revision: number;
  columnVersion: number;
  /** Скільки клітинок уже в стовпці. */
  entryCount: number;
  /** Чи можна писати зараз. */
  writable: boolean;
  /** Чому не можна: `PAIR_NOT_STARTED`, `SUBSTITUTE_EXPIRED`, … */
  readOnlyReason: Nullable<string>;
}

/** Клітинка, як її потребує відмітка; `version` — `baseVersion` наступної дії. */
export interface NowEntryDto {
  id: Uuid;
  grade: Nullable<number>;
  markId: Nullable<Uuid>;
  markCode: Nullable<string>;
  comment: Nullable<string>;
  labelId: Nullable<Uuid>;
  version: number;
  updatedAt: IsoInstant;
}

/** Студент спільного списку і клітинка його стовпця. */
export interface NowStudentDto {
  student: StudentRef;
  gradebookId: Uuid;
  columnId: Uuid;
  groupId: Uuid;
  groupCode: string;
  /** Підгрупа студента на дату пари (null — не призначено). */
  subgroupNumber: Nullable<number>;
  /** Номер у своїй групі в межах цієї пари (з 1). */
  number: number;
  /** Клітинка (null — порожня: присутній без оцінки). */
  entry: Nullable<NowEntryDto>;
}

export interface NowPairDto {
  date: IsoDate;
  /** Номер пари. */
  pair: number;
  /** null — для пари немає дзвінка (тоді запис відкритий увесь день). */
  startsAt: Nullable<IsoTime>;
  endsAt: Nullable<IsoTime>;
  state: NowPairState;
  /** Стовпці пари: за кодом групи, далі підгрупою. */
  targets: PairTargetDto[];
  /** Студенти всіх стовпців: за кодом групи, далі за порядком у списку. */
  students: NowStudentDto[];
}

/** GET /api/me/journal/now?columnId — поточна пара, інакше наступна; з `columnId` — саме ця пара (чужа — 404). */
export interface JournalNowDto {
  /** Момент сервера: відлік рахуємо від нього, а не від годинника телефона. */
  serverTime: IsoInstant;
  /** Сьогодні за Києвом. */
  date: IsoDate;
  /** null — пар попереду немає (або обліковий запис не повʼязаний з викладачем). */
  pair: Nullable<NowPairDto>;
  /** Позначки, які може ставити викладач: коледжу, далі свої (неактивні теж, з прапорцем). */
  marks: GradebookMarkDto[];
}

/** Пара сьогодні. `attendanceTaken` — у кожному стовпці вже є хоч одна клітинка. */
export interface TodayPairDto {
  date: IsoDate;
  pair: number;
  startsAt: Nullable<IsoTime>;
  endsAt: Nullable<IsoTime>;
  state: NowPairState;
  targets: PairTargetDto[];
  attendanceTaken: boolean;
}

/** GET /api/me/journal/today — мої пари сьогодні. */
export interface JournalTodayDto {
  serverTime: IsoInstant;
  date: IsoDate;
  pairs: TodayPairDto[];
}

// ───────────────────────── Ключі ─────────────────────────

/** Під `['me', …]`: зміни розкладу (`change.updated`, `schedule.changed`) інвалідують `qk.me.all` — і пару теж. */
export const attendanceKeys = {
  all: ['me', 'journal-now'] as const,
  nowAll: ['me', 'journal-now', 'now'] as const,
  now: (columnId?: Uuid | null) => ['me', 'journal-now', 'now', columnId ? { columnId } : {}] as const,
  today: () => ['me', 'journal-now', 'today'] as const,
};

/** Ключ знімка пари в IndexedDB. */
export const nowSnapshotKey = (columnId?: Uuid | null): string => `now:${columnId ?? 'current'}`;

// ───────────────────────── Читання ─────────────────────────

/** Пара з мережі чи зі знімка на пристрої, коли мережі немає. */
export interface JournalNowView {
  now: JournalNowDto;
  source: 'network' | 'snapshot';
  /** Коли отримано (справжній час браузера, мс). */
  receivedAt: number;
}

/** Мережі немає чи сервер упав: тоді показуємо знімок, якщо він є. */
export function canUseSnapshot(error: unknown): boolean {
  if (!isApiError(error)) return false;
  return error.kind === 'network' || error.kind === 'timeout' || (error.kind === 'http' && error.status >= 500);
}

/**
 * Читає пару: з мережі (і зберігає знімок на 24 год), а без звʼязку — зі знімка цього облікового запису.
 * Знімок пишемо, лише коли є пара: порожня відповідь нічого не варта без мережі.
 */
export async function fetchJournalNow(owner: string, columnId: Uuid | null, signal?: AbortSignal): Promise<JournalNowView> {
  try {
    const now = await api.get<JournalNowDto>('/me/journal/now', { columnId: columnId ?? undefined }, { signal });
    const receivedAt = Date.now();
    if (now.pair) await saveSnapshot(owner, nowSnapshotKey(columnId), { now, receivedAt }).catch(() => undefined);
    return { now, source: 'network', receivedAt };
  } catch (error) {
    if (!canUseSnapshot(error)) throw error;
    const snapshot = await loadSnapshot<{ now: JournalNowDto; receivedAt: number }>(owner, nowSnapshotKey(columnId)).catch(() => null);
    if (!snapshot) throw error;
    return { now: snapshot.data.now, source: 'snapshot', receivedAt: snapshot.data.receivedAt };
  }
}

/**
 * Пара для відмітки. `networkMode: 'always'`: без звʼязку запит не ставиться на паузу, а одразу бере знімок.
 * Без автоматичного перечитування на фокус: список перечитує подія `journal.changed` і повернення звʼязку.
 */
export function useJournalNow(owner: string | null, columnId: Uuid | null) {
  return useQuery({
    queryKey: attendanceKeys.now(columnId),
    queryFn: ({ signal }) => fetchJournalNow(owner as string, columnId, signal),
    enabled: owner !== null,
    networkMode: 'always',
    retry: (count, error) => !canUseSnapshot(error) && !(isApiError(error) && error.status === 404) && count < 1,
    refetchOnWindowFocus: false,
  });
}

/** Мої пари сьогодні (кнопка в «Мій розклад», перемикач пар). */
export function useJournalToday(enabled = true) {
  return useQuery({
    queryKey: attendanceKeys.today(),
    queryFn: ({ signal }) => api.get<JournalTodayDto>('/me/journal/today', undefined, { signal }),
    enabled,
  });
}

/** Пакет записів журналу для черги (той самий ендпоінт, що й у сітці). */
export function postRollCallBatch(gradebookId: Uuid, body: GradebookEntryBatchRequest): Promise<GradebookEntryBatchResponse> {
  return api.post<GradebookEntryBatchResponse>(`/me/journal/gradebooks/${encodeURIComponent(gradebookId)}/entries/batch`, body);
}

// ───────────────────────── Зміни кешу ─────────────────────────

/** Клітинка журналу після пакета → клітинка відмітки (код позначки — за довідником пари). */
export function toNowEntry(entry: GradebookEntryDto, marks: readonly GradebookMarkDto[]): NowEntryDto {
  const markCode = entry.markId ? (marks.find((mark) => mark.id === entry.markId)?.code ?? null) : null;
  return {
    id: entry.id,
    grade: entry.grade,
    markId: entry.markId,
    markCode,
    comment: entry.comment,
    labelId: entry.labelId,
    version: entry.version,
    updatedAt: entry.updatedAt,
  };
}

/**
 * Кладе результати пакета в пару: APPLIED/DUPLICATE — нова клітинка, CONFLICT — те, що зараз на сервері (щоб наступна
 * дія мала правильну версію). Ревізію стовпців цього журналу піднімає до ревізії відповіді. Повертає новий обʼєкт
 * або той самий, якщо нічого не змінилось.
 */
export function applyResultsToNow(view: JournalNowView, gradebookId: Uuid, response: GradebookEntryBatchResponse, ops: GradebookEntryBatchRequest['ops']): JournalNowView {
  const pair = view.now.pair;
  if (!pair) return view;
  const opsById = new Map(ops.map((op) => [op.opId, op]));
  const cells = new Map<string, NowEntryDto | null>();
  for (const result of response.results) {
    const op = opsById.get(result.opId);
    if (!op) continue;
    const key = `${op.columnId}:${op.studentId}`;
    if (result.status === 'APPLIED' || result.status === 'DUPLICATE') {
      cells.set(key, result.entry ? toNowEntry(result.entry, view.now.marks) : null);
    } else if (result.status === 'CONFLICT') {
      cells.set(key, result.current ? toNowEntry(result.current, view.now.marks) : null);
    }
  }
  const touchesPair = pair.targets.some((target) => target.gradebookId === gradebookId);
  if (cells.size === 0 && !touchesPair) return view;
  const students = pair.students.map((row) => {
    const key = `${row.columnId}:${row.student.id}`;
    return row.gradebookId === gradebookId && cells.has(key) ? { ...row, entry: cells.get(key) ?? null } : row;
  });
  const targets = pair.targets.map((target) =>
    target.gradebookId === gradebookId && response.revision > target.revision ? { ...target, revision: response.revision } : target,
  );
  return { ...view, now: { ...view.now, pair: { ...pair, students, targets } } };
}

/** Знімок пари після запису: офлайн-перезавантаження має показати вже збережене. */
export function saveNowSnapshot(owner: string, columnId: Uuid | null, view: JournalNowView): Promise<void> {
  return saveSnapshot(owner, nowSnapshotKey(columnId), { now: view.now, receivedAt: view.receivedAt });
}

/**
 * `journal.changed` з ревізією, новішою за ту, що в парі (чи в «сьогодні»): перечитати. Подія про журнал, якого
 * в парі немає, нічого не робить.
 */
export function invalidateNowOnJournalChange(queryClient: QueryClient, gradebookId: Uuid, revision: number): void {
  const stale = (targets: readonly PairTargetDto[] | undefined) =>
    (targets ?? []).some((target) => target.gradebookId === gradebookId && target.revision < revision);
  for (const [queryKey, view] of queryClient.getQueriesData<JournalNowView>({ queryKey: attendanceKeys.nowAll })) {
    if (stale(view?.now.pair?.targets)) void queryClient.invalidateQueries({ queryKey, exact: true });
  }
  const today = queryClient.getQueryData<JournalTodayDto>(attendanceKeys.today());
  if (today?.pairs.some((pair) => stale(pair.targets))) void queryClient.invalidateQueries({ queryKey: attendanceKeys.today(), exact: true });
}
