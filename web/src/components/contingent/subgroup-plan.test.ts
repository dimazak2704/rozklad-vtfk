import { describe, expect, it } from 'vitest';
import { ApiError } from '@/api/errors';
import { assignmentErrors, clampDate, draftItems, halfSplit, withChoice } from './subgroup-plan';

describe('чернетка підгруп', () => {
  it('значення, що збіглося з чинним, зі змін зникає', () => {
    let draft = withChoice(new Map(), 'a', 2, 1);
    expect([...draft]).toEqual([['a', 2]]);
    draft = withChoice(draft, 'a', 1, 1);
    expect(draft.size).toBe(0);
    expect([...withChoice(new Map(), 'a', null, 1)]).toEqual([['a', null]]);
  });

  it('навпіл за списком: непарний — більше в першій; чинні значення не дублюються', () => {
    const draft = halfSplit(['a', 'b', 'c', 'd', 'e'], (id) => (id === 'a' ? 1 : null));
    expect([...draft]).toEqual([
      ['b', 1],
      ['c', 1],
      ['d', 2],
      ['e', 2],
    ]);
  });

  it('тіло — у порядку списку, з дисципліною', () => {
    const draft = new Map<string, number | null>([
      ['c', 2],
      ['a', null],
    ]);
    expect(draftItems(draft, ['a', 'b', 'c'], 'd1')).toEqual([
      { studentId: 'a', disciplineId: 'd1', subgroupNumber: null },
      { studentId: 'c', disciplineId: 'd1', subgroupNumber: 2 },
    ]);
  });

  it('дата в межах семестру', () => {
    expect(clampDate('2026-11-19', '2026-09-01', '2026-12-31')).toBe('2026-11-19');
    expect(clampDate('2026-08-01', '2026-09-01', '2026-12-31')).toBe('2026-09-01');
    expect(clampDate('2027-02-01', '2026-09-01', '2026-12-31')).toBe('2026-12-31');
  });
});

describe('помилки збереження підгруп', () => {
  const items = [
    { studentId: 'a', subgroupNumber: 1 },
    { studentId: 'b', subgroupNumber: 3 },
  ];
  const name = (id: string) => (id === 'b' ? 'Бойко Б.' : 'Антоненко А.');

  it('items[i] — з іменем студента цього рядка, решта — як є', () => {
    const error = new ApiError({
      status: 400,
      errors: [
        { field: 'items[1].subgroupNumber', message: 'Підгрупи 3 у групі немає.' },
        { field: 'from', message: 'Дата поза семестром.' },
      ],
    });
    expect(assignmentErrors(error, items, name)).toEqual(['Бойко Б.: Підгрупи 3 у групі немає.', 'Дата поза семестром.']);
  });

  it('без полів — повідомлення помилки; не ApiError — текст або запасний', () => {
    expect(assignmentErrors(new ApiError({ status: 500 }), items, name)).toEqual(['Сервер тимчасово недоступний. Спробуйте ще раз за хвилину.']);
    expect(assignmentErrors(new Error('збій'), items, name)).toEqual(['збій']);
    expect(assignmentErrors(null, items, name)).toEqual(['Не вдалося зберегти. Спробуйте ще раз.']);
  });
});
