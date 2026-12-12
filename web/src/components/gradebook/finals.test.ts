import { describe, expect, it } from 'vitest';
import type { FinalFormulaDto, FinalSourceDto, FinalsCheckDto } from '@/api/finals';
import {
  anomalyHint,
  changedFinals,
  checklistBlocked,
  collegeEffective,
  computeFinal,
  debtsText,
  draftOf,
  evenWeights,
  explanationText,
  finalText,
  formulaEffective,
  formulaProblem,
  numberText,
  requestOf,
  sameDraft,
  semesterParts,
  sortChecklist,
  type EffectiveFormula,
} from './finals';

const KP1 = 'kp1';
const KP2 = 'kp2';
const EXAM = 'exam';
const S = 's1';

function sources(kp1: number | null | 'на', kp2: number | null | 'на', exam?: number | null): FinalSourceDto[] {
  const value = (v: number | null | 'на') => ({ studentId: S, value: v === 'на' ? null : v, notCertified: v === 'на' });
  const list: FinalSourceDto[] = [
    { columnId: KP1, kind: 'CONTROL_PERIOD', label: 'КП1', values: [value(kp1)] },
    { columnId: KP2, kind: 'CONTROL_PERIOD', label: 'КП2', values: [value(kp2)] },
  ];
  if (exam !== undefined) list.push({ columnId: EXAM, kind: 'EXAM', label: 'Екзамен', values: [{ studentId: S, value: exam, notCertified: false }] });
  return list;
}

const formula = (patch: Partial<EffectiveFormula> = {}): EffectiveFormula => ({
  preset: 'KP_AVERAGE',
  rounding: 'HALF_UP',
  weights: {},
  semesterWeight: 0.5,
  examWeight: 0.5,
  creditThreshold: 3,
  ...patch,
});

describe('computeFinal', () => {
  it('середнє КП порівну: 4 і 5 → 4,5 → 5 з поясненням', () => {
    const result = computeFinal(formula(), sources(4, 5), S, 'FIVE');
    expect(result).toMatchObject({ status: 'COMPUTED', value: 5, exact: 4.5, debt: false });
    expect(explanationText(result)).toBe('5 = КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5 → 5');
  });

  it.each([
    ['HALF_UP', 4.5, 5],
    ['FLOOR', 4.5, 4],
    ['CEIL', 4.5, 5],
    ['HALF_UP', 4.49, 4],
    ['CEIL', 4.01, 5],
    ['FLOOR', 4.99, 4],
  ] as const)('округлення %s: %s → %s', (rounding, exact, expected) => {
    // дві КП з вагами, що дають рівно `exact`: КП1 = exact, КП2 вага 0
    const list: FinalSourceDto[] = [{ columnId: KP1, kind: 'CONTROL_PERIOD', label: 'КП1', values: [{ studentId: S, value: exact, notCertified: false }] }];
    expect(computeFinal(formula({ rounding }), list, S, 'FIVE').value).toBe(expected);
  });

  it('ваги КП: 0,3 і 0,7', () => {
    const result = computeFinal(formula({ preset: 'WEIGHTED', weights: { [KP1]: 0.3, [KP2]: 0.7 } }), sources(3, 5), S, 'FIVE');
    expect(result.exact).toBe(4.4);
    expect(result.value).toBe(4);
    expect(explanationText(result)).toBe('4 = КП1 3 ×0,3 + КП2 5 ×0,7 = 4,4 → 4');
  });

  it('КП з вагою 0 у пояснення не потрапляє', () => {
    const result = computeFinal(formula({ preset: 'WEIGHTED', weights: { [KP1]: 0, [KP2]: 1 } }), sources(null, 5), S, 'FIVE');
    expect(result.status).toBe('COMPUTED');
    expect(result.terms.map((t) => t.label)).toEqual(['КП2']);
  });

  it('«на» = 0, вага лишається, і це борг', () => {
    const result = computeFinal(formula(), sources('на', 4), S, 'FIVE');
    expect(result).toMatchObject({ value: 2, exact: 2, debt: true });
    expect(explanationText(result)).toBe('2 = КП1 на (0) ×0,5 + КП2 4 ×0,5 = 2,0 → 2');
  });

  it('бракує КП — «н/а», борг', () => {
    const result = computeFinal(formula(), sources(4, null), S, 'FIVE');
    expect(result).toMatchObject({ status: 'INCOMPLETE', value: null, debt: true });
    expect(finalText(result)).toBe('н/а');
    expect(explanationText(result)).toBe('н/а — немає КП2');
  });

  it('екзамен: 0,5 семестру + 0,5 екзамену', () => {
    const result = computeFinal(formula({ preset: 'EXAM' }), sources(3, 4, 4), S, 'FIVE');
    expect(result.exact).toBe(3.75);
    expect(result.value).toBe(4);
    expect(explanationText(result)).toBe('4 = Семестр 3,5 ×0,5 + Екзамен 4 ×0,5 = 3,75 → 4');
    expect(semesterParts(sources(3, 4, 4), S)).toBe('КП1 3, КП2 4');
  });

  it('екзамен без оцінки — «н/а — немає оцінки за екзамен»', () => {
    const result = computeFinal(formula({ preset: 'EXAM' }), sources(5, 5, null), S, 'FIVE');
    expect(explanationText(result)).toBe('н/а — немає оцінки за екзамен');
  });

  it('залік: середнє не нижче порогу — «зар», нижче — «нз» і борг', () => {
    const passed = computeFinal(formula({ preset: 'CREDIT', creditThreshold: 3 }), sources(3, 3), S, 'FIVE');
    expect(passed).toMatchObject({ credit: 'PASSED', value: null, debt: false });
    expect(explanationText(passed, 3)).toBe('зар: КП1 3 ×0,5 + КП2 3 ×0,5 = 3,0, поріг 3');
    const failed = computeFinal(formula({ preset: 'CREDIT', creditThreshold: 3 }), sources(2, 3), S, 'FIVE');
    expect(failed).toMatchObject({ credit: 'FAILED', debt: true });
    expect(finalText(failed)).toBe('нз');
  });

  it('12-бальна шкала: борг лише до 3 включно', () => {
    expect(computeFinal(formula(), sources(4, 4), S, 'TWELVE').debt).toBe(false);
    expect(computeFinal(formula(), sources(3, 3), S, 'TWELVE').debt).toBe(true);
  });

  it('без КП — «н/а — немає контрольних періодів»', () => {
    const result = computeFinal(formula(), [], S, 'FIVE');
    expect(explanationText(result)).toBe('н/а — немає контрольних періодів');
  });

  it('три КП порівну: вага 0,33 у тексті, а середнє точне', () => {
    const list: FinalSourceDto[] = ['a', 'b', 'c'].map((id, index) => ({
      columnId: id,
      kind: 'CONTROL_PERIOD',
      label: `КП${index + 1}`,
      values: [{ studentId: S, value: [4, 4, 5][index] as number, notCertified: false }],
    }));
    const result = computeFinal(formula(), list, S, 'FIVE');
    expect(result.exact).toBe(4.33);
    expect(explanationText(result)).toBe('4 = КП1 4 ×0,33 + КП2 4 ×0,33 + КП3 5 ×0,33 = 4,33 → 4');
  });
});

const dto = (patch: Partial<FinalFormulaDto> = {}): FinalFormulaDto => ({
  gradebookId: 'g',
  scope: 'GRADEBOOK',
  preset: 'KP_AVERAGE',
  rounding: 'HALF_UP',
  weights: [],
  semesterWeight: null,
  examWeight: null,
  creditThreshold: null,
  controlForm: null,
  editable: true,
  writeNeedsReason: false,
  version: 3,
  updatedAt: null,
  updatedBy: null,
  college: { preset: 'EXAM', rounding: 'FLOOR', semesterWeight: 0.6, examWeight: 0.4, creditThreshold: null, version: 1 },
  ...patch,
});

describe('formula draft', () => {
  it('draftOf бере типові частки й поріг шкали', () => {
    const draft = draftOf(dto(), 'TWELVE');
    expect(draft).toMatchObject({ useCollege: false, semesterWeight: 0.5, examWeight: 0.5, creditThreshold: 4 });
  });

  it('формула коледжу рахує за налаштуваннями коледжу', () => {
    expect(formulaEffective(dto({ scope: 'COLLEGE' }), 'FIVE')).toMatchObject({ preset: 'EXAM', rounding: 'FLOOR', semesterWeight: 0.6 });
    expect(collegeEffective(dto().college, 'FIVE').creditThreshold).toBe(3);
  });

  it('requestOf шле лише поля пресета', () => {
    const draft = { ...draftOf(dto(), 'FIVE'), preset: 'WEIGHTED' as const, weights: { [KP1]: 0.4 } };
    expect(requestOf(draft, 3, [KP1, KP2])).toEqual({
      version: 3,
      useCollege: undefined,
      preset: 'WEIGHTED',
      rounding: 'HALF_UP',
      weights: [
        { columnId: KP1, weight: 0.4 },
        { columnId: KP2, weight: 0 },
      ],
      semesterWeight: null,
      examWeight: null,
      creditThreshold: null,
      reason: null,
    });
    expect(requestOf({ ...draft, preset: 'EXAM' }, 3, [KP1], 'виправлення').semesterWeight).toBe(0.5);
  });

  it('formulaProblem: суми ваг, межі частки й порогу', () => {
    const draft = draftOf(dto(), 'FIVE');
    expect(formulaProblem(draft, [KP1, KP2], 'FIVE')).toBeNull();
    expect(formulaProblem({ ...draft, preset: 'WEIGHTED', weights: { [KP1]: 0.5, [KP2]: 0.4 } }, [KP1, KP2], 'FIVE')).toBe('Ваги КП разом мають дати 1, а зараз 0,9.');
    expect(formulaProblem({ ...draft, preset: 'WEIGHTED', weights: { [KP1]: 1.5 } }, [KP1], 'FIVE')).toBe('Вага КП — від 0 до 1.');
    expect(formulaProblem({ ...draft, preset: 'WEIGHTED' }, [], 'FIVE')).toMatch(/немає контрольних періодів/);
    expect(formulaProblem({ ...draft, preset: 'EXAM', semesterWeight: 0.7, examWeight: 0.7 }, [], 'FIVE')).toMatch(/разом мають дати 1/);
    expect(formulaProblem({ ...draft, preset: 'CREDIT', creditThreshold: 13 }, [], 'TWELVE')).toBe('Поріг заліку — від 1 до 12.');
    expect(formulaProblem({ ...draft, useCollege: true, preset: 'CREDIT', creditThreshold: 99 }, [], 'FIVE')).toBeNull();
  });

  it('evenWeights дають рівно 1', () => {
    const weights = evenWeights(['a', 'b', 'c']);
    expect(weights).toEqual({ a: 0.33, b: 0.33, c: 0.34 });
    expect(evenWeights([])).toEqual({});
  });

  it('sameDraft порівнює лише те, що читає пресет', () => {
    const a = draftOf(dto(), 'FIVE');
    expect(sameDraft(a, { ...a, creditThreshold: 4 }, [])).toBe(true);
    expect(sameDraft({ ...a, preset: 'CREDIT' }, { ...a, preset: 'CREDIT', creditThreshold: 4 }, [])).toBe(false);
    expect(sameDraft({ ...a, useCollege: true }, { ...a, useCollege: true, preset: 'EXAM' }, [])).toBe(true);
  });
});

describe('words', () => {
  it('numberText прибирає зайві нулі', () => {
    expect(numberText(4)).toBe('4');
    expect(numberText(4.5)).toBe('4,5');
    expect(numberText(1 / 3)).toBe('0,33');
  });

  it('debtsText відмінює', () => {
    expect([1, 2, 5, 11, 21, 22, 25].map(debtsText)).toEqual(['1 академборг', '2 академборги', '5 академборгів', '11 академборгів', '21 академборг', '22 академборги', '25 академборгів']);
  });

  it('changedFinals — студенти з іншою підсумковою', () => {
    const before = [computeFinal(formula(), sources(4, 5), S, 'FIVE')];
    const after = [computeFinal(formula({ rounding: 'FLOOR' }), sources(4, 5), S, 'FIVE')];
    expect([...changedFinals(before, after)]).toEqual([S]);
    expect(changedFinals(before, before).size).toBe(0);
  });

  it('чек-лист: блокер першим', () => {
    const item = (severity: FinalsCheckDto['severity']): FinalsCheckDto => ({ code: severity, severity, count: 1, detail: '', studentIds: [] });
    const sorted = sortChecklist([item('OK'), item('INFO'), item('BLOCKER'), item('WARNING')]);
    expect(sorted.map((i) => i.severity)).toEqual(['BLOCKER', 'WARNING', 'INFO', 'OK']);
    expect(checklistBlocked(sorted)).toBe(true);
    expect(checklistBlocked([item('WARNING')])).toBe(false);
  });
});

describe('anomalyHint', () => {
  const FIVE = { min: 1, max: 5 };
  it.each([
    ['55', FIVE, 5],
    ['44', FIVE, 4],
    [' 33 ', FIVE, 3],
    ['555', FIVE, 5],
    ['11', FIVE, 1],
    ['55', { min: 1, max: 12 }, 5],
    ['111', { min: 1, max: 12 }, 11],
    ['555', { min: 0, max: 100 }, 55],
  ])('%s → %s', (text, range, expected) => {
    expect(anomalyHint(text, range)).toBe(expected);
  });

  it.each([['5'], ['45'], ['н'], [''], ['66']])('без підказки: «%s»', (text) => {
    expect(anomalyHint(text, FIVE)).toBeNull();
  });

  it('11 у 12-бальному — в межах, підказки немає; без шкали — теж', () => {
    expect(anomalyHint('11', { min: 1, max: 12 })).toBeNull();
    expect(anomalyHint('55', null)).toBeNull();
  });
});
