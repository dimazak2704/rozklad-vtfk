/**
 * «Стан журналів» (ROADMAP J-10, lane 3-4b): звірка «план → розклад → журнал» за семестр із core
 * (`reports/internal/reconciliation/JournalHealth.java`). `GET /api/me/reports/reconciliation` — мої журнали (власні,
 * заміни, кураторські), `GET /api/admin/reports/reconciliation` — увесь коледж або одна група.
 *
 * План і «вичитано» — з обліку годин (ті самі числа, що в «Обліку годин» і «Моєму табелі»); «проведено в журналі»
 * рахується за правилом обліку, тож коли стовпці журналу збігаються з розкладом, `journal.heldHours === ledger.fact`.
 * Одна дія виправляє одну проблему: відмітити пару, відкрити стовпець без пари, синхронізувати, створити журнали.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { AccountingStatus, DisciplineRef, GradebookRole, GroupRef, IsoDate, Uuid } from './types';

export type JournalHealthIssue = 'EMPTY_PAIRS' | 'ORPHANED_COLUMNS' | 'OUT_OF_SYNC' | 'TOPIC_LAG' | 'BEHIND_PLAN' | 'NO_GRADEBOOK';

export interface JournalHealthLedgerDto {
  plan: number;
  fact: number;
  forecast: number;
  status: AccountingStatus;
  hoursBehind: number;
}

/** Минула пара без жодного запису. `mine` — я її веду, тож її відкриває перекличка. */
export interface JournalHealthEmptyPairDto {
  columnId: Uuid;
  date: IsoDate;
  pair: number;
  subgroup: number;
  mine: boolean;
}

/** Стовпець, пару якого скасували чи перенесли, але в ньому є записи. */
export interface JournalHealthOrphanDto {
  columnId: Uuid;
  date: IsoDate;
  pair: number;
  subgroup: number;
  entries: number;
}

export interface JournalHealthJournalDto {
  /** Минулі пари × годин у парі за правилом обліку (підгрупа з найбільшою кількістю пар). */
  heldHours: number;
  heldPairs: number;
  markedPairs: number;
  emptyCount: number;
  /** Останні 30 (найновіші першими); `emptyCount` — усі. */
  emptyPairs: JournalHealthEmptyPairDto[];
  orphanCount: number;
  orphans: JournalHealthOrphanDto[];
  /** `OWN_PAIRS` — я заміняю: рахуються лише мої пари, плану й тем немає. */
  scope: 'GRADEBOOK' | 'OWN_PAIRS';
}

export interface JournalHealthTopicsDto {
  topics: number;
  coveredTopics: number;
  plannedHours: number;
  coveredHours: number;
  lagPairs: number;
}

export interface JournalHealthRowDto {
  /** `null` — дисципліна є в навантаженні, а журналу ще немає (лише в адміністратора). */
  gradebookId: Uuid | null;
  group: GroupRef;
  discipline: DisciplineRef;
  /** Моя роль; `null` — погляд адміністратора на коледж. */
  role: GradebookRole | null;
  ledger: JournalHealthLedgerDto | null;
  journal: JournalHealthJournalDto;
  topics: JournalHealthTopicsDto | null;
  issues: JournalHealthIssue[];
}

export interface JournalHealthTotalsDto {
  rows: number;
  rowsWithIssues: number;
  emptyPairs: number;
  orphanColumns: number;
  outOfSync: number;
  topicLagPairs: number;
  behindPlan: number;
}

export interface JournalHealthDto {
  semester: { id: Uuid; name: string; startsOn: IsoDate; endsOn: IsoDate };
  /** День, на який вирішено «минула пара» (Київ); пара сьогодні — після свого дзвінка. */
  today: IsoDate;
  hoursPerPair: number;
  totals: JournalHealthTotalsDto;
  /** Спершу рядки з проблемами, далі за групою й дисципліною. */
  rows: JournalHealthRowDto[];
}

export type JournalHealthScope = 'me' | 'admin';

export const journalHealthKeys = {
  all: ['journal-health'] as const,
  scope: (scope: JournalHealthScope, semesterId: Uuid | null) => ['journal-health', scope, semesterId ?? 'current'] as const,
};

export const JOURNAL_HEALTH_PATH: Record<JournalHealthScope, string> = {
  me: '/me/reports/reconciliation',
  admin: '/admin/reports/reconciliation',
};

export function useJournalHealth(scope: JournalHealthScope, semesterId: Uuid | null = null) {
  return useQuery({
    queryKey: journalHealthKeys.scope(scope, semesterId),
    queryFn: ({ signal }) => api.get<JournalHealthDto>(JOURNAL_HEALTH_PATH[scope], { semesterId: semesterId ?? undefined }, { signal }),
    staleTime: 30_000,
  });
}

/** Підсумок синхронізації стовпців (`SyncSummary` у core). */
export interface JournalSyncSummaryDto {
  groups: number;
  gradebooksCreated: number;
  inserted: number;
  relinked: number;
  moved: number;
  orphaned: number;
  deleted: number;
}

/** Адміністратор: «Синхронізувати» стовпці журналу з розкладом (`POST /admin/journal/gradebooks/{id}/sync`). */
export function useSyncGradebook() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (gradebookId: Uuid) => api.post<JournalSyncSummaryDto>(`/admin/journal/gradebooks/${gradebookId}/sync`),
    onSettled: () => client.invalidateQueries({ queryKey: journalHealthKeys.all }),
  });
}

/** Адміністратор: «Створити журнали» семестру з навантаження (`POST /admin/journal/semesters/{id}/gradebooks`). */
export function useCreateGradebooks() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (semesterId: Uuid) =>
      api.post<{ semesterId: Uuid; gradebooks: number; sync: JournalSyncSummaryDto }>(`/admin/journal/semesters/${semesterId}/gradebooks`),
    onSettled: () => client.invalidateQueries({ queryKey: journalHealthKeys.all }),
  });
}
