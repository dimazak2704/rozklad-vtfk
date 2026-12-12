/**
 * Стан підсумкових мока (lane 3-1b): формула журналу, типова формула коледжу й закриття відомості. Окремо від
 * handlers/gradebook.ts і handlers/finals.ts, бо обидва його читають: журнал відмовляє в записі закритої відомості
 * (409 `FINALS_LOCKED`), а підсумкові її закривають і відкривають.
 */
import type { FinalCollegeFormulaDto, FinalPreset, FinalRounding, FinalsClosedDto } from '@/api/finals';
import type { Uuid } from '@/api/types';
import { createMockStore } from './store';

/** Своя формула журналу (`final_formula`, scope GRADEBOOK). */
export interface StoredFinalFormula {
  preset: FinalPreset;
  rounding: FinalRounding;
  weights: Record<Uuid, number>;
  semesterWeight: number | null;
  examWeight: number | null;
  creditThreshold: number | null;
  updatedAt: string;
  updatedBy: string;
}

export interface StoredFinals {
  /** null — рахується за типовою формулою коледжу. */
  formula: StoredFinalFormula | null;
  /** Версія формули журналу (росте з кожним PUT, і з «Як у коледжі» теж). */
  formulaVersion: number;
  closed: FinalsClosedDto | null;
}

/** Типова формула коледжу (DEC-24): середнє КП, до найближчого. */
export function defaultCollegeFormula(): FinalCollegeFormulaDto {
  return { preset: 'KP_AVERAGE', rounding: 'HALF_UP', semesterWeight: null, examWeight: null, creditThreshold: null, version: 0 };
}

const finalsStore = createMockStore<Map<Uuid, StoredFinals>>(() => new Map());
const collegeStore = createMockStore<FinalCollegeFormulaDto>(defaultCollegeFormula);

/** Стан підсумкових журналу (створюється з першим зверненням; `seed` — початкова формула демо). */
export function finalsOf(gradebookId: Uuid, seed: () => StoredFinalFormula | null = () => null): StoredFinals {
  const map = finalsStore.get();
  let found = map.get(gradebookId);
  if (!found) {
    found = { formula: seed(), formulaVersion: 0, closed: null };
    map.set(gradebookId, found);
  }
  return found;
}

export const collegeFormula = (): FinalCollegeFormulaDto => collegeStore.get();

/** Відомість закрито: запис у журнал — 409 `FINALS_LOCKED`. */
export function isGradebookClosed(gradebookId: Uuid): boolean {
  return finalsStore.get().get(gradebookId)?.closed != null;
}

/** Для тестів: закрити чи відкрити відомість без запиту. */
export function setMockFinalsClosed(gradebookId: Uuid, closed: FinalsClosedDto | null): void {
  finalsOf(gradebookId).closed = closed;
}
