import { describe, expect, it } from 'vitest';
import { ApiError } from '@/api/errors';
import type { DisciplineForecast, ForecastDto, PathDto } from '@/api/rating';
import {
  claimErrors,
  disciplineCaption,
  evidenceProblem,
  formatBytes,
  formatScore,
  gradeText,
  hasTries,
  nudgeGrade,
  exclusionSentence,
  pathSentence,
  readTarget,
  simulationRequest,
  targetSentence,
  withPoints,
  writeTarget,
  type WhatIf,
} from './forecast-model';

function discipline(patch: Partial<DisciplineForecast> = {}): DisciplineForecast {
  return {
    gradebookId: 'gb-1',
    discipline: { id: 'd-1', name: 'Кібербезпека', shortName: 'КБ' },
    scale: 'FIVE',
    scaleMin: 2,
    scaleMax: 5,
    source: 'AVERAGE',
    value: 4.2,
    kind: 'GRADE',
    grade: 4,
    fivePoint: 4,
    coefficient: 1,
    weighted: 4,
    note: 'GRADE',
    ...patch,
  } as DisciplineForecast;
}

function forecast(disciplines: DisciplineForecast[], approved = 0): ForecastDto {
  return {
    semester: { id: 'sem-1', name: 'I семестр', startsOn: '2026-09-01', endsOn: '2026-12-30' },
    label: 'прогноз',
    asOf: '2026-12-12',
    scheme: { academicMax: 90, extraCap: 10, totalCap: 100, decimals: 2 },
    score: { average: 4, academic: 72, extraRaw: approved, extraApplied: approved, total: 72 + approved, admitted: true, exclusions: [] },
    funding: null,
    fundingEligible: null,
    extras: { approved, pending: 0, pendingCount: 0 },
    disciplines,
  };
}

const tries = (grades: [string, number][], extraPoints: number | null = null, target: number | null = null): WhatIf => ({
  grades: new Map(grades),
  extraPoints,
  target,
});

describe('numbers in Ukrainian', () => {
  it('rounds scores half up with a comma and declines points', () => {
    expect(formatScore(72.405)).toBe('72,41');
    expect(formatScore(80, 1)).toBe('80,0');
    expect(withPoints(1)).toBe('1 бал');
    expect(withPoints(3)).toBe('3 бали');
    expect(withPoints(5)).toBe('5 балів');
    expect(withPoints(12)).toBe('12 балів');
    expect(withPoints(21)).toBe('21 бал');
    expect(withPoints(2.75)).toBe('2,75 бала');
  });

  it('formats file sizes', () => {
    expect(formatBytes(200)).toBe('1 КБ');
    expect(formatBytes(830 * 1024)).toBe('830 КБ');
    expect(formatBytes(2.4 * 1024 * 1024)).toBe('2,4 МБ');
  });
});

describe('steppers', () => {
  it('moves a five-point grade by one and clamps at the scale', () => {
    const d = discipline();
    expect(nudgeGrade(d, 4, 1)).toBe(5);
    expect(nudgeGrade(d, 5, 1)).toBe(5);
    expect(nudgeGrade(d, 2, -1)).toBe(2);
  });

  it('snaps a hundred-point grade to the step of five', () => {
    const d = discipline({ scale: 'HUNDRED', scaleMin: 0, scaleMax: 100 });
    expect(nudgeGrade(d, 73, 1)).toBe(75);
    expect(nudgeGrade(d, 73, -1)).toBe(70);
    expect(nudgeGrade(d, 98, 1)).toBe(100);
  });

  it('starts «на» or an empty discipline from the lowest grade', () => {
    expect(nudgeGrade(discipline({ kind: 'NOT_CERTIFIED', grade: null }), null, 1)).toBe(2);
  });

  it('names every kind and explains where a forecast comes from', () => {
    expect(gradeText(discipline())).toBe('4');
    expect(gradeText(discipline({ kind: 'NOT_CERTIFIED', grade: null }))).toBe('на');
    expect(gradeText(discipline({ kind: 'CREDITED', grade: null }))).toBe('зар');
    expect(gradeText(discipline({ kind: 'MISSING', grade: null }))).toBe('—');
    expect(disciplineCaption(discipline({ source: 'CONTROL_PERIODS', coefficient: 1.5 }))).toBe('за КП · коеф. 1,5');
    expect(disciplineCaption(discipline({ scale: 'TWELVE', source: 'NONE' }))).toBe('оцінок ще немає · оцінка з 12');
  });
});

describe('simulation request', () => {
  const f = forecast([discipline(), discipline({ gradebookId: 'gb-2', grade: 3 })], 2);

  it('asks nothing without tries or a target', () => {
    expect(simulationRequest(f, tries([]))).toBeNull();
    // back to the forecast grade is no try at all
    expect(simulationRequest(f, tries([['gb-1', 4]], 2))).toBeNull();
    expect(hasTries(f, tries([['gb-1', 4]]))).toBe(false);
  });

  it('sends only changed grades, changed extra points and the target', () => {
    expect(simulationRequest(f, tries([['gb-1', 4], ['gb-2', 4]], 5, 80))).toEqual({
      semesterId: 'sem-1',
      grades: [{ gradebookId: 'gb-2', grade: 4 }],
      extraPoints: 5,
      target: 80,
    });
    expect(simulationRequest(f, tries([], null, 80))).toEqual({ semesterId: 'sem-1', grades: [], target: 80 });
    expect(hasTries(f, tries([], 3))).toBe(true);
  });
});

describe('target', () => {
  it('defaults to 80 % of the cap and ignores junk in storage', () => {
    expect(readTarget(100, window.localStorage)).toBe(80);
    window.localStorage.setItem('rozklad.rating.target', 'abc');
    expect(readTarget(100, window.localStorage)).toBe(80);
    window.localStorage.setItem('rozklad.rating.target', '150');
    expect(readTarget(100, window.localStorage)).toBe(80);
    writeTarget(86, window.localStorage);
    expect(readTarget(100, window.localStorage)).toBe(86);
  });

  it('survives a storage that refuses to write', () => {
    const broken = { setItem: () => { throw new Error('quota'); }, getItem: () => null } as unknown as Storage;
    expect(() => writeTarget(90, broken)).not.toThrow();
    expect(readTarget(100, null)).toBe(80);
  });

  it('says how far the target is', () => {
    expect(targetSentence(77.25, 80)).toBe('До цілі 80 бракує 2,75 бала.');
    expect(targetSentence(80, 80)).toBe('Рівно на цілі 80.');
    expect(targetSentence(81, 80)).toBe('Ви вище цілі 80 на 1 бал.');
  });
});

describe('shortest path sentence', () => {
  const path = (patch: Partial<PathDto>): PathDto => ({ target: 80, reachable: true, total: 80.25, steps: [], blockers: [], ...patch }) as PathDto;
  const step = { gradebookId: 'gb-1', discipline: { id: 'd', name: 'КБ', shortName: 'КБ' }, from: 3, to: 4, gain: 1 } as unknown as PathDto['steps'][number];

  it('covers reached, reachable, unreachable and blocked', () => {
    expect(pathSentence(path({}))).toBe('Ціль досягнута: підтягувати нічого не треба.');
    expect(pathSentence(path({ steps: [step, step] }))).toBe('Досить підтягнути 2 дисципліни — і буде 80,25.');
    expect(pathSentence(path({ steps: [step], reachable: false, total: 78 }))).toBe('Навіть після цього буде 78,00 — до цілі не вистачить.');
    expect(pathSentence(path({ reachable: false }))).toBe('Навіть найвищі оцінки не дотягують до цієї цілі.');
    expect(pathSentence(path({ blockers: ['FUNDING'] }))).toBe('Оцінками цього не виправити: ви навчаєтеся не за бюджетом.');
  });
});

describe('exclusion sentence', () => {
  it('speaks to the student in the second person', () => {
    expect(exclusionSentence([])).toBeNull();
    expect(exclusionSentence(['NOT_CERTIFIED', 'MISSING'])).toBe(
      'Зараз ви не потрапляєте до рейтингу: у вас є «на», не всі ваші оцінки виставлені.',
    );
  });
});

describe('claim evidence and errors', () => {
  const file = (size: number, type: string) => new File([new Uint8Array(size)], 'f', { type });

  it('checks size and type before upload', () => {
    expect(evidenceProblem(file(1000, 'image/png'))).toBeNull();
    expect(evidenceProblem(file(1000, 'application/pdf'))).toBeNull();
    expect(evidenceProblem(file(0, 'image/png'))).toBe('Файл порожній. Оберіть інший.');
    expect(evidenceProblem(file(1000, 'image/gif'))).toBe('Додайте фото (JPEG чи PNG) або PDF.');
    expect(evidenceProblem(file(5 * 1024 * 1024 + 1, 'image/jpeg'))).toMatch(/завеликий/);
  });

  it('maps server errors back to the step they belong to', () => {
    expect(claimErrors(new ApiError({ status: 400, errors: [{ field: 'title', message: 'Порожньо' }] })).fields).toEqual({ title: 'Порожньо' });
    expect(claimErrors(new ApiError({ status: 422, code: 'RATING_CLAIM_DEADLINE_PASSED', detail: 'Строк минув' })).fields.achievedOn).toBeTruthy();
    expect(claimErrors(new ApiError({ status: 422, code: 'RATING_EVIDENCE_UNSUPPORTED', detail: 'Не той файл' })).fields.evidence).toBeTruthy();
    expect(claimErrors(new ApiError({ status: 413 })).fields.evidence).toBe('Доказ має бути не більшим за 5 МБ.');
    const other = claimErrors(new ApiError({ status: 503 }));
    expect(other.fields).toEqual({});
    expect(other.form).toBeTruthy();
    expect(claimErrors(new Error('offline')).form).toBe('Заявку не надіслано. Спробуйте ще раз.');
  });
});
