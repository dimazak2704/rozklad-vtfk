import { describe, expect, it } from 'vitest';
import type { RosterColumnRole } from '@/api/roster-import';
import { aiModeOf, bulkSummary, columnLetter, dataRangeText, mappingProblems, overridesOf, withRole, writesOf } from './roster-mapping';

const cols = (...roles: RosterColumnRole[]) => roles.map((role, index) => ({ index, role }));

describe('withRole', () => {
  it('унікальна роль переїжджає: попередній стовпець стає «Пропустити»', () => {
    expect(withRole(cols('FULL_NAME', 'IGNORE', 'EMAIL'), 1, 'FULL_NAME').map((c) => c.role)).toEqual(['IGNORE', 'FULL_NAME', 'EMAIL']);
  });

  it('примітка й «Пропустити» можуть бути в кількох стовпцях', () => {
    expect(withRole(cols('NOTE', 'EMAIL'), 1, 'NOTE').map((c) => c.role)).toEqual(['NOTE', 'NOTE']);
    expect(withRole(cols('IGNORE', 'EMAIL'), 1, 'IGNORE').map((c) => c.role)).toEqual(['IGNORE', 'IGNORE']);
  });

  it('не змінює вхідний масив', () => {
    const input = cols('FULL_NAME', 'EMAIL');
    withRole(input, 1, 'FULL_NAME');
    expect(input.map((c) => c.role)).toEqual(['FULL_NAME', 'EMAIL']);
  });
});

describe('mappingProblems', () => {
  it('ПІБ і група є — проблем немає', () => {
    expect(mappingProblems(cols('FULL_NAME', 'EMAIL'), true)).toEqual([]);
    expect(mappingProblems(cols('LAST_NAME', 'FIRST_NAME', 'GROUP'), false)).toEqual([]);
  });

  it('немає ні ПІБ, ні частин — просить позначити', () => {
    expect(mappingProblems(cols('EMAIL', 'IGNORE'), true).map((p) => p.key)).toEqual(['name-missing']);
  });

  it('ПІБ разом з окремими частинами — суперечність', () => {
    expect(mappingProblems(cols('FULL_NAME', 'LAST_NAME'), true).map((p) => p.key)).toEqual(['name-mixed']);
  });

  it('прізвище без імені — бракує імені', () => {
    expect(mappingProblems(cols('LAST_NAME', 'MIDDLE_NAME'), true).map((p) => p.key)).toEqual(['first-name-missing']);
  });

  it('без вибраної групи й без стовпця групи — просить групу', () => {
    expect(mappingProblems(cols('FULL_NAME'), false).map((p) => p.key)).toEqual(['group-missing']);
  });
});

describe('overridesOf', () => {
  it('лише змінені ролі', () => {
    expect(overridesOf(cols('IGNORE', 'EMAIL', 'NOTE'), cols('FULL_NAME', 'EMAIL', 'IGNORE'))).toEqual([
      { index: 0, role: 'FULL_NAME' },
      { index: 2, role: 'IGNORE' },
    ]);
    expect(overridesOf(cols('FULL_NAME'), cols('FULL_NAME'))).toEqual([]);
  });
});

describe('тексти', () => {
  it('літери стовпців як у таблиці', () => {
    expect([0, 1, 25, 26, 27, 51, 52].map(columnLetter)).toEqual(['A', 'B', 'Z', 'AA', 'AB', 'AZ', 'BA']);
  });

  it('діапазон рядків з аркушем і без', () => {
    expect(dataRangeText({ sheet: 'Список', firstDataRow: 5, lastDataRow: 11 })).toBe('Студенти — у рядках 5–11 аркуша «Список».');
    expect(dataRangeText({ sheet: null, firstDataRow: 2, lastDataRow: 2 })).toBe('Студенти — у рядку 2.');
    expect(dataRangeText({ sheet: null, firstDataRow: 2, lastDataRow: null })).toBe('Студенти — з рядка 2.');
  });

  it('позначка ШІ лише для ШІ й демо', () => {
    expect(aiModeOf('AI')).toBe('LIVE');
    expect(aiModeOf('DEMO')).toBe('DEMO');
    expect(aiModeOf('RULES')).toBeNull();
  });

  it('підсумок без нулів, у минулому часі після запису', () => {
    expect(bulkSummary({ created: 2, updated: 1, unchanged: 0, errors: 1 }, false)).toBe('2 нових, 1 оновиться, 1 рядок з помилками');
    expect(bulkSummary({ created: 2, updated: 0, unchanged: 3, errors: 0 }, true)).toBe('2 додано, 3 без змін');
    expect(bulkSummary({ created: 0, updated: 0, unchanged: 0, errors: 0 }, false)).toBe('');
  });

  it('скільки запишеться в усіх групах', () => {
    const result = (created: number, updated: number) => ({ created, updated }) as never;
    expect(writesOf({ bulk: [{ result: result(2, 1) }, { result: null }, { result: result(0, 4) }] as never })).toBe(7);
  });
});
