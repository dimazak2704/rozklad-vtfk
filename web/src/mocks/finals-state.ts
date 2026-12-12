/**
 * Стан підсумкових мока (lane 3-1b, контракт 3-1a): своя формула журналу, типова формула коледжу, закриття відомості
 * з журналом закриттів і версія журналу. Окремо від handlers/gradebook.ts і handlers/finals.ts, бо обидва його
 * читають: журнал відмовляє в записі закритої відомості (409 `FINALS_LOCKED`), а підсумкові її закривають і
 * відкривають.
 */
import type { FinalControl, FinalPreset, FinalRounding, FinalsCloseLogDto } from '@/api/finals';
import type { Uuid } from '@/api/types';
import { createMockStore } from './store';

/** Формула (`FinalFormula` у core): ваги КП — за номером. */
export interface StoredFinalFormula {
  preset: FinalPreset;
  kpWeights: Record<number, number>;
  examWeight: number;
  rounding: FinalRounding;
  /** Лише своя формула журналу: заданий контроль (null — з навантаження). */
  controlForm: FinalControl | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface StoredFinals {
  /** null — рахується за типовою формулою коледжу. */
  own: StoredFinalFormula | null;
  /** Версія журналу для формули, закриття й відкриття (росте з кожною їх зміною). */
  version: number;
  closed: { at: string; by: string } | null;
  log: FinalsCloseLogDto[];
}

/** Типова формула коледжу (DEC-24): середнє КП, до найближчого, з іспитом — 0,5 + 0,5. */
export function defaultCollegeFormula(): StoredFinalFormula & { version: number } {
  return { preset: 'KP_AVERAGE', kpWeights: {}, examWeight: 0.5, rounding: 'HALF_UP', controlForm: null, updatedAt: null, updatedBy: null, version: 0 };
}

const finalsStore = createMockStore<Map<Uuid, StoredFinals>>(() => new Map());
const collegeStore = createMockStore(defaultCollegeFormula);

/** Стан підсумкових журналу (створюється з першим зверненням). */
export function finalsOf(gradebookId: Uuid): StoredFinals {
  const map = finalsStore.get();
  let found = map.get(gradebookId);
  if (!found) {
    found = { own: null, version: 0, closed: null, log: [] };
    map.set(gradebookId, found);
  }
  return found;
}

export const collegeFormula = () => collegeStore.get();

/** Відомість закрито: запис у журнал — 409 `FINALS_LOCKED`. */
export function isGradebookClosed(gradebookId: Uuid): boolean {
  return finalsStore.get().get(gradebookId)?.closed != null;
}

/** Для тестів: закрити чи відкрити відомість без запиту. */
export function setMockFinalsClosed(gradebookId: Uuid, closed: { at: string; by: string } | null): void {
  finalsOf(gradebookId).closed = closed;
}
