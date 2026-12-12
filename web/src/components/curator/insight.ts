/**
 * Чисті функції другої частини «Моєї групи» (C-04…C-06): числа оцінок, назви правил ризику, фільтр списку студентів.
 */
import type { BadgeTone } from '@/components/ui';
import type { GradeScale, RiskRule, StudentRiskDto } from '@/api/curator';

/** «4,25» — середній з двома знаками, як у журналі; null — «—». */
export function formatAverage(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return value.toFixed(digits).replace('.', ',');
}

export const SCALE_SHORT: Readonly<Record<GradeScale, string>> = { FIVE: '5 б.', TWELVE: '12 б.', HUNDRED: '100 б.' };
export const SCALE_TITLE: Readonly<Record<GradeScale, string>> = {
  FIVE: 'пʼятибальна шкала',
  TWELVE: 'дванадцятибальна шкала',
  HUNDRED: 'стобальна шкала',
};

/** Назви правил для фільтра й підсумку: «двійки», «пропуски». */
export const RISK_RULE_LABEL: Readonly<Record<RiskRule, string>> = {
  TWOS: 'Двійки',
  NOT_CERTIFIED: 'Не атестовані',
  AVERAGE: 'Низький середній',
  ABSENCES: 'Пропуски',
  DEBTS: 'Борги',
};

export type StudentFilter = 'all' | 'risk' | RiskRule;

export function parseFilter(raw: string | null): StudentFilter {
  if (raw === 'risk' || raw === 'TWOS' || raw === 'NOT_CERTIFIED' || raw === 'AVERAGE' || raw === 'ABSENCES' || raw === 'DEBTS') return raw;
  return 'all';
}

/** Пошук без регістру й апострофів різного виду (ʼ ' ’). */
const normalize = (text: string) => text.toLocaleLowerCase('uk').replace(/[ʼ'’`]/g, '').trim();

/** Рядки списку за фільтром і пошуком; порядок — як у сервера (порядок списку групи). */
export function filterStudents(rows: readonly StudentRiskDto[], filter: StudentFilter, query: string): StudentRiskDto[] {
  const q = normalize(query);
  return rows.filter((row) => {
    if (filter === 'risk' && !row.atRisk) return false;
    if (filter !== 'all' && filter !== 'risk' && !row.reasons.some((r) => r.rule === filter)) return false;
    return !q || normalize(row.student.fullName).includes(q) || normalize(row.student.shortName).includes(q);
  });
}

const TONES: readonly BadgeTone[] = ['neutral', 'accent', 'change', 'cancel', 'add', 'room', 'danger'];

/** Колір мітки журналу (`colorToken`) → тон бейджа; невідомий — нейтральний. */
export const labelTone = (token: string | null | undefined): BadgeTone => (TONES as readonly string[]).includes(token ?? '') ? (token as BadgeTone) : 'neutral';

/** Середній нижче порогу ризику — підсвічуємо словом і кольором. */
export const isLowAverage = (averageFive: number | null, averageBelow: number) => averageFive !== null && averageFive < averageBelow;
