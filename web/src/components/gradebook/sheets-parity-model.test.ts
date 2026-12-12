import { describe, expect, it } from 'vitest';
import type { GradebookColumnDto } from '@/api/types';
import { testColumn, testEntry, testGradebook } from '@/test/gradebook';
import { entriesByKey } from '@/api/gradebook';
import { planPaste, planValues, type GridSnapshot } from './editing';
import {
  colourLegendOf,
  columnColour,
  GRADE_SCALES,
  gradeOutOfScale,
  gradeScaleOf,
  isReadOnlyRole,
  knownColourMeaning,
  legendOf,
  lessonTopic,
  roleLabel,
  roleTone,
  scaleText,
  topicEditable,
} from './grid-model';
import { enforceScale } from './scale-plan';

/** Модель хвилі 1f (OWNER-FEEDBACK 2026-11-20): шкала журналу, колір стовпця, тема пари, роль перегляду. */
describe('шкала журналу (D-F1)', () => {
  it('шкала береться з журналу, інакше з рядка списку; без неї клієнт меж не вигадує', () => {
    const gradebook = testGradebook();
    expect(gradeScaleOf(gradebook)).toBeNull();
    expect(gradeScaleOf({ ...gradebook, gradebook: { ...gradebook.gradebook, gradeScale: 'TWELVE' } })).toEqual(GRADE_SCALES.TWELVE);
    const scale = { scale: 'HUNDRED', min: 0, max: 100, source: 'DISCIPLINE', hasGrades: false, changeable: true, version: 1 } as const;
    expect(gradeScaleOf({ ...gradebook, scale, gradebook: { ...gradebook.gradebook, gradeScale: 'FIVE' } })).toEqual(GRADE_SCALES.HUNDRED);
    expect(scaleText(GRADE_SCALES.FIVE)).toBe('1–5');
    expect(scaleText(GRADE_SCALES.HUNDRED)).toBe('0–100');
  });

  it('межі шкали включно; 0 — лише у стобальній; невідома шкала нічого не забороняє', () => {
    expect(gradeOutOfScale(5, GRADE_SCALES.FIVE)).toBeNull();
    expect(gradeOutOfScale(1, GRADE_SCALES.FIVE)).toBeNull();
    expect(gradeOutOfScale(6, GRADE_SCALES.FIVE)).toBe('Оцінка в цьому журналі — від 1 до 5.');
    expect(gradeOutOfScale(0, GRADE_SCALES.TWELVE)).toBe('Оцінка в цьому журналі — від 1 до 12.');
    expect(gradeOutOfScale(0, GRADE_SCALES.HUNDRED)).toBeNull();
    expect(gradeOutOfScale(101, GRADE_SCALES.HUNDRED)).not.toBeNull();
    expect(gradeOutOfScale(null, GRADE_SCALES.FIVE)).toBeNull();
    expect(gradeOutOfScale(500, null)).toBeNull();
  });

  it('план із оцінкою поза шкалою: така клітинка стає перешкодою з поясненням, решта пишеться', () => {
    const gradebook = testGradebook();
    const snapshot: GridSnapshot = {
      columns: gradebook.columns,
      students: gradebook.students,
      entries: entriesByKey([testEntry(0, 0, { grade: 4 })]),
      marks: new Map(gradebook.marks.map((m) => [m.id, m])),
    };
    const plan = enforceScale(planPaste(snapshot, { top: 1, left: 0, bottom: 1, right: 0 }, [['5', '7', 'н']]), snapshot, GRADE_SCALES.FIVE);
    expect(plan.changes.map((change) => [change.columnId, change.patch?.grade ?? null, change.patch?.markCode ?? null])).toEqual([
      ['col-0', 5, null],
      ['col-2', null, 'н'],
    ]);
    expect(plan.problems).toEqual([{ row: 1, col: 1, cell: 'Студент01 І., 02.09 пара 1', text: '7', reason: 'Оцінка в цьому журналі — від 1 до 5.' }]);
    // без шкали план не змінюється (межі перевірить сервер)
    const raw = planValues(snapshot, [{ row: 1, col: 1, text: '70' }]);
    expect(enforceScale(raw, snapshot, null)).toBe(raw);
  });
});

describe('колір стовпця', () => {
  const coloured = (index: number, colour: GradebookColumnDto['colour'], colourMeaning: string | null = null) => testColumn(index, { colour, colourMeaning });

  it('сітка малює лише кольори палітри; невідома назва — як без кольору', () => {
    expect(columnColour(coloured(0, 'teal'))).toBe('teal');
    expect(columnColour(testColumn(0))).toBeNull();
    expect(columnColour({ colour: 'magenta' as GradebookColumnDto['colour'] })).toBeNull();
  });

  it('легенда кольорів — лише з поясненням, без повторів, у порядку палітри', () => {
    const columns = [
      coloured(0, 'violet', 'модульний контроль'),
      coloured(1, 'red', 'контрольні роботи'),
      coloured(2, 'violet', 'модульний контроль'),
      coloured(3, 'green'),
      coloured(4, 'red', '  '),
    ];
    expect(colourLegendOf(columns)).toEqual([
      { colour: 'red', meanings: ['контрольні роботи'] },
      { colour: 'violet', meanings: ['модульний контроль'] },
    ]);
    expect(knownColourMeaning(columns, 'violet')).toBe('модульний контроль');
    expect(knownColourMeaning(columns, 'green')).toBeNull();
    const gradebook = testGradebook();
    gradebook.columns = columns;
    expect(legendOf(gradebook, columns, gradebook.students).colours).toHaveLength(2);
  });
});

describe('тема пари (D-F3) і роль перегляду (D-F2)', () => {
  it('тема: вільний текст без пробілів по краях; порожнє — немає теми', () => {
    expect(lessonTopic({ topic: ' UML ' })).toBe('UML');
    expect(lessonTopic({ topic: null })).toBeNull();
    expect(lessonTopic({ topic: '   ' })).toBeNull();
    expect(lessonTopic(undefined)).toBeNull();
  });

  it('тему змінює лише той, хто пише в пару, поки вона в розкладі; власні стовпці теми не мають', () => {
    expect(topicEditable(testColumn(0))).toBe(true);
    expect(topicEditable(testColumn(0, { writable: false, readOnlyReason: 'READ_ONLY_ROLE' }))).toBe(false);
    expect(topicEditable(testColumn(0, { state: 'ORPHANED' }))).toBe(false);
    expect(topicEditable(testColumn(0, { kind: 'MODULE', pair: null, lesson: null }))).toBe(false);
    // a topic is planned before the pair starts and kept on a hidden column (core LessonLogService.TOPIC_ALLOWED)
    expect(topicEditable(testColumn(0, { writable: false, readOnlyReason: 'PAIR_NOT_STARTED' }))).toBe(true);
    expect(topicEditable(testColumn(0, { writable: false, readOnlyReason: 'COLUMN_HIDDEN' }))).toBe(true);
    expect(topicEditable(testColumn(0, { writable: false, readOnlyReason: 'COLUMN_ORPHANED' }))).toBe(false);
  });

  it('перегляд і куратор — лише читання; невідома роль не ламає бейдж', () => {
    expect(isReadOnlyRole('VIEWER')).toBe(true);
    expect(isReadOnlyRole('CURATOR')).toBe(true);
    expect(isReadOnlyRole('SUBSTITUTE')).toBe(false);
    expect(isReadOnlyRole(undefined)).toBe(false);
    expect(roleLabel('VIEWER')).toBe('Перегляд');
    expect(roleLabel('DEPARTMENT_HEAD' as 'VIEWER')).toBe('Перегляд');
    expect(roleTone('DEPARTMENT_HEAD' as 'VIEWER')).toBe('room');
  });
});
