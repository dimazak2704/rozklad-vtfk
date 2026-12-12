/**
 * Підсумкові оцінки журналу, закриття відомості й академборги (ROADMAP 3-1a / 3-1b, J-03, J-04, J-13).
 *
 * Типи — дзеркало `FinalsDtos` core (lane 3-1a, коміт a6fa6e0e); ендпоінти:
 * - GET/PUT `/api/me/journal/gradebooks/{id}/final-formula` — формула журналу; `version` — версія журналу (409
 *   застаріла), `inherit: true` — знову як у коледжі; ADMIN — з причиною; закрита відомість — 409 `FINALS_LOCKED`;
 * - GET `/api/me/journal/gradebooks/{id}/finals` — стан відомості, підсумкова кожного студента з поясненням;
 * - POST `…/close` (`version`): `dryRun` — лише чек-лист; без `confirmWarnings` попередження — 422
 *   `FINALS_CLOSE_NEEDS_CONFIRMATION`, блокер — 422 `FINALS_CLOSE_BLOCKED` (обидва з `checklist`), уже закрито —
 *   409 `GRADEBOOK_ALREADY_CLOSED`;
 * - POST `/api/admin/journal/gradebooks/{id}/reopen` (ADMIN, `reason`, `If-Match: "<version>"`);
 * - будь-який запис у закритий журнал — 409 `FINALS_LOCKED`.
 *
 * Типи й ключі лежать тут (UI.md §6.2: нова область — свій модуль), а не в types.ts.
 */
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api } from './client';
import { isApiError } from './errors';
import { qk } from './queryKeys';
import type { GradeScale, IsoDate, IsoInstant, Nullable, Uuid } from './types';

// ───────────────────────── Формула ─────────────────────────

/**
 * Семестрова частина підсумкової (DEC-24): середнє КП порівну (типово), КП з вагами за номером («КП1 0,4, КП2 0,6»;
 * КП без ваги не рахується) чи середній бал рядка (без КП).
 */
export type FinalPreset = 'KP_AVERAGE' | 'KP_WEIGHTED' | 'GRADES_AVERAGE';
/** Округлення до цілої оцінки: до найближчого (половина — вгору), вниз, вгору. */
export type FinalRounding = 'HALF_UP' | 'FLOOR' | 'CEIL';
/**
 * Семестровий контроль журналу: з навантаження чи заданий у формулі журналу. `EXAM` — семестр важить
 * `1 − examWeight`, іспит — `examWeight`; `CREDIT` — «зар»/«нз»; `NONE` — лише оцінка.
 */
export type FinalControl = 'EXAM' | 'CREDIT' | 'NONE';
/** Де зберігається формула: коледжу (типова, її успадковує журнал без своєї) чи своя журналу. */
export type FinalFormulaScope = 'COLLEGE' | 'GRADEBOOK';

/** Вага КП за його номером у семестрі (лише KP_WEIGHTED; ваги відносні, core їх нормує). */
export interface FinalKpWeightDto {
  number: number;
  weight: number;
}

/** Формула підсумкової (`FinalFormulaDto`). */
export interface FinalFormulaDto {
  scope: FinalFormulaScope;
  preset: FinalPreset;
  kpWeights: FinalKpWeightDto[];
  /** Вага іспиту (лише з контролем EXAM), типово 0,5. */
  examWeight: number;
  rounding: FinalRounding;
  /** Контроль, заданий у своїй формулі журналу; null — з навантаження. */
  controlForm: Nullable<FinalControl>;
  /** Контроль з навантаження журналу (null — для формули коледжу). */
  loadControl: Nullable<FinalControl>;
  /** З яким контролем рахуються підсумкові: `controlForm`, інакше `loadControl`. */
  control: Nullable<FinalControl>;
  /** Закриття закріпило формулу на журналі (відкриття адміністратором знімає). */
  pinned: boolean;
  updatedBy: Nullable<string>;
  updatedAt: Nullable<IsoInstant>;
  /** Версія журналу (для формули коледжу — її рядка): те, що шле PUT. */
  version: number;
}

/** PUT …/final-formula. `inherit: true` — прибрати свою формулу журналу. ADMIN — з `reason`. */
export interface FinalFormulaRequest {
  preset: FinalPreset;
  kpWeights: FinalKpWeightDto[];
  examWeight: number;
  rounding: FinalRounding;
  controlForm: Nullable<FinalControl>;
  inherit?: boolean;
  version: number;
  reason?: Nullable<string>;
}

// ───────────────────────── Підсумкові ─────────────────────────

/** Як вийшла підсумкова: за формулою, вручну з причиною, перескладанням, «на», чи бракує частини формули. */
export type FinalStatus = 'COMPUTED' | 'OVERRIDDEN' | 'RETAKEN' | 'NOT_CERTIFIED' | 'INCOMPLETE';
/** Чому доданок має таке значення: звичайне, «на» (0), замало оцінок у КП, ще нічого. */
export type FinalTermNote = 'NONE' | 'NOT_CERTIFIED' | 'TOO_FEW_GRADES' | 'MISSING';

/**
 * Доданок формули з нормованою вагою: `key` — «KP1», «EXAM», «AVERAGE»; `label` — «КП1», «Іспит», «Середній бал»;
 * `value` null — бракує.
 */
export interface FinalTermDto {
  key: string;
  label: string;
  columnId: Nullable<Uuid>;
  value: Nullable<number>;
  weight: number;
  note: FinalTermNote;
}

export type FinalDebtStatus = 'OPEN' | 'LIQUIDATED';
export type FinalDebtReason = 'UNSATISFACTORY' | 'NOT_CREDITED' | 'NOT_CERTIFIED';

/** Академборг, який відкрила закрита відомість (`DebtRefDto`). */
export interface FinalDebtRefDto {
  id: Uuid;
  status: FinalDebtStatus;
  reason: FinalDebtReason;
  gradeAtClose: Nullable<number>;
  dueDate: Nullable<IsoDate>;
  attempts: number;
  lastAttemptGrade: Nullable<number>;
  liquidatedGrade: Nullable<number>;
  liquidatedOn: Nullable<IsoDate>;
  version: number;
}

/**
 * Підсумкова студента (`FinalValueDto`): `value` у шкалі журналу (null — «на» чи бракує), `display` — що в
 * відомості («5», «зар», «нз», «на»; null — бракує), `computed` — результат формули за ручною, перескладанням чи
 * «на», `exact` — точне середнє, `explanation` — формула словами («КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5 → 5»),
 * `missing` — ключі доданків без значення, `reason` — чому не за формулою, `fallback` — КП немає, узято середній бал.
 */
export interface FinalValueDto {
  studentId: Uuid;
  columnId: Nullable<Uuid>;
  value: Nullable<number>;
  display: Nullable<string>;
  status: FinalStatus;
  passed: Nullable<boolean>;
  computed: Nullable<number>;
  exact: Nullable<number>;
  explanation: Nullable<string>;
  terms: FinalTermDto[];
  missing: string[];
  reason: Nullable<string>;
  fallback: boolean;
  debt: Nullable<FinalDebtRefDto>;
}

/** Стан відомості журналу (`FinalsStateDto`): `version` — версія журналу для закриття й відкриття (`If-Match`). */
export interface FinalsStateDto {
  control: FinalControl;
  scale: GradeScale;
  formula: FinalFormulaDto;
  finalColumnId: Nullable<Uuid>;
  examColumnId: Nullable<Uuid>;
  closed: boolean;
  closedAt: Nullable<IsoInstant>;
  closedBy: Nullable<string>;
  openDebts: number;
  liquidatedDebts: number;
  version: number;
}

/** Студент у відомості (`StudentNameDto`). */
export interface FinalStudentNameDto {
  id: Uuid;
  lastName: string;
  firstName: string;
  middleName: Nullable<string>;
  fullName: string;
  shortName: string;
}

export type FinalsCloseAction = 'CLOSE' | 'REOPEN';

/** Рядок журналу закриттів. */
export interface FinalsCloseLogDto {
  action: FinalsCloseAction;
  at: IsoInstant;
  actor: string;
  reason: Nullable<string>;
  debtsOpened: number;
  debtsWithdrawn: number;
}

/** GET …/finals: стан, підсумкові студентів на дату підсумкової й журнал закриттів. */
export interface FinalsDto {
  state: FinalsStateDto;
  students: FinalStudentNameDto[];
  finals: FinalValueDto[];
  log: FinalsCloseLogDto[];
  revision: number;
}

// ───────────────────────── Закриття ─────────────────────────

/** Вага перевірки: блокер не дає закрити, попередження треба підтвердити (`confirmWarnings`). */
export type FinalsCheckSeverity = 'BLOCKER' | 'WARNING';

/**
 * Перевірка перед закриттям: `FINALS_MISSING` (блокер), `UNFILLED_PAIRS`, `PAIRS_AHEAD`, `OVERRIDES`, `DEBTS`
 * (попередження); `detail` — речення для людини.
 */
export interface FinalsCheckDto {
  code: string;
  severity: FinalsCheckSeverity;
  count: number;
  detail: string;
  studentIds: Uuid[];
  columnIds: Uuid[];
}

export interface FinalsCloseRequest {
  version: number;
  dryRun?: boolean;
  confirmWarnings?: boolean;
  reason?: Nullable<string>;
}

/** Що закриття зробило (або зробило б: `closed: false` для `dryRun`). */
export interface FinalsCloseResultDto {
  closed: boolean;
  checklist: FinalsCheckDto[];
  debtsOpened: number;
  debtsWithdrawn: number;
  closedAt: Nullable<IsoInstant>;
  closedBy: Nullable<string>;
  revision: number;
  version: number;
}

export interface FinalsReopenRequest {
  reason: string;
}

export interface FinalsReopenResultDto {
  closed: boolean;
  revision: number;
  version: number;
}

/** Коди відповідей закриття й запису (`FinalsProblems`, `JournalProblems` у core). */
export const FINALS_LOCKED = 'FINALS_LOCKED';
export const FINALS_CLOSE_BLOCKED = 'FINALS_CLOSE_BLOCKED';
export const FINALS_CLOSE_NEEDS_CONFIRMATION = 'FINALS_CLOSE_NEEDS_CONFIRMATION';
export const GRADEBOOK_ALREADY_CLOSED = 'GRADEBOOK_ALREADY_CLOSED';
export const GRADEBOOK_NOT_CLOSED = 'GRADEBOOK_NOT_CLOSED';

// ───────────────────────── Ключі й запити ─────────────────────────

export const finalsKeys = {
  finals: (gradebookId: Uuid) => ['gradebook', 'finals', gradebookId] as const,
  checklist: (gradebookId: Uuid, version: number) => ['gradebook', 'finals-checklist', gradebookId, version] as const,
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

/**
 * Чек-лист «Закрити відомість»: POST …/close з `dryRun` (нічого не змінює). Свіжий щоразу, як відкривається
 * діалог: без кешу між відкриттями.
 */
export function useFinalsChecklist(gradebookId: Uuid, version: number, enabled: boolean) {
  return useQuery({
    queryKey: finalsKeys.checklist(gradebookId, version),
    queryFn: () => api.post<FinalsCloseResultDto>(`${base(gradebookId)}/close`, { version, dryRun: true } satisfies FinalsCloseRequest),
    enabled,
    gcTime: 0,
    staleTime: 0,
  });
}

/** Підсумкові застаріли (запис клітинки, жива зміна, нова формула, закриття). */
export function invalidateFinals(queryClient: QueryClient, gradebookId: Uuid): void {
  void queryClient.invalidateQueries({ queryKey: finalsKeys.finals(gradebookId) });
}

/** Журнал і все, що з нього рахується, — після закриття, відкриття чи нової формули. */
function invalidateAll(queryClient: QueryClient, gradebookId: Uuid): void {
  invalidateFinals(queryClient, gradebookId);
  void queryClient.invalidateQueries({ queryKey: qk.gradebook.detail(gradebookId) });
  void queryClient.invalidateQueries({ queryKey: ['gradebook', 'history', gradebookId] });
  void queryClient.invalidateQueries({ queryKey: ['gradebook', 'list'] });
}

/** Нова формула; 409 — журнал щойно змінився (підсумкові перечитуються з новою версією). */
export function useSaveFinalFormula(gradebookId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: FinalFormulaRequest) => api.put<FinalFormulaDto>(`${base(gradebookId)}/final-formula`, body),
    onSuccess: () => invalidateAll(queryClient, gradebookId),
    onError: () => invalidateFinals(queryClient, gradebookId),
  });
}

/** Закрити відомість (попередження чек-листа людина вже бачила — `confirmWarnings`). */
export function useCloseFinals(gradebookId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { version: number; reason?: Nullable<string> }) =>
      api.post<FinalsCloseResultDto>(`${base(gradebookId)}/close`, { ...body, confirmWarnings: true } satisfies FinalsCloseRequest),
    onSuccess: () => invalidateAll(queryClient, gradebookId),
    onError: () => invalidateFinals(queryClient, gradebookId),
  });
}

/** Відкрити відомість знову (ADMIN, з причиною; версія журналу — в `If-Match`). */
export function useReopenFinals(gradebookId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ version, reason }: { version: number; reason: string }) =>
      api.post<FinalsReopenResultDto>(`/admin/journal/gradebooks/${gradebookId}/reopen`, { reason } satisfies FinalsReopenRequest, {
        headers: { 'If-Match': `"${version}"` },
      }),
    onSuccess: () => invalidateAll(queryClient, gradebookId),
    onError: () => invalidateFinals(queryClient, gradebookId),
  });
}

/** Відомість закрито — текст для людини, коли сервер відмовив у записі. */
export const FINALS_LOCKED_MESSAGE = 'Відомість закрито: зміни не збережено. Відкрити її знову може адміністратор.';

/** Помилка — це відмова закритого журналу (409 `FINALS_LOCKED`). */
export const isFinalsLocked = (error: unknown): boolean => isApiError(error) && error.code === FINALS_LOCKED;
