import { describe, expect, it } from 'vitest';
import type { FinalFormulaDto, FinalsCheckDto, FinalValueDto } from '@/api/finals';
import {
  anomalyHint,
  changedFinals,
  checklistBlocked,
  computeFinal,
  debtsText,
  draftOf,
  effectiveOf,
  evenWeights,
  explanationText,
  finalText,
  formulaEffective,
  formulaProblem,
  formulaText,
  missingText,
  numberText,
  previewFinal,
  requestOf,
  sameDraft,
  sortChecklist,
  termShort,
  type EffectiveFormula,
  type FinalInputs,
  type FinalKpValue,
} from './finals';

const S = 's1';
const EXAM = 'exam';

type Kp = number | null | 'на' | 'мало';

/** Журнал з КП1…КПn (стовпці kp1…), іспитом і середнім балом одного студента. */
function inputs(kps: readonly Kp[], extra: { exam?: number | null | 'на'; average?: number | null; examColumn?: boolean } = {}): FinalInputs {
  const values = new Map<string, FinalKpValue>(
    kps.map((v, i) => [`kp${i + 1}`, { value: typeof v === 'number' ? v : null, tooFew: v === 'мало', notCertified: v === 'на' }]),
  );
  const exam = extra.exam === undefined ? null : extra.exam === 'на' ? { value: 0, notCertified: true } : { value: extra.exam, notCertified: false };
  return {
    kps: kps.map((_, i) => ({ number: i + 1, columnId: `kp${i + 1}` })),
    examColumnId: extra.examColumn === false ? null : EXAM,
    students: new Map([[S, { kps: values, exam, average: extra.average ?? null }]]),
  };
}

const formula = (patch: Partial<EffectiveFormula> = {}): EffectiveFormula => ({
  preset: 'KP_AVERAGE',
  weights: {},
  examWeight: 0.5,
  rounding: 'HALF_UP',
  control: 'NONE',
  ...patch,
});

describe('computeFinal', () => {
  it('середнє КП порівну: 4 і 5 → 4,5 → 5, пояснення як у core', () => {
    const result = computeFinal(formula(), inputs([4, 5]), S, 'FIVE');
    expect(result).toMatchObject({ status: 'COMPUTED', value: 5, display: '5', exact: 4.5, passed: true, missing: [], fallback: false });
    expect(result.explanation).toBe('КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5 → 5');
    expect(explanationText(result)).toBe('5 = КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5 → 5');
    expect(result.terms.map((t) => [t.key, t.label, t.columnId, t.weight])).toEqual([
      ['KP1', 'КП1', 'kp1', 0.5],
      ['KP2', 'КП2', 'kp2', 0.5],
    ]);
  });

  it.each([
    ['HALF_UP', 4.5, 5],
    ['FLOOR', 4.5, 4],
    ['CEIL', 4.5, 5],
    ['HALF_UP', 4.49, 4],
    ['CEIL', 4.01, 5],
    ['FLOOR', 4.99, 4],
  ] as const)('округлення %s: %s → %s', (rounding, exact, expected) => {
    expect(computeFinal(formula({ rounding }), inputs([exact]), S, 'FIVE').value).toBe(expected);
  });

  it('ваги КП відносні (1 і 2 — третина й дві третини), нормовані до трьох знаків', () => {
    const result = computeFinal(formula({ preset: 'KP_WEIGHTED', weights: { 1: 1, 2: 2 } }), inputs([3, 5]), S, 'FIVE');
    expect(result.terms.map((t) => t.weight)).toEqual([0.333, 0.667]);
    expect(result.exact).toBe(4.33);
    expect(result.explanation).toBe('КП1 3 ×0,333 + КП2 5 ×0,667 = 4,33 → 4');
  });

  it('КП без ваги — поза формулою: його порожнє значення не робить «н/а»', () => {
    const result = computeFinal(formula({ preset: 'KP_WEIGHTED', weights: { 2: 1 } }), inputs([null, 5]), S, 'FIVE');
    expect(result.status).toBe('COMPUTED');
    expect(result.terms.map((t) => t.label)).toEqual(['КП2']);
    expect(result.explanation).toBe('КП2 5 → 5');
  });

  it('«на» в клітинці КП — 0 з вагою, і це незадовільно', () => {
    const result = computeFinal(formula(), inputs(['на', 4]), S, 'FIVE');
    expect(result).toMatchObject({ value: 2, exact: 2, passed: false });
    expect(result.explanation).toBe('КП1 на (0) ×0,5 + КП2 4 ×0,5 = 2 → 2');
    expect(termShort(result.terms[0] as FinalValueDto['terms'][number])).toBe('на');
  });

  it('бракує КП — «н/а», чого саме бракує, без оцінки й «зараховано»', () => {
    const result = computeFinal(formula(), inputs([4, null]), S, 'FIVE');
    expect(result).toMatchObject({ status: 'INCOMPLETE', value: null, display: null, passed: null, exact: null, missing: ['KP2'] });
    expect(result.explanation).toBe('Ще немає: КП2.');
    expect(finalText(result)).toBe('н/а');
    expect(explanationText(result)).toBe('н/а — ще немає КП2');
  });

  it('КП із замалою кількістю оцінок — «н/а» у стрічці й «(замало оцінок)» у тексті', () => {
    const result = computeFinal(formula(), inputs([4, 'мало']), S, 'FIVE');
    expect(result.terms[1]).toMatchObject({ note: 'TOO_FEW_GRADES', value: null });
    expect(termShort(result.terms[1] as FinalValueDto['terms'][number])).toBe('н/а');
    expect(missingText(result)).toBe('ще немає КП2 (замало оцінок)');
  });

  it('екзамен: семестр важить 1 − вага іспиту, КП ділять його порівну', () => {
    const result = computeFinal(formula({ control: 'EXAM', examWeight: 0.4 }), inputs([3, 4], { exam: 5 }), S, 'FIVE');
    expect(result.terms.map((t) => [t.key, t.weight])).toEqual([
      ['KP1', 0.3],
      ['KP2', 0.3],
      ['EXAM', 0.4],
    ]);
    expect(result.exact).toBe(4.1);
    expect(result.explanation).toBe('КП1 3 ×0,3 + КП2 4 ×0,3 + Іспит 5 ×0,4 = 4,1 → 4');
  });

  it('екзамен без оцінки — «н/а — ще немає Іспит»; «на» за іспит — 0', () => {
    expect(explanationText(computeFinal(formula({ control: 'EXAM' }), inputs([5, 5], { exam: null }), S, 'FIVE'))).toBe('н/а — ще немає Іспит');
    const failed = computeFinal(formula({ control: 'EXAM' }), inputs([4, 4], { exam: 'на' }), S, 'FIVE');
    expect(failed).toMatchObject({ value: 2, passed: false });
    expect(failed.terms[2]).toMatchObject({ note: 'NOT_CERTIFIED', value: 0 });
  });

  it('залік: вище межі незадовільних — «зар», інакше «нз»; число лишається', () => {
    const passed = computeFinal(formula({ control: 'CREDIT' }), inputs([3, 3]), S, 'FIVE');
    expect(passed).toMatchObject({ value: 3, display: 'зар', passed: true });
    expect(explanationText(passed)).toBe('зар: КП1 3 ×0,5 + КП2 3 ×0,5 = 3 → 3');
    const failed = computeFinal(formula({ control: 'CREDIT' }), inputs([2, 2]), S, 'FIVE');
    expect(failed).toMatchObject({ display: 'нз', passed: false });
  });

  it('12-бальна шкала: незадовільно лише до 3 включно', () => {
    expect(computeFinal(formula(), inputs([4, 4]), S, 'TWELVE').passed).toBe(true);
    expect(computeFinal(formula(), inputs([3, 3]), S, 'TWELVE').passed).toBe(false);
  });

  it('без КП — середній бал рядка з позначкою fallback', () => {
    const result = computeFinal(formula(), inputs([], { average: 3.67 }), S, 'FIVE');
    expect(result).toMatchObject({ status: 'COMPUTED', value: 4, fallback: true });
    expect(result.explanation).toBe('Середній бал 3,67 → 4');
  });

  it('пресет «середній бал» не дивиться на КП; середнього немає — «н/а»', () => {
    expect(computeFinal(formula({ preset: 'GRADES_AVERAGE' }), inputs([2, 2], { average: 4.6 }), S, 'FIVE')).toMatchObject({ value: 5, fallback: false });
    expect(computeFinal(formula({ preset: 'GRADES_AVERAGE' }), inputs([5], { average: null }), S, 'FIVE').status).toBe('INCOMPLETE');
  });

  it('точне число показує більше знаків, якщо два прочиталися б як інша оцінка', () => {
    const result = computeFinal(formula({ preset: 'KP_WEIGHTED', weights: { 1: 0.505, 2: 0.495 } }), inputs([4, 5]), S, 'FIVE');
    expect(result.value).toBe(4);
    expect(result.exact).toBe(4.495);
  });

  it('незнайомий студент — «н/а» без падіння', () => {
    expect(computeFinal(formula(), inputs([4, 5]), 'other', 'FIVE').status).toBe('INCOMPLETE');
  });
});

describe('previewFinal', () => {
  it('ручна з причиною лишається, змінюється лише «за формулою»', () => {
    const current: FinalValueDto = {
      ...computeFinal(formula(), inputs([4, 5]), S, 'FIVE'),
      status: 'OVERRIDDEN',
      value: 3,
      display: '3',
      reason: 'Рішення педради',
    };
    const next = previewFinal(formula({ rounding: 'FLOOR' }), inputs([4, 5]), current, 'FIVE');
    expect(next).toMatchObject({ status: 'OVERRIDDEN', display: '3', computed: 4, reason: 'Рішення педради' });
    expect(explanationText(next)).toBe('3 — Рішення педради; за формулою КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5 → 4');
  });

  it('розрахована — перераховується', () => {
    const current = computeFinal(formula(), inputs([4, 5]), S, 'FIVE');
    expect(previewFinal(formula({ rounding: 'FLOOR' }), inputs([4, 5]), current, 'FIVE').display).toBe('4');
  });
});

const dto = (patch: Partial<FinalFormulaDto> = {}): FinalFormulaDto => ({
  scope: 'GRADEBOOK',
  preset: 'KP_WEIGHTED',
  kpWeights: [
    { number: 1, weight: 1 },
    { number: 2, weight: 2 },
  ],
  examWeight: 0.5,
  rounding: 'HALF_UP',
  controlForm: null,
  loadControl: 'EXAM',
  control: 'EXAM',
  pinned: false,
  updatedBy: null,
  updatedAt: null,
  version: 3,
  ...patch,
});

describe('formula draft', () => {
  it('draftOf: ваги за номером КП; формула коледжу — «як у коледжі»', () => {
    expect(draftOf(dto())).toEqual({ inherit: false, preset: 'KP_WEIGHTED', weights: { 1: 1, 2: 2 }, examWeight: 0.5, rounding: 'HALF_UP', controlForm: null });
    expect(draftOf(dto({ scope: 'COLLEGE' })).inherit).toBe(true);
  });

  it('requestOf: лише ненульові ваги зваженого середнього; «як у коледжі» — inherit без контролю', () => {
    const draft = { ...draftOf(dto()), weights: { 1: 0, 2: 2, 3: 1 } };
    expect(requestOf(draft, 3, [1, 2, 3], null)).toEqual({
      preset: 'KP_WEIGHTED',
      kpWeights: [
        { number: 2, weight: 2 },
        { number: 3, weight: 1 },
      ],
      examWeight: 0.5,
      rounding: 'HALF_UP',
      controlForm: null,
      inherit: undefined,
      version: 3,
      reason: null,
    });
    expect(requestOf({ ...draft, preset: 'KP_AVERAGE' }, 3, [1, 2]).kpWeights).toEqual([]);
    expect(requestOf({ ...draft, inherit: true, controlForm: 'CREDIT' }, 4, [1, 2], 'Причина')).toMatchObject({ inherit: true, controlForm: null, kpWeights: [], reason: 'Причина' });
  });

  it('formulaProblem: ваги в межах і хоча б одна; вага іспиту — лише з екзаменом', () => {
    const draft = draftOf(dto());
    expect(formulaProblem(draft, [1, 2], 'NONE')).toBeNull();
    expect(formulaProblem({ ...draft, weights: { 1: 0, 2: 0 } }, [1, 2], 'NONE')).toBe('Для зваженого середнього вкажіть вагу хоча б одного КП.');
    expect(formulaProblem({ ...draft, weights: { 1: 101 } }, [1, 2], 'NONE')).toMatch(/від 0 до 100/);
    expect(formulaProblem({ ...draft, weights: { 1: 0.1234 } }, [1, 2], 'NONE')).toMatch(/трьох знаків/);
    expect(formulaProblem(draft, [], 'NONE')).toMatch(/немає контрольних періодів/);
    expect(formulaProblem({ ...draft, examWeight: 0 }, [1, 2], 'NONE')).toBeNull();
    expect(formulaProblem({ ...draft, examWeight: 0 }, [1, 2], 'EXAM')).toMatch(/Вага іспиту/);
    expect(formulaProblem({ ...draft, examWeight: 1.2 }, [1, 2], 'EXAM')).toMatch(/Вага іспиту/);
    expect(formulaProblem({ ...draft, inherit: true, weights: {} }, [1, 2], 'EXAM')).toBeNull();
  });

  it('evenWeights — по 1 кожному КП', () => {
    expect(evenWeights([1, 2, 3])).toEqual({ 1: 1, 2: 1, 3: 1 });
  });

  it('sameDraft: ваги важать лише для зваженого, «як у коледжі» — лише прапорець', () => {
    const a = draftOf(dto());
    expect(sameDraft(a, { ...a, weights: { 1: 1, 2: 2.0000000001 } }, [1, 2])).toBe(true);
    expect(sameDraft(a, { ...a, weights: { 1: 1, 2: 3 } }, [1, 2])).toBe(false);
    expect(sameDraft({ ...a, preset: 'KP_AVERAGE' }, { ...a, preset: 'KP_AVERAGE', weights: {} }, [1, 2])).toBe(true);
    expect(sameDraft({ ...a, inherit: true }, { ...a, inherit: true, rounding: 'CEIL' }, [1, 2])).toBe(true);
    expect(sameDraft(a, { ...a, controlForm: 'CREDIT' }, [1, 2])).toBe(false);
  });

  it('effectiveOf: свій контроль понад навантаженням; «як у коледжі» для своєї формули — правил не знати', () => {
    expect(effectiveOf({ ...draftOf(dto()), controlForm: 'CREDIT' }, dto())?.control).toBe('CREDIT');
    expect(effectiveOf(draftOf(dto()), dto())?.control).toBe('EXAM');
    expect(effectiveOf({ ...draftOf(dto()), inherit: true }, dto())).toBeNull();
    expect(effectiveOf(draftOf(dto({ scope: 'COLLEGE', preset: 'KP_AVERAGE' })), dto({ scope: 'COLLEGE', preset: 'KP_AVERAGE' }))?.preset).toBe('KP_AVERAGE');
  });

  it('formulaText словами', () => {
    expect(formulaText(formulaEffective(dto()))).toBe('КП з вагами, округлення до найближчого; іспит 0,5');
    expect(formulaText(formulaEffective(dto({ preset: 'KP_AVERAGE', control: 'CREDIT' })))).toMatch(/; залік$/);
  });
});

describe('words', () => {
  it('numberText прибирає зайві нулі', () => {
    expect(numberText(4.5)).toBe('4,5');
    expect(numberText(4)).toBe('4');
    expect(numberText(0.333)).toBe('0,333');
    expect(numberText(null)).toBe('—');
  });

  it('debtsText відмінює', () => {
    expect([1, 2, 5, 11, 21, 22, 112].map(debtsText)).toEqual(['1 академборг', '2 академборги', '5 академборгів', '11 академборгів', '21 академборг', '22 академборги', '112 академборгів']);
  });

  it('changedFinals — студенти з іншою підсумковою', () => {
    const now = computeFinal(formula(), inputs([4, 5]), S, 'FIVE');
    expect(changedFinals([now], [computeFinal(formula({ rounding: 'FLOOR' }), inputs([4, 5]), S, 'FIVE')])).toEqual(new Set([S]));
    expect(changedFinals([now], [now]).size).toBe(0);
  });

  it('чек-лист: блокер першим', () => {
    const item = (code: string, severity: FinalsCheckDto['severity']): FinalsCheckDto => ({ code, severity, count: 1, detail: code, studentIds: [], columnIds: [] });
    const sorted = sortChecklist([item('UNFILLED_PAIRS', 'WARNING'), item('FINALS_MISSING', 'BLOCKER')]);
    expect(sorted.map((i) => i.code)).toEqual(['FINALS_MISSING', 'UNFILLED_PAIRS']);
    expect(checklistBlocked(sorted)).toBe(true);
    expect(checklistBlocked([item('DEBTS', 'WARNING')])).toBe(false);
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
