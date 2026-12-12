import { describe, expect, it } from 'vitest';
import type { RatingCoefficientRowDto } from '@/api/rating';
import { normalizeName, parseCoefficient, parsePastedCoefficients } from './paste';

const row = (id: string, name: string): RatingCoefficientRowDto => ({
  disciplineId: id,
  disciplineName: name,
  coefficient: 1,
  version: null,
  source: 'DEFAULT',
});

const ROWS = [row('d1', 'Комп’ютерні мережі'), row('d2', 'Основи програмування'), row('d3', 'Фізична культура')];

describe('normalizeName', () => {
  it('ignores case, apostrophe kind, repeated spaces and a trailing dot', () => {
    expect(normalizeName("  Комп'ютерні   МЕРЕЖІ. ")).toBe(normalizeName('Комп’ютерні мережі'));
  });
});

describe('parseCoefficient', () => {
  it('accepts a comma or a point and checks bounds and digits', () => {
    expect(parseCoefficient('0,6')).toEqual({ value: 0.6 });
    expect(parseCoefficient(' 1.25 ')).toEqual({ value: 1.25 });
    expect(parseCoefficient('0,333')).toEqual({ error: 'Не більше двох знаків після коми.' });
    expect(parseCoefficient('0')).toEqual({ error: 'Коефіцієнт — від 0,01 до 10.' });
    expect(parseCoefficient('11')).toEqual({ error: 'Коефіцієнт — від 0,01 до 10.' });
    expect(parseCoefficient('-1')).toEqual({ error: '«-1» — не число.' });
    expect(parseCoefficient('багато')).toEqual({ error: '«багато» — не число.' });
  });
});

describe('parsePastedCoefficients', () => {
  it('matches «name ⇥ coefficient» rows by name in any order and skips the header', () => {
    const text = 'Дисципліна\tКоефіцієнт\r\nФізична культура\t0,4\n\nкомп\'ютерні мережі\t0.6\n';
    expect(parsePastedCoefficients(text, ROWS)).toEqual({
      mode: 'names',
      values: [
        { disciplineId: 'd3', disciplineName: 'Фізична культура', coefficient: 0.4 },
        { disciplineId: 'd1', disciplineName: 'Комп’ютерні мережі', coefficient: 0.6 },
      ],
      problems: [],
    });
  });

  it('takes the last cell as the coefficient when the sheet has columns in between', () => {
    const result = parsePastedCoefficients('Основи програмування\t\t4 кредити\t1,2', ROWS);
    expect(result.values).toEqual([{ disciplineId: 'd2', disciplineName: 'Основи програмування', coefficient: 1.2 }]);
  });

  it('reports unknown names, bad numbers, duplicates and one-cell lines with their line numbers', () => {
    const text = ['Історія України\t0,5', 'Фізична культура\tдва', 'Основи програмування\t0,6', 'Основи програмування\t0,7', 'Фізична культура'].join('\n');
    const result = parsePastedCoefficients(text, ROWS);
    expect(result.values).toEqual([{ disciplineId: 'd2', disciplineName: 'Основи програмування', coefficient: 0.6 }]);
    expect(result.problems).toEqual([
      { line: 1, text: 'Історія України\t0,5', message: '«Історія України» немає серед дисциплін цього курсу.' },
      { line: 2, text: 'Фізична культура\tдва', message: '«два» — не число.' },
      { line: 4, text: 'Основи програмування\t0,7', message: '«Основи програмування» уже є в рядку 3.' },
      { line: 5, text: 'Фізична культура', message: 'Потрібні два стовпці: дисципліна й коефіцієнт.' },
    ]);
  });

  it('does not take a first row with a bad number for a header', () => {
    const result = parsePastedCoefficients('Фізична культура\t0,333', ROWS);
    expect(result.problems).toEqual([{ line: 1, text: 'Фізична культура\t0,333', message: 'Не більше двох знаків після коми.' }]);
  });

  it('applies one column of numbers in the order of the list, after a header cell', () => {
    expect(parsePastedCoefficients('Коефіцієнт\n0,6\n0,4', ROWS)).toEqual({
      mode: 'order',
      values: [
        { disciplineId: 'd1', disciplineName: 'Комп’ютерні мережі', coefficient: 0.6 },
        { disciplineId: 'd2', disciplineName: 'Основи програмування', coefficient: 0.4 },
      ],
      problems: [],
    });
  });

  it('refuses more numbers than disciplines and reports bad ones in a column', () => {
    const tooMany = parsePastedCoefficients('1\n1\n1\n1', ROWS);
    expect(tooMany.values).toEqual([]);
    expect(tooMany.problems[0]).toMatchObject({ line: 4, message: expect.stringContaining('а дисциплін — 3') });

    const bad = parsePastedCoefficients('0,5\nx\n12', ROWS);
    expect(bad.values).toHaveLength(1);
    expect(bad.problems.map((p) => p.line)).toEqual([2, 3]);
  });

  it('returns nothing for empty text', () => {
    expect(parsePastedCoefficients(' \n\n', ROWS)).toEqual({ mode: 'order', values: [], problems: [] });
  });
});
