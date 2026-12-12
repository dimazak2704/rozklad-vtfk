import { describe, expect, it } from 'vitest';
import type { RatingCoefficientRow, RatingCoefficientsDto } from '@/api/rating';
import { coefficientError, draftErrors, pendingChanges, previousValues, reconcile, serverRowErrors, withDraft, withValues } from './coefficient-draft';
import { DEFAULT_SCHEME } from './defaults';
import { draftErrors as schemeErrors, numberOrNaN, raiseTieBreak, sameScheme, tieBreakRows, toggleTieBreak, toWire } from './scheme-draft';

function row(id: string, name: string, stored: boolean, coefficient: number, version: number | null, previousCoefficient: number | null = null): RatingCoefficientRow {
  return {
    discipline: { id, name, shortName: null },
    coefficient,
    stored,
    version,
    previousCoefficient,
    inGradebooks: true,
    updatedAt: null,
    updatedBy: null,
  } as unknown as RatingCoefficientRow;
}

const NETS = row('a', 'Компʼютерні мережі', true, 0.6, 3, 0.5);
const DB = row('b', 'Бази даних', false, 1, null);
const dto = { defaultCoefficient: 1, rows: [NETS, DB] } as unknown as RatingCoefficientsDto;

describe('coefficient drafts', () => {
  it('a draft equal to the stored value or the default is not a change', () => {
    let drafts = withDraft(new Map(), NETS, 0.6);
    drafts = withDraft(drafts, DB, 1);
    expect(pendingChanges(dto, drafts)).toEqual([]);
  });

  it('sends the row version; null removes a stored row and is a no-op for a row not stored', () => {
    let drafts = withDraft(new Map(), NETS, null);
    drafts = withDraft(drafts, DB, 0.4);
    expect(pendingChanges(dto, drafts)).toEqual([
      { disciplineId: 'a', coefficient: null, version: 3 },
      { disciplineId: 'b', coefficient: 0.4, version: null },
    ]);
    expect(pendingChanges(dto, withDraft(new Map(), DB, null))).toEqual([]);
  });

  it('validates like the core: empty, range, three decimals', () => {
    expect(coefficientError(Number.NaN)).toBe('Вкажіть коефіцієнт.');
    expect(coefficientError(0)).toBe('Коефіцієнт — більше 0 і не більше 10.');
    expect(coefficientError(10.001)).toBe('Коефіцієнт — більше 0 і не більше 10.');
    expect(coefficientError(0.1234)).toBe('Не більше трьох знаків після коми.');
    expect(coefficientError(0.001)).toBeNull();
    expect(coefficientError(10)).toBeNull();
    expect(draftErrors(withDraft(new Map(), NETS, Number.NaN)).get('a')).toBe('Вкажіть коефіцієнт.');
    expect(draftErrors(withDraft(new Map(), NETS, null)).size).toBe(0);
  });

  it('reconcile keeps drafts on current versions and names the dropped rows', () => {
    const drafts = withDraft(withDraft(new Map(), NETS, 0.7), DB, 0.4);
    const fresh = { ...dto, rows: [{ ...NETS, version: 4 }, DB] };
    const result = reconcile(fresh, drafts);
    expect([...result.drafts.keys()]).toEqual(['b']);
    expect(result.dropped).toEqual(['Компʼютерні мережі']);
    expect(reconcile({ ...dto, rows: [DB] }, drafts).dropped).toEqual(['дисципліна, якої вже немає']);
  });

  it('previous semester values and server row errors map back to disciplines', () => {
    expect(previousValues(dto.rows)).toEqual(new Map([['a', 0.5]]));
    const drafts = withValues(new Map(), dto.rows, previousValues(dto.rows));
    expect(drafts.get('a')).toEqual({ value: 0.5, baseVersion: 3 });
    const sent = [{ disciplineId: 'b', coefficient: 20, version: null }];
    expect(serverRowErrors({ 'rows[0].coefficient': 'Завеликий.', course: 'x' }, sent)).toEqual(new Map([['b', 'Завеликий.']]));
  });
});

describe('scheme draft', () => {
  it('an emptied field is NaN, reported, still equal to itself, and sent as null', () => {
    const draft = { ...DEFAULT_SCHEME, extraCap: numberOrNaN(null) };
    expect(schemeErrors(draft).extraCap).toBeTruthy();
    expect(sameScheme(draft, { ...draft })).toBe(true);
    expect(sameScheme(draft, DEFAULT_SCHEME)).toBe(false);
    expect(toWire(draft).extraCap).toBeNull();
  });

  it('fundings compare as a set', () => {
    const a = { ...DEFAULT_SCHEME, admission: { ...DEFAULT_SCHEME.admission, fundings: ['REGIONAL_ORDER', 'CONTRACT'] } };
    const b = { ...DEFAULT_SCHEME, admission: { ...DEFAULT_SCHEME.admission, fundings: ['CONTRACT', 'REGIONAL_ORDER'] } };
    expect(sameScheme(a as typeof DEFAULT_SCHEME, b as typeof DEFAULT_SCHEME)).toBe(true);
  });

  it('tie-break rules: toggle, raise, rows in order', () => {
    expect(toggleTieBreak(['ACADEMIC', 'EXTRA_RAW'], 'ACADEMIC', false)).toEqual(['EXTRA_RAW']);
    expect(toggleTieBreak(['EXTRA_RAW'], 'ACADEMIC', true)).toEqual(['EXTRA_RAW', 'ACADEMIC']);
    expect(raiseTieBreak(['ACADEMIC', 'EXTRA_RAW'], 'EXTRA_RAW')).toEqual(['EXTRA_RAW', 'ACADEMIC']);
    expect(raiseTieBreak(['ACADEMIC', 'EXTRA_RAW'], 'ACADEMIC')).toEqual(['ACADEMIC', 'EXTRA_RAW']);
    expect(tieBreakRows(['EXTRA_RAW'])).toEqual([
      { rule: 'EXTRA_RAW', active: true },
      { rule: 'ACADEMIC', active: false },
    ]);
  });
});
