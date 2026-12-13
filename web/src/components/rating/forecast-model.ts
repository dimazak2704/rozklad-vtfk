/**
 * Pure helpers of «Мій рейтинг» (S-08) and the extra-points claims (R-03): number formatting, the sentences the
 * page says instead of bare numbers, the what-if request, the grade steppers and the claim form's checks.
 * The maths stays on the server (`/student/me/rating/simulate`); nothing here adds scores up.
 */
import { isApiError } from '@/api/errors';
import {
  CLAIM_LIMITS,
  EVIDENCE_TYPES,
  type ClaimStatus,
  type DisciplineForecast,
  type ForecastDto,
  type GradeChange,
  type PathDto,
  type RatingExclusion,
  type SimulationRequest,
} from '@/api/rating';
import type { GradeScale, Uuid } from '@/api/types';
import type { StatusKind } from '@/components/ui';
import { STUDENT_EXCLUSION_LABEL } from './labels';

// ───────────────────────── Numbers ─────────────────────────

/** «72,40»: a score with the scheme's decimals (HALF_UP, like the lists), Ukrainian comma. */
export function formatScore(value: number, decimals = 2): string {
  const factor = 10 ** decimals;
  const rounded = Math.round((value + Number.EPSILON) * factor) / factor;
  return rounded.toFixed(decimals).replace('.', ',');
}

/** «1,5», «10», «0,25»: points without trailing zeros. */
export function formatPoints(value: number): string {
  const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
  return String(rounded).replace('.', ',');
}

/** «бал / бали / балів», and «бала» for a fraction (2,5 бала). */
export function pointsWord(value: number): string {
  if (!Number.isInteger(Math.round(value * 100) / 100)) return 'бала';
  const n = Math.abs(Math.round(value)) % 100;
  if (n >= 11 && n <= 14) return 'балів';
  const last = n % 10;
  if (last === 1) return 'бал';
  if (last >= 2 && last <= 4) return 'бали';
  return 'балів';
}

export const withPoints = (value: number) => `${formatPoints(value)} ${pointsWord(value)}`;

// ───────────────────────── Steppers ─────────────────────────

/** A hundred-point grade moves by 5 (one tap is a visible change), others by one grade. */
export function gradeStep(scale: GradeScale): number {
  return scale === 'HUNDRED' ? 5 : 1;
}

/** What the stepper shows for a discipline when nothing is tried. */
export function baseGrade(discipline: DisciplineForecast): number | null {
  return discipline.kind === 'GRADE' ? discipline.grade : null;
}

/** Credits («зар», «нз») have no grade to try. */
export function canTry(discipline: DisciplineForecast): boolean {
  return discipline.kind !== 'CREDITED' && discipline.kind !== 'NOT_CREDITED';
}

/**
 * The next grade after a tap. From «на» or nothing yet the first «+» gives the lowest grade of the scale, so the
 * student sees the discipline enter the average; «−» at the bottom stays there.
 */
export function nudgeGrade(discipline: DisciplineForecast, current: number | null, direction: 1 | -1): number {
  const step = gradeStep(discipline.scale);
  if (current === null) return discipline.scaleMin;
  const next = current + direction * step;
  // a hundred-point grade snaps to the step grid (73 → 75, not 78)
  const snapped = step > 1 ? (direction > 0 ? Math.floor(next / step) * step : Math.ceil(next / step) * step) : next;
  return Math.min(discipline.scaleMax, Math.max(discipline.scaleMin, snapped));
}

/** «5», «на», «зар», «нз», «—». */
export function gradeText(discipline: DisciplineForecast): string {
  switch (discipline.kind) {
    case 'GRADE':
      return discipline.grade === null ? '—' : String(discipline.grade);
    case 'NOT_CERTIFIED':
      return 'на';
    case 'CREDITED':
      return 'зар';
    case 'NOT_CREDITED':
      return 'нз';
    case 'MISSING':
      return '—';
  }
}

const SCALE_SHORT: Record<GradeScale, string> = { FIVE: '', TWELVE: ' з 12', HUNDRED: ' зі 100' };

/** The caption under a discipline: where the forecast comes from and what it weighs. */
export function disciplineCaption(discipline: DisciplineForecast): string {
  const source =
    discipline.source === 'CONTROL_PERIODS'
      ? 'за КП'
      : discipline.source === 'AVERAGE'
        ? 'за поточними'
        : discipline.source === 'SIMULATED'
          ? 'ваш варіант'
          : 'оцінок ще немає';
  const weight = discipline.coefficient === 1 ? null : `коеф. ${formatPoints(discipline.coefficient)}`;
  const scale = discipline.kind === 'GRADE' && discipline.scale !== 'FIVE' ? `оцінка${SCALE_SHORT[discipline.scale]}` : null;
  return [source, scale, weight].filter(Boolean).join(' · ');
}

// ───────────────────────── What-if request ─────────────────────────

export interface WhatIf {
  /** Tried grades by gradebook. */
  grades: ReadonlyMap<Uuid, number>;
  /** Tried extra points; `null` = the approved ones. */
  extraPoints: number | null;
  /** The score to reach; `null` = no path. */
  target: number | null;
}

export const NO_TRIES: WhatIf = { grades: new Map(), extraPoints: null, target: null };

/** Tried grades that differ from the forecast (equal ones are dropped, so «back to 4» is no try at all). */
export function effectiveTries(forecast: ForecastDto, tries: WhatIf): GradeChange[] {
  const out: GradeChange[] = [];
  for (const discipline of forecast.disciplines) {
    const tried = tries.grades.get(discipline.gradebookId);
    if (tried === undefined || tried === baseGrade(discipline)) continue;
    out.push({ gradebookId: discipline.gradebookId, grade: tried });
  }
  return out;
}

export function hasTries(forecast: ForecastDto, tries: WhatIf): boolean {
  return effectiveTries(forecast, tries).length > 0 || (tries.extraPoints !== null && tries.extraPoints !== forecast.extras.approved);
}

/** The simulate body, or `null` when there is nothing to ask the server (no tries and no target). */
export function simulationRequest(forecast: ForecastDto, tries: WhatIf): SimulationRequest | null {
  const grades = effectiveTries(forecast, tries);
  const extra = tries.extraPoints !== null && tries.extraPoints !== forecast.extras.approved ? tries.extraPoints : null;
  if (grades.length === 0 && extra === null && tries.target === null) return null;
  const request: SimulationRequest = { semesterId: forecast.semester.id, grades };
  if (extra !== null) request.extraPoints = extra;
  if (tries.target !== null) request.target = tries.target;
  return request;
}

// ───────────────────────── Target ─────────────────────────

const TARGET_KEY = 'rozklad.rating.target';

/**
 * The student's own target while there is no official scholarship line (4-1a adds it): 80 % of the cap by
 * default, remembered on this device.
 */
export function defaultTarget(totalCap: number): number {
  return Math.round(totalCap * 0.8);
}

export function readTarget(totalCap: number, storage: Storage | null = safeLocalStorage()): number {
  const raw = storage?.getItem(TARGET_KEY);
  const value = raw === null || raw === undefined ? Number.NaN : Number(raw);
  return Number.isFinite(value) && value > 0 && value <= totalCap ? value : defaultTarget(totalCap);
}

export function writeTarget(value: number, storage: Storage | null = safeLocalStorage()): void {
  try {
    storage?.setItem(TARGET_KEY, String(value));
  } catch {
    // сховище переповнене або вимкнене: ціль просто не запамʼятається
  }
}

function safeLocalStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

// ───────────────────────── Sentences ─────────────────────────

/** «Зараз ви не потрапляєте до рейтингу: у вас є «на».» — `null` when admitted. */
export function exclusionSentence(exclusions: readonly RatingExclusion[]): string | null {
  if (exclusions.length === 0) return null;
  return `Зараз ви не потрапляєте до рейтингу: ${exclusions.map((e) => STUDENT_EXCLUSION_LABEL[e]).join(', ')}.`;
}

/** «До цілі 80 бракує 7,6 бала.» / «Ви вище цілі 80 на 2,4 бала.» */
export function targetSentence(total: number, target: number, decimals = 2): string {
  const gap = Math.round((target - total) * 10 ** decimals) / 10 ** decimals;
  if (gap > 0) return `До цілі ${formatPoints(target)} бракує ${withPoints(gap)}.`;
  if (gap === 0) return `Рівно на цілі ${formatPoints(target)}.`;
  return `Ви вище цілі ${formatPoints(target)} на ${withPoints(-gap)}.`;
}

/** What the shortest path says above its steps. */
export function pathSentence(path: PathDto): string {
  if (path.blockers.length > 0) {
    return `Оцінками цього не виправити: ${path.blockers.map((e) => STUDENT_EXCLUSION_LABEL[e]).join(', ')}.`;
  }
  if (path.steps.length === 0) return path.reachable ? 'Ціль досягнута: підтягувати нічого не треба.' : 'Навіть найвищі оцінки не дотягують до цієї цілі.';
  const count = path.steps.length;
  const word = count === 1 ? 'дисципліну' : count < 5 ? 'дисципліни' : 'дисциплін';
  if (!path.reachable) return `Навіть після цього буде ${formatScore(path.total)} — до цілі не вистачить.`;
  return `Досить підтягнути ${count} ${word} — і буде ${formatScore(path.total)}.`;
}

// ───────────────────────── Claims ─────────────────────────

export const CLAIM_STATUS: Record<ClaimStatus, { label: string; kind: StatusKind }> = {
  SUBMITTED: { label: 'На розгляді', kind: 'pending' },
  APPROVED: { label: 'Погоджено', kind: 'done' },
  REJECTED: { label: 'Відхилено', kind: 'rejected' },
};

/** «2,4 МБ», «830 КБ». */
export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${formatPoints(Math.round((bytes / (1024 * 1024)) * 10) / 10)} МБ`;
  return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
}

/** The client's check before the upload (core checks again from the bytes). */
export function evidenceProblem(file: File): string | null {
  if (file.size > CLAIM_LIMITS.evidenceBytes) return `Файл ${formatBytes(file.size)} завеликий: доказ має бути до 5 МБ.`;
  if (file.size === 0) return 'Файл порожній. Оберіть інший.';
  if (!(EVIDENCE_TYPES as readonly string[]).includes(file.type)) return 'Додайте фото (JPEG чи PNG) або PDF.';
  return null;
}

export const isImage = (contentType: string) => contentType === 'image/jpeg' || contentType === 'image/png';

export type ClaimField = 'typeId' | 'title' | 'achievedOn' | 'evidence';

/**
 * A failed submit spread over the wizard: field errors (400) and the business rules on the field they are about;
 * anything else is one sentence for the whole form.
 */
export function claimErrors(error: unknown): { fields: Partial<Record<ClaimField, string>>; form: string | null } {
  if (!isApiError(error)) return { fields: {}, form: 'Заявку не надіслано. Спробуйте ще раз.' };
  const fields: Partial<Record<ClaimField, string>> = {};
  for (const [field, message] of Object.entries(error.fieldErrors())) {
    if (field === 'typeId' || field === 'title' || field === 'achievedOn' || field === 'evidence') fields[field] = message;
  }
  if (error.code === 'RATING_EVIDENCE_TOO_LARGE' || error.code === 'RATING_EVIDENCE_UNSUPPORTED') fields.evidence = error.message;
  if (error.code === 'RATING_CLAIM_DEADLINE_PASSED' || error.code === 'RATING_CLAIM_OUTSIDE_SEMESTER') fields.achievedOn = error.message;
  if (error.status === 413 && !fields.evidence) fields.evidence = 'Доказ має бути не більшим за 5 МБ.';
  const form = Object.keys(fields).length > 0 ? null : error.message;
  return { fields, form };
}
