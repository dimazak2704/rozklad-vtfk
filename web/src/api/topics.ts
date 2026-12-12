/**
 * План тем журналу (J-02, ROADMAP 2-1a/2-1c): теми з розділами, видом занять і годинами, вставка з тематичного
 * плану й копія тем програми з попереднім переглядом, підказки тем для пар без теми («привиди») і їх прийняття.
 *
 * Ендпоінти — `/api/me/journal/gradebooks/{id}/topic-plan[/paste|/import-program]` і `…/topic-suggestions[/accept]`
 * (контракт — docs/CHANGELOG-CONTRACTS.md «Diploma wave 2», `TopicPlanDtos` у core). Кожен запис несе версію плану
 * (`topic_plan_version`); застаріла → 409. ADMIN пише з `reason` (`writeNeedsReason`), інакше 400 на `reason`.
 * Типи області живуть тут, а не в types.ts (ROADMAP §4.1.4).
 */
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api } from './client';
import { qk } from './queryKeys';
import type { IsoDate, IsoInstant, Nullable, Uuid } from './types';

// ───────────────────────── Типи ─────────────────────────

/** Вид занять теми (`TopicKind` у core). Пара MIXED бере тему будь-якого виду. */
export type TopicKind = 'LECTURE' | 'PRACTICE' | 'LAB' | 'SEMINAR' | 'OTHER';

/** Звідки тема: склав викладач, вставив з тексту, скопіював з програми. */
export type TopicSource = 'MANUAL' | 'PASTE' | 'PROGRAM';

/** Як нові теми стають у план: замість нього чи після останньої теми. */
export type TopicImportMode = 'REPLACE' | 'APPEND';

/** Тема плану. `pairs` — скільки пар займає (`ceil(hours / hoursPerPair)`), `coveredPairs` — скільки вже пройдено. */
export interface TopicItemDto {
  id: Uuid;
  position: number;
  section: Nullable<string>;
  title: string;
  kind: TopicKind;
  hours: number;
  source: TopicSource;
  pairs: number;
  coveredPairs: number;
}

/** «Пройдено coveredTopics з topics тем · відставання lagPairs пар». */
export interface TopicProgressDto {
  topics: number;
  coveredTopics: number;
  plannedHours: number;
  coveredHours: number;
  /** Пари до сьогодні без теми, хоча план мав для них тему. */
  lagPairs: number;
}

/** Теми програми дисципліни, які можна скопіювати в план (null — програму з темами ще не імпортовано). */
export interface ProgramTopicsDto {
  topics: number;
  hours: number;
  importedAt: Nullable<IsoInstant>;
}

/** GET …/topic-plan. `editable` — я веду план (власник; ADMIN — з причиною). */
export interface TopicPlanDto {
  gradebookId: Uuid;
  version: number;
  editable: boolean;
  writeNeedsReason: boolean;
  hoursPerPair: number;
  items: TopicItemDto[];
  progress: TopicProgressDto;
  program: Nullable<ProgramTopicsDto>;
}

/** Тема в PUT …/topic-plan: з `id` теми цього плану (пари лишаються привʼязаними) або без нього (нова). */
export interface TopicItemRequest {
  id?: Nullable<Uuid>;
  section?: Nullable<string>;
  title: string;
  kind: TopicKind;
  hours: number;
}

/** PUT …/topic-plan: увесь план по порядку; теми, яких немає в списку, видаляються. */
export interface TopicPlanRequest {
  version: number;
  items: TopicItemRequest[];
  reason?: Nullable<string>;
}

/** POST …/topic-plan/paste?dryRun: текст із тематичного плану; `mode` типово APPEND. */
export interface TopicPasteRequest {
  version: number;
  text: string;
  mode?: TopicImportMode;
  reason?: Nullable<string>;
}

/** POST …/topic-plan/import-program?dryRun: теми програми дисципліни; `mode` типово REPLACE. */
export interface ProgramCopyRequest {
  version: number;
  mode?: TopicImportMode;
  reason?: Nullable<string>;
}

/** Тема, яку додасть вставка чи копія програми (`line` — рядок вставленого тексту, 0 — тема програми). */
export interface TopicRowDto {
  line: number;
  section: Nullable<string>;
  title: string;
  kind: TopicKind;
  hours: number;
  /** Годин у рядку не знайшли: поставили типові (одна пара). */
  hoursGuessed: boolean;
}

export interface TopicWarningDto {
  line: number;
  message: string;
}

/** Відповідь вставки чи копії програми; `plan` — збережений план (null для попереднього перегляду). */
export interface TopicImportResultDto {
  applied: boolean;
  mode: TopicImportMode;
  rows: TopicRowDto[];
  warnings: TopicWarningDto[];
  plan: Nullable<TopicPlanDto>;
}

/** Пара без теми й тема плану, яку вона має отримати («тема-привид»). `topic` — текст після прийняття. */
export interface TopicSuggestionDto {
  columnId: Uuid;
  date: IsoDate;
  pair: number;
  /** 0 — уся група. */
  subgroup: number;
  planItemId: Uuid;
  part: number;
  parts: number;
  title: string;
  topic: string;
}

/** GET …/topic-suggestions: усі пари семестру без теми, для яких план має тему (і майбутні). */
export interface TopicSuggestionsDto {
  gradebookId: Uuid;
  planVersion: number;
  today: IsoDate;
  editable: boolean;
  suggestions: TopicSuggestionDto[];
  progress: TopicProgressDto;
}

/** POST …/topic-suggestions/accept: перелічені пари або всі до `until` включно (`until: today` — «до сьогодні»). */
export interface AcceptSuggestionsRequest {
  version: number;
  columnIds?: Uuid[];
  until?: IsoDate;
  reason?: Nullable<string>;
}

export interface AcceptedLogDto {
  columnId: Uuid;
  topic: string;
  planItemId: Uuid;
  version: number;
}

/** Що записало прийняття: по запису на пару; `revision` — нова ревізія журналу. */
export interface AcceptResultDto {
  accepted: number;
  logs: AcceptedLogDto[];
  revision: number;
}

export { TOPIC_LIMITS } from './topics-limits';

// ───────────────────────── Ключі ─────────────────────────

export const topicsKeys = {
  all: ['topics'] as const,
  plan: (gradebookId: Uuid) => ['topics', 'plan', gradebookId] as const,
  suggestions: (gradebookId: Uuid) => ['topics', 'suggestions', gradebookId] as const,
};

const planPath = (id: Uuid) => `/me/journal/gradebooks/${id}/topic-plan`;
const suggestionsPath = (id: Uuid) => `/me/journal/gradebooks/${id}/topic-suggestions`;

/** План і підказки рахуються з одного й того самого: після будь-якої зміни плану перечитуються обидва. */
function invalidateTopics(queryClient: QueryClient, gradebookId: Uuid): void {
  void queryClient.invalidateQueries({ queryKey: topicsKeys.plan(gradebookId) });
  void queryClient.invalidateQueries({ queryKey: topicsKeys.suggestions(gradebookId) });
}

// ───────────────────────── Запити ─────────────────────────

export function useTopicPlan(gradebookId: Uuid | null | undefined) {
  return useQuery({
    queryKey: topicsKeys.plan(gradebookId ?? ''),
    queryFn: ({ signal }) => api.get<TopicPlanDto>(planPath(gradebookId as Uuid), undefined, { signal }),
    enabled: Boolean(gradebookId),
  });
}

export function useTopicSuggestions(gradebookId: Uuid | null | undefined, enabled = true) {
  return useQuery({
    queryKey: topicsKeys.suggestions(gradebookId ?? ''),
    queryFn: ({ signal }) => api.get<TopicSuggestionsDto>(suggestionsPath(gradebookId as Uuid), undefined, { signal }),
    enabled: Boolean(gradebookId) && enabled,
  });
}

/**
 * Увесь план одним PUT з версією. Відповідь (новий план) стає в кеш одразу; підказки перечитуються. 409 — план
 * щойно змінив хтось інший: план перечитується, а чернетку сторінка лишає людині.
 */
export function useSaveTopicPlan(gradebookId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: TopicPlanRequest) => api.put<TopicPlanDto>(planPath(gradebookId), body),
    onSuccess: (plan) => {
      queryClient.setQueryData(topicsKeys.plan(gradebookId), plan);
      void queryClient.invalidateQueries({ queryKey: topicsKeys.suggestions(gradebookId) });
    },
    onError: () => invalidateTopics(queryClient, gradebookId),
  });
}

export type TopicImportSource = 'paste' | 'program';

export type TopicImportVariables =
  | { source: 'paste'; dryRun: boolean; body: TopicPasteRequest }
  | { source: 'program'; dryRun: boolean; body: ProgramCopyRequest };

/**
 * Вставка з тематичного плану чи копія тем програми: `dryRun` — лише показати, що додасться (нічого не
 * змінює), інакше — записати. Після запису план з відповіді стає в кеш, підказки перечитуються.
 */
export function useImportTopics(gradebookId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ source, dryRun, body }: TopicImportVariables) =>
      api.post<TopicImportResultDto>(`${planPath(gradebookId)}/${source === 'paste' ? 'paste' : 'import-program'}`, body, {
        query: { dryRun },
      }),
    onSuccess: (result) => {
      if (!result.applied) return;
      if (result.plan) queryClient.setQueryData(topicsKeys.plan(gradebookId), result.plan);
      invalidateTopics(queryClient, gradebookId);
    },
    onError: (_error, variables) => {
      if (!variables.dryRun) invalidateTopics(queryClient, gradebookId);
    },
  });
}

/**
 * Прийняти підказки: перелічені пари або всі до дати. Записи про пари змінюються — журнал (теми в шапках
 * стовпців) і підказки перечитуються. 409 — план змінився: теж перечитати, щоб людина бачила свіжі підказки.
 */
export function useAcceptSuggestions(gradebookId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: AcceptSuggestionsRequest) => api.post<AcceptResultDto>(`${suggestionsPath(gradebookId)}/accept`, body),
    onSettled: () => {
      invalidateTopics(queryClient, gradebookId);
      void queryClient.invalidateQueries({ queryKey: qk.gradebook.detail(gradebookId) });
    },
  });
}

/** Перечитати підказки (журнал змінився деінде: тема пари, нова пара, інша вкладка). */
export function invalidateTopicSuggestions(queryClient: QueryClient, gradebookId: Uuid): void {
  void queryClient.invalidateQueries({ queryKey: topicsKeys.suggestions(gradebookId) });
  void queryClient.invalidateQueries({ queryKey: topicsKeys.plan(gradebookId) });
}
