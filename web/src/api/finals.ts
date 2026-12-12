/**
 * Підсумкові оцінки журналу, закриття відомості й академборги (ROADMAP 3-1a / 3-1b, J-03, J-04, J-13).
 *
 * Ендпоінти core (lane 3-1a):
 * - GET/PUT `/api/me/journal/gradebooks/{id}/final-formula` — формула підсумкової журналу (`version`; 409 застаріла);
 * - GET `/api/me/journal/gradebooks/{id}/finals` — підсумкова кожного студента з поясненням, джерела формули,
 *   стан відомості й перелік перевірок перед закриттям;
 * - POST `…/close` (`version`) — закрити відомість: чек-лист з BLOCKER — 422 `FINALS_CHECKLIST_BLOCKED`;
 * - POST `…/reopen` (ADMIN, `reason`, `If-Match: "<version>"`) — відкрити знову з причиною (аудит);
 * - будь-який запис у закритий журнал — 409 `FINALS_LOCKED`.
 *
 * Типи й ключі лежать тут (UI.md §6.2: нова область — свій модуль), а не в types.ts.
 */
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api } from './client';
import { isApiError } from './errors';
import { qk } from './queryKeys';
import type { GradeScale, IsoDate, IsoInstant, Nullable, Uuid } from './types';

// ───────────────────────── Типи ─────────────────────────

/**
 * Як рахується підсумкова (DEC-24):
 * - `KP_AVERAGE` — середнє всіх КП порівну (типово);
 * - `WEIGHTED` — КП з вагами викладача (сума ваг — 1);
 * - `EXAM` — семестрова (середнє КП) × `semesterWeight` + екзамен × `examWeight` (типово 0,5 + 0,5);
 * - `CREDIT` — залік: середнє КП не нижче `creditThreshold` — «зар», інакше «нз».
 */
export type FinalPreset = 'KP_AVERAGE' | 'WEIGHTED' | 'EXAM' | 'CREDIT';

/** Округлення підсумкової до цілого (як у КП). */
export type FinalRounding = 'HALF_UP' | 'FLOOR' | 'CEIL';

/** Звідки формула журналу: своя журналу чи типова коледжу (`/api/admin/journal/final-formula`). */
export type FinalFormulaScope = 'GRADEBOOK' | 'COLLEGE';

/** Форма контролю дисципліни з навантаження: підказує пресет («Екзамен» → EXAM, «Залік» → CREDIT). */
export type FinalControlForm = 'EXAM' | 'CREDIT' | 'DIFF_CREDIT' | 'NONE';

/** Вага одного КП у пресеті WEIGHTED. */
export interface FinalWeightDto {
  columnId: Uuid;
  weight: number;
}

/** GET/PUT …/final-formula. */
export interface FinalFormulaDto {
  gradebookId: Uuid;
  scope: FinalFormulaScope;
  preset: FinalPreset;
  rounding: FinalRounding;
  /** Ваги КП (лише WEIGHTED; для інших — порожньо). */
  weights: FinalWeightDto[];
  /** Частки семестрової й екзамену (лише EXAM; сума — 1). */
  semesterWeight: Nullable<number>;
  examWeight: Nullable<number>;
  /** Найменше середнє КП для «зар» (лише CREDIT), у шкалі журналу. */
  creditThreshold: Nullable<number>;
  /** Форма контролю з навантаження; null — невідома. */
  controlForm: Nullable<FinalControlForm>;
  /** Чи можу я змінити формулу зараз (власник чи ADMIN, відомість не закрито). */
  editable: boolean;
  /** Зміна від ADMIN потребує причини. */
  writeNeedsReason: boolean;
  /** Версія формули журналу для PUT (без своєї формули — версія журналу). */
  version: number;
  updatedAt: Nullable<IsoInstant>;
  updatedBy: Nullable<string>;
  /** Типова формула коледжу (для «Як у коледжі» й попереднього перегляду); ваги КП коледж не задає. */
  college: FinalCollegeFormulaDto;
}

/** Типова формула коледжу (GET/PUT `/api/admin/journal/final-formula`, `version`). */
export interface FinalCollegeFormulaDto {
  preset: Exclude<FinalPreset, 'WEIGHTED'>;
  rounding: FinalRounding;
  semesterWeight: Nullable<number>;
  examWeight: Nullable<number>;
  creditThreshold: Nullable<number>;
  version: number;
}

/**
 * PUT …/final-formula: формула цілком з версією GET. `useCollege: true` — прибрати свою формулу й рахувати за типовою
 * коледжу (решта полів тоді не читається).
 */
export interface FinalFormulaRequest {
  version: number;
  useCollege?: boolean;
  preset: FinalPreset;
  rounding: FinalRounding;
  weights: FinalWeightDto[];
  semesterWeight: Nullable<number>;
  examWeight: Nullable<number>;
  creditThreshold: Nullable<number>;
  reason?: Nullable<string>;
}

/** Вид джерела підсумкової: стовпець КП або стовпець екзамену. */
export type FinalSourceKind = 'CONTROL_PERIOD' | 'EXAM';

/**
 * Значення джерела для студента: `value` — число в шкалі журналу (null — немає: «н/а» КП чи порожній екзамен);
 * `notCertified` — «на»: рахується як 0, вага лишається.
 */
export interface FinalSourceValueDto {
  studentId: Uuid;
  value: Nullable<number>;
  notCertified: boolean;
}

/** Стовпець, який може брати формула, з усіма значеннями (для попереднього перегляду іншої формули). */
export interface FinalSourceDto {
  columnId: Uuid;
  kind: FinalSourceKind;
  /** «КП1», «Екзамен». */
  label: string;
  values: FinalSourceValueDto[];
}

/** Доданок пояснення: «КП1 4 ×0,5». `value` null — значення немає (тоді підсумкова — «н/а»). */
export interface FinalTermDto {
  kind: FinalSourceKind | 'SEMESTER';
  columnId: Nullable<Uuid>;
  label: string;
  value: Nullable<number>;
  weight: number;
  notCertified: boolean;
}

/** `COMPUTED` — пораховано; `INCOMPLETE` — бракує значення (КП «н/а», немає екзамену): «н/а». */
export type FinalStatus = 'COMPUTED' | 'INCOMPLETE';

/** Залік: «зар» чи «нз» (лише CREDIT). */
export type FinalCredit = 'PASSED' | 'FAILED';

/** Підсумкова студента з поясненням «5 = КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5 → 5». */
export interface FinalStudentDto {
  studentId: Uuid;
  status: FinalStatus;
  /** Ціла оцінка в шкалі журналу; null — «н/а» або залік. */
  value: Nullable<number>;
  credit: Nullable<FinalCredit>;
  /** Зважене середнє до округлення, два знаки; null — не пораховано. */
  exact: Nullable<number>;
  terms: FinalTermDto[];
  /** Під час закриття відкриється академборг (нижче «задовільно», «нз» чи «н/а»). */
  debt: boolean;
}

/** BLOCKER не дає закрити; WARNING — варто глянути; INFO — що станеться; OK — перевірено. */
export type FinalsCheckSeverity = 'BLOCKER' | 'WARNING' | 'INFO' | 'OK';

/** Рядок чек-листа «Закрити відомість»: `detail` — речення українською, `studentIds` — кого стосується. */
export interface FinalsCheckDto {
  code: string;
  severity: FinalsCheckSeverity;
  count: number;
  detail: string;
  studentIds: Uuid[];
}

/** Відомість закрито: коли й хто. */
export interface FinalsClosedDto {
  at: IsoInstant;
  by: string;
}

/** GET …/finals. */
export interface FinalsDto {
  gradebookId: Uuid;
  semesterId: Uuid;
  scale: GradeScale;
  formula: FinalFormulaDto;
  /** Стовпець підсумкової (SEMESTER_FINAL), закріплений у сітці праворуч; null — ще немає. */
  finalColumnId: Nullable<Uuid>;
  /** Стовпець екзамену (EXAM), якщо є. */
  examColumnId: Nullable<Uuid>;
  sources: FinalSourceDto[];
  students: FinalStudentDto[];
  checklist: FinalsCheckDto[];
  /** null — відомість відкрита. */
  closed: Nullable<FinalsClosedDto>;
  /** Чи можу я закрити (власник чи ADMIN, відкрита). */
  canClose: boolean;
  /** Чи можу я відкрити знову (лише ADMIN, закрита). */
  canReopen: boolean;
  /** Версія журналу для close (тіло) і reopen (`If-Match`). */
  version: number;
  /** Останній день семестру. */
  semesterEndsOn: Nullable<IsoDate>;
}

export interface FinalsCloseRequest {
  version: number;
  reason?: Nullable<string>;
}

export interface FinalsReopenRequest {
  reason: string;
}

// ───────────────────────── Ключі й запити ─────────────────────────

export const finalsKeys = {
  finals: (gradebookId: Uuid) => ['gradebook', 'finals', gradebookId] as const,
  formula: (gradebookId: Uuid) => ['gradebook', 'final-formula', gradebookId] as const,
};

const base = (id: Uuid) => `/me/journal/gradebooks/${id}`;

/** Підсумкові журналу. `enabled: false` — поки журнал не прочитано. */
export function useFinals(gradebookId: Uuid | null | undefined, enabled = true) {
  return useQuery({
    queryKey: finalsKeys.finals(gradebookId ?? ''),
    queryFn: ({ signal }) => api.get<FinalsDto>(`${base(gradebookId as Uuid)}/finals`, undefined, { signal }),
    enabled: Boolean(gradebookId) && enabled,
  });
}

export function useFinalFormula(gradebookId: Uuid | null | undefined) {
  return useQuery({
    queryKey: finalsKeys.formula(gradebookId ?? ''),
    queryFn: ({ signal }) => api.get<FinalFormulaDto>(`${base(gradebookId as Uuid)}/final-formula`, undefined, { signal }),
    enabled: Boolean(gradebookId),
  });
}

/** Підсумкові й формула застаріли (запис клітинки, жива зміна, нова формула, закриття). */
export function invalidateFinals(queryClient: QueryClient, gradebookId: Uuid): void {
  void queryClient.invalidateQueries({ queryKey: finalsKeys.finals(gradebookId) });
  void queryClient.invalidateQueries({ queryKey: finalsKeys.formula(gradebookId) });
}

/** Журнал і все, що з нього рахується, — після закриття, відкриття чи нової формули. */
function invalidateAll(queryClient: QueryClient, gradebookId: Uuid): void {
  invalidateFinals(queryClient, gradebookId);
  void queryClient.invalidateQueries({ queryKey: qk.gradebook.detail(gradebookId) });
  void queryClient.invalidateQueries({ queryKey: ['gradebook', 'history', gradebookId] });
  void queryClient.invalidateQueries({ queryKey: ['gradebook', 'list'] });
}

/** Нова формула; 409 — її щойно змінив хтось інший (формула й підсумкові перечитуються). */
export function useSaveFinalFormula(gradebookId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: FinalFormulaRequest) => api.put<FinalFormulaDto>(`${base(gradebookId)}/final-formula`, body),
    onSuccess: (formula) => {
      queryClient.setQueryData(finalsKeys.formula(gradebookId), formula);
      invalidateAll(queryClient, gradebookId);
    },
    onError: () => invalidateFinals(queryClient, gradebookId),
  });
}

/** Закрити відомість. Відповідь — підсумкові вже закритої відомості. */
export function useCloseFinals(gradebookId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: FinalsCloseRequest) => api.post<FinalsDto>(`${base(gradebookId)}/close`, body),
    onSuccess: (finals) => {
      queryClient.setQueryData(finalsKeys.finals(gradebookId), finals);
      invalidateAll(queryClient, gradebookId);
    },
    onError: () => invalidateFinals(queryClient, gradebookId),
  });
}

/** Відкрити відомість знову (ADMIN, з причиною; версія — в `If-Match`). */
export function useReopenFinals(gradebookId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ version, reason }: { version: number; reason: string }) =>
      api.post<FinalsDto>(`${base(gradebookId)}/reopen`, { reason } satisfies FinalsReopenRequest, { headers: { 'If-Match': `"${version}"` } }),
    onSuccess: (finals) => {
      queryClient.setQueryData(finalsKeys.finals(gradebookId), finals);
      invalidateAll(queryClient, gradebookId);
    },
    onError: () => invalidateFinals(queryClient, gradebookId),
  });
}

/** Код відмови запису в закритий журнал. */
export const FINALS_LOCKED = 'FINALS_LOCKED';

/** Відомість закрито — текст для людини, коли сервер відмовив у записі. */
export const FINALS_LOCKED_MESSAGE = 'Відомість закрито: зміни не збережено. Відкрити її знову може адміністратор.';

/** Помилка — це відмова закритого журналу (409 `FINALS_LOCKED`). */
export const isFinalsLocked = (error: unknown): boolean => isApiError(error) && error.code === FINALS_LOCKED;
