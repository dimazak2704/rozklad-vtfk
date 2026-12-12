import { describe, expect, it } from 'vitest';
import type { ClassroomRowDto } from '@/api/classroom';
import { ApiError } from '@/api/errors';
import {
  createLabel,
  currentYears,
  fromError,
  fromResult,
  missingRows,
  renderTemplate,
  runSentence,
  runSummary,
  startRun,
  stopRemaining,
  summarySentence,
  templateProblem,
  yearsLabel,
  type RunRow,
} from './model';

const link = {
  courseId: '1',
  name: 'X',
  enrollmentCode: 'abc1def',
  alternateLink: null,
  state: 'ACTIVE',
  curatorState: 'SKIPPED',
  provider: 'FAKE',
  demo: true,
  createdBySystem: true,
  teacher: null,
  createdAt: '2026-09-01T00:00:00Z',
  createdBy: 'k',
  version: 0,
} as const;

function row(id: string, linked: boolean, canManage = true): ClassroomRowDto {
  return {
    gradebookId: id,
    group: { id: 'g', code: '4КІ1' },
    discipline: {
      id: `d${id}`,
      shortName: id,
      name: `Дисципліна ${id}`,
    },
    role: canManage ? 'OWNER' : 'VIEWER',
    canManage,
    plannedName: `Дисципліна ${id} · 4КІ1 · 2026/27`,
    link: linked ? { ...link } : null,
  };
}

describe('підсумок і відсутні класи', () => {
  it('речення за кількістю: жодного, частина, усі, один журнал', () => {
    expect(summarySentence([])).toBe('Журналів у цьому семестрі немає.');
    expect(summarySentence([row('a', false), row('b', false)])).toBe('Жоден журнал ще не має класу.');
    expect(summarySentence([row('a', false)])).toBe('Журнал ще не має класу.');
    expect(summarySentence([row('a', true), row('b', false), row('c', false)])).toBe('Класи є в 1 з 3\u00a0журналів.');
    expect(summarySentence([row('a', true), row('b', true)])).toBe('Усі журнали мають класи.');
    expect(summarySentence([row('a', true)])).toBe('Журнал має клас.');
  });

  it('відсутні — лише мої журнали без класу', () => {
    const rows = [row('a', true), row('b', false), row('c', false, false)];
    expect(missingRows(rows).map((r) => r.gradebookId)).toEqual(['b']);
  });

  it('підпис кнопки з відмінком', () => {
    expect(createLabel(1)).toBe('Створити клас');
    expect(createLabel(3)).toBe('Створити 3\u00a0класи');
    expect(createLabel(5)).toBe('Створити 5\u00a0класів');
  });
});

describe('шаблон назви', () => {
  const values = {
    discipline: 'Сучасні технології проєктування',
    group: '4КІ1',
    years: '2026/27',
  };

  it('підставляє заготовки й прибирає зайві пробіли', () => {
    expect(renderTemplate('{discipline} · {group} · {years}', values)).toBe('Сучасні технології проєктування · 4КІ1 · 2026/27');
    expect(renderTemplate('  {group}   {years} ', values)).toBe('4КІ1 2026/27');
  });

  it('помилки: порожньо, невідома заготовка, непарні дужки, задовго', () => {
    expect(templateProblem('')).toBe('Вкажіть шаблон.');
    expect(templateProblem('', { required: false })).toBeNull();
    expect(templateProblem('{teacher} · {group}')).toMatch(/^Невідома заготовка \{teacher\}/);
    expect(templateProblem('{group')).toMatch(/парами/);
    expect(templateProblem('group}')).toMatch(/парами/);
    expect(templateProblem('{{group}}')).toMatch(/парами/);
    expect(templateProblem('a'.repeat(301))).toBe('Не довше 300 символів.');
    expect(templateProblem('{discipline} · {group} · {years}')).toBeNull();
  });

  it('навчальний рік коротко і за датою', () => {
    expect(yearsLabel('2026/2027')).toBe('2026/27');
    expect(yearsLabel('2026-2027')).toBe('2026/27');
    expect(yearsLabel('інший')).toBe('інший');
    expect(currentYears('2026-12-12')).toBe('2026/27');
    expect(currentYears('2027-03-01')).toBe('2026/27');
    expect(currentYears('2027-09-01')).toBe('2027/28');
    expect(currentYears('2099-09-01')).toBe('2099/00');
  });
});

describe('хід створення', () => {
  const run = (): RunRow[] => startRun([row('a', false), row('b', false), row('c', false)]);

  it('результати рядків: створено з кодом, уже був, помилка, без результату', () => {
    const [a] = run();
    expect(
      fromResult(a!, {
        gradebookId: 'a',
        status: 'CREATED',
        link: { ...link },
        code: null,
        message: null,
      }),
    ).toMatchObject({ status: 'created', code: 'abc1def', name: 'X' });
    expect(
      fromResult(a!, {
        gradebookId: 'a',
        status: 'ALREADY_LINKED',
        link: { ...link },
        code: null,
        message: null,
      }),
    ).toMatchObject({ status: 'existing' });
    expect(
      fromResult(a!, {
        gradebookId: 'a',
        status: 'FAILED',
        link: null,
        code: 'X',
        message: 'Немає пошти',
      }),
    ).toMatchObject({ status: 'failed', message: 'Немає пошти' });
    expect(fromResult(a!, undefined)).toMatchObject({ status: 'failed' });
  });

  it('квота Google, недоступність і мережа зупиняють решту; помилка одного рядка — ні', () => {
    expect(fromError(new ApiError({ status: 429, code: 'CLASSROOM_RATE_LIMITED' })).stopAll).toBe(true);
    expect(
      fromError(
        new ApiError({
          status: 503,
          code: 'CLASSROOM_UNAVAILABLE',
          detail: 'Google не відповідає.',
        }),
      ),
    ).toEqual({ message: 'Google не відповідає.', stopAll: true });
    expect(
      fromError(
        new ApiError({
          status: 409,
          code: 'CLASSROOM_GRANT_REQUIRED',
          detail: 'Підключіть',
        }),
      ).stopAll,
    ).toBe(true);
    expect(fromError(new ApiError({ status: 0, kind: 'network' })).stopAll).toBe(true);
    expect(
      fromError(
        new ApiError({
          status: 403,
          code: 'CLASSROOM_READ_ONLY',
          detail: 'Лише власник',
        }),
      ),
    ).toEqual({ message: 'Лише власник', stopAll: false });
  });

  it('підсумок під час роботи й після', () => {
    let current = run();
    expect(runSentence(current)).toBe('Створюємо 1 з 3…');
    current = current.map((r, i) => (i === 0 ? { ...r, status: 'created' as const } : r));
    expect(runSentence(current)).toBe('Створюємо 2 з 3…');
    current = current.map((r, i) => (i === 1 ? { ...r, status: 'failed' as const } : r));
    current = stopRemaining(current, 'Не створено.');
    expect(runSummary(current)).toMatchObject({
      finished: true,
      created: 1,
      failed: 1,
      stopped: 1,
    });
    expect(runSentence(current)).toBe('Створено 1 клас, 1 не вдалося, 1 не створено.');
    expect(runSentence(run().map((r) => ({ ...r, status: 'existing' as const })))).toBe('3\u00a0класи уже були.');
  });
});
