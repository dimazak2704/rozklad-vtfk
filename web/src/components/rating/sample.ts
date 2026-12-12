/**
 * The live sample of the formula page: five generated students (synthetic names, not real people) of one group with
 * four disciplines. The admin changes the formula or a sample grade and sees the order, the scores and the
 * scholarship line move at once. Nothing here is stored.
 */
import type { GradeScale, StudentFunding } from '@/api/types';
import type { OutcomeKind, RatingCandidate, RatingOutcome } from './calculator';

export interface SampleDiscipline {
  id: string;
  name: string;
  coefficient: string;
  /** The gradebook's scale: one sample discipline is graded out of 12 to show the conversion. */
  scale: GradeScale;
}

/** What the admin picks for a sample cell: a grade of the discipline's scale or a mark. */
export type SampleMark = number | 'NOT_CERTIFIED' | 'CREDITED' | 'NOT_CREDITED' | 'MISSING';

export interface SampleStudent {
  id: string;
  name: string;
  funding: StudentFunding;
  extraPoints: number;
  marks: Record<string, SampleMark>;
}

export const SAMPLE_DISCIPLINES: readonly SampleDiscipline[] = [
  { id: 'd0000000-0000-4000-8000-0000000000a1', name: 'Компʼютерні мережі', coefficient: '0.6', scale: 'FIVE' },
  { id: 'd0000000-0000-4000-8000-0000000000a2', name: 'Бази даних', coefficient: '0.6', scale: 'FIVE' },
  { id: 'd0000000-0000-4000-8000-0000000000a3', name: 'Іноземна мова', coefficient: '0.4', scale: 'TWELVE' },
  { id: 'd0000000-0000-4000-8000-0000000000a4', name: 'Фізичне виховання', coefficient: '0.4', scale: 'FIVE' },
];

const [NETWORKS, DATABASES, LANGUAGE, SPORT] = SAMPLE_DISCIPLINES.map((d) => d.id) as [string, string, string, string];

export const SAMPLE_STUDENTS: readonly SampleStudent[] = [
  { id: '00000000-0000-4000-8000-0000000000b1', name: 'Ярина Олійник', funding: 'REGIONAL_ORDER', extraPoints: 4, marks: { [NETWORKS]: 5, [DATABASES]: 5, [LANGUAGE]: 11, [SPORT]: 'CREDITED' } },
  { id: '00000000-0000-4000-8000-0000000000b2', name: 'Тарас Гуменюк', funding: 'REGIONAL_ORDER', extraPoints: 12, marks: { [NETWORKS]: 5, [DATABASES]: 4, [LANGUAGE]: 8, [SPORT]: 'CREDITED' } },
  { id: '00000000-0000-4000-8000-0000000000b3', name: 'Соломія Кравець', funding: 'REGIONAL_ORDER', extraPoints: 0, marks: { [NETWORKS]: 4, [DATABASES]: 4, [LANGUAGE]: 9, [SPORT]: 'CREDITED' } },
  { id: '00000000-0000-4000-8000-0000000000b4', name: 'Назар Пасічник', funding: 'REGIONAL_ORDER', extraPoints: 2, marks: { [NETWORKS]: 5, [DATABASES]: 'NOT_CERTIFIED', [LANGUAGE]: 12, [SPORT]: 'CREDITED' } },
  { id: '00000000-0000-4000-8000-0000000000b5', name: 'Вероніка Лісовська', funding: 'CONTRACT', extraPoints: 0, marks: { [NETWORKS]: 5, [DATABASES]: 5, [LANGUAGE]: 12, [SPORT]: 'CREDITED' } },
];

const SCALE_TOP: Record<GradeScale, number> = { FIVE: 5, TWELVE: 12, HUNDRED: 100 };
const SCALE_BOTTOM: Record<GradeScale, number> = { FIVE: 1, TWELVE: 1, HUNDRED: 0 };

/** Choices of a sample cell: grades high to low, then «на», «зар», «нз», «немає». */
export function markChoices(scale: GradeScale): SampleMark[] {
  const grades: number[] = [];
  for (let grade = SCALE_TOP[scale]; grade >= SCALE_BOTTOM[scale]; grade -= scale === 'HUNDRED' ? 5 : 1) grades.push(grade);
  return [...grades, 'NOT_CERTIFIED', 'CREDITED', 'NOT_CREDITED', 'MISSING'];
}

export const MARK_WORD: Record<Exclude<SampleMark, number>, string> = {
  NOT_CERTIFIED: 'на',
  CREDITED: 'зар',
  NOT_CREDITED: 'нз',
  MISSING: 'немає',
};

export function markText(mark: SampleMark): string {
  return typeof mark === 'number' ? String(mark) : MARK_WORD[mark];
}

/** Value of a `<select>` option for a mark and back. */
export const markValue = (mark: SampleMark) => String(mark);
export function parseMark(value: string): SampleMark {
  const number = Number(value);
  return Number.isInteger(number) && value.trim() !== '' ? number : (value as Exclude<SampleMark, number>);
}

export function toCandidates(students: readonly SampleStudent[]): RatingCandidate[] {
  return students.map((student) => ({
    studentId: student.id,
    funding: student.funding,
    extraPoints: student.extraPoints,
    outcomes: SAMPLE_DISCIPLINES.map((discipline): RatingOutcome => {
      const mark = student.marks[discipline.id] ?? 'MISSING';
      if (typeof mark === 'number') {
        return { disciplineId: discipline.id, coefficient: discipline.coefficient, kind: 'GRADE', grade: mark, scale: discipline.scale };
      }
      return { disciplineId: discipline.id, coefficient: discipline.coefficient, kind: mark satisfies OutcomeKind };
    }),
  }));
}
