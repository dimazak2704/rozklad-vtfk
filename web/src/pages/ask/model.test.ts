import { describe, expect, it } from 'vitest';
import type { AskOptions, AskResultDto, AskResultRow, QueryDsl } from '@/api/ask';
import { cellText, chipsFor, emptyDsl, exampleGroup, exampleQuestions, exportName, exportTable, resultSentence, withGroup, withoutStudent } from './model';

const OPTIONS: AskOptions = {
  groups: [
    { id: 'g1', code: '4КІ1' },
    { id: 'g2', code: '4КІ2' },
  ],
  disciplines: [{ id: 'd1', shortName: 'СТП', name: 'Сучасні технології проєктування' }],
};

const DSL: QueryDsl = {
  metric: 'ABSENCE_HOURS',
  scope: { groupId: 'g1', disciplineId: null, studentId: null },
  period: { from: '2026-10-01', to: '2026-10-31' },
  comparator: 'GT',
  threshold: 20,
  groupBy: 'STUDENT',
  order: 'DESC',
  limit: 100,
};

const row = (name: string, value: number, secondary: number | null = 2): AskResultRow => ({
  student: { id: name, name },
  discipline: null,
  group: null,
  value,
  secondary,
  scale: null,
});

function result(overrides: Partial<AskResultDto> = {}): AskResultDto {
  return {
    dsl: { ...DSL, scope: { groupId: 'g1', disciplineId: null, studentId: null }, period: { from: '2026-10-01', to: '2026-10-31' }, groupBy: 'STUDENT', order: 'DESC', limit: 100, metric: 'ABSENCE_HOURS' },
    interpretation: { text: '', chips: [] },
    columns: [
      { key: 'student', label: 'Студент' },
      { key: 'value', label: 'Пропуски, год' },
      { key: 'secondary', label: 'З них з поважної причини' },
    ],
    rows: [row('Тестенко Олег', 30), row('Пробна Ірина', 22.5, null)],
    total: 2,
    truncated: false,
    notices: [],
    ...overrides,
  };
}

describe('фішки питання', () => {
  it('повний запит: частини в порядку речення, необовʼязкові відсутні — «+ …» у кінці', () => {
    const chips = chipsFor(DSL, OPTIONS, { student: null });
    expect(chips.map((c) => [c.field, c.label, c.state])).toEqual([
      ['metric', 'Пропуски, год', 'set'],
      ['group', '4КІ1', 'set'],
      ['period', '01.10.2026–31.10.2026', 'set'],
      ['threshold', 'більше 20', 'set'],
      ['groupBy', 'по студентах', 'set'],
      ['order', 'спочатку найбільші', 'set'],
      ['discipline', '+ дисципліна', 'optional'],
      ['limit', '+ кількість рядків', 'optional'],
    ]);
  });

  it('неповний запит: порожні обовʼязкові частини — «оберіть…»; студент — імʼя з відповіді, без «+ дисципліна»', () => {
    const missing = chipsFor(emptyDsl(), OPTIONS, { student: null });
    expect(missing.filter((c) => c.state === 'missing').map((c) => c.label)).toEqual(['оберіть, що рахувати', 'оберіть групу', 'оберіть період']);

    const single = chipsFor({ ...DSL, scope: { groupId: 'g1', disciplineId: null, studentId: 's1' }, limit: 5, threshold: 2.5 }, OPTIONS, { student: 'Тестенко Олег' });
    expect(single.find((c) => c.field === 'student')?.label).toBe('Тестенко Олег');
    expect(single.find((c) => c.field === 'threshold')?.label).toBe('більше 2,5');
    expect(single.find((c) => c.field === 'limit')).toMatchObject({ label: 'перші 5', state: 'set' });
    expect(single.some((c) => c.field === 'discipline')).toBe(false);
  });

  it('інша група скидає дисципліну й студента; та сама — нічого не змінює; без студента рядки знову по студентах', () => {
    const withAll: QueryDsl = { ...DSL, scope: { groupId: 'g1', disciplineId: 'd1', studentId: 's1' }, groupBy: 'DISCIPLINE' };
    expect(withGroup(withAll, 'g1')).toBe(withAll);
    expect(withGroup(withAll, 'g2').scope).toEqual({ groupId: 'g2', disciplineId: null, studentId: null });
    expect(withoutStudent(withAll)).toMatchObject({ scope: { groupId: 'g1', disciplineId: 'd1', studentId: null }, groupBy: 'STUDENT' });
  });
});

describe('результат', () => {
  it('речення: число з іменником і умовою; обрізаний список; нуль — словами', () => {
    expect(resultSentence(result())).toBe('2 студенти — більше 20 год.');
    expect(resultSentence(result({ total: 24, truncated: true }))).toBe('24 студенти — більше 20 год. Показано перші 2.');
    expect(resultSentence(result({ rows: [], total: 0 }))).toBe('За цією умовою нікого не знайдено.');
    expect(resultSentence(result({ rows: [], total: 0, dsl: { ...result().dsl, comparator: null, threshold: null } }))).toBe('За цей період даних немає.');
    expect(resultSentence(result({ total: 1, dsl: { ...result().dsl, groupBy: 'DISCIPLINE', comparator: null, threshold: null } }))).toBe('1 дисципліна.');
  });

  it('клітинки й файл: текст для екрана, числа числами для Excel, «—» порожнє', () => {
    const r = result();
    expect(cellText(r.rows[1] as AskResultRow, 'value')).toBe('22,5');
    expect(cellText(r.rows[1] as AskResultRow, 'secondary')).toBe('—');
    expect(cellText(r.rows[1] as AskResultRow, 'discipline')).toBe('—');
    expect(exportTable(r)).toEqual({
      header: ['Студент', 'Пропуски, год', 'З них з поважної причини'],
      rows: [
        ['Тестенко Олег', 30, 2],
        ['Пробна Ірина', 22.5, null],
      ],
    });
    expect(exportName(r, OPTIONS, '2026-12-12')).toBe('Питання 4КІ1 2026-12-12');
    expect(exportName(r, null, '2026-12-12')).toBe('Питання 2026-12-12');
  });
});

describe('example questions', () => {
  const row = (code: string, role = 'OWNER') => ({ role, group: { code } });

  it('name the curated group first, then the first group the person teaches', () => {
    expect(exampleGroup([{ code: '3КІ2' }], [row('1КІ1')])).toBe('3КІ2');
    expect(exampleGroup([], [row('4КІ3'), row('2КІ1', 'CURATOR'), row('4КІ2')])).toBe('4КІ2');
    expect(exampleQuestions('4КІ2')[1]).toBe('середній бал 4КІ2 по дисциплінах');
  });

  it('name no group when the person neither curates nor teaches one', () => {
    expect(exampleGroup([], undefined)).toBeNull();
    expect(exampleGroup([], [row('2КІ1', 'SUBSTITUTE')])).toBeNull();
    expect(exampleQuestions(null).join(' ')).not.toMatch(/КІ/);
  });
});
