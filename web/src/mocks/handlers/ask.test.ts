import { afterEach, describe, expect, it } from 'vitest';
import type { AskResultDto, CompleteQueryDsl, DraftDto, InterpretDto } from '@/api/ask-model';
import type { AssistPurposesDto } from '@/api/assist';
import { api } from '@/api/client';
import { isApiError, type ApiError } from '@/api/errors';
import { findGroupByCode, GROUPS } from '../fixtures';
import { askMockKit } from './ask';
import { setMockStandTime } from './meta';

async function failure(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (isApiError(error)) return error;
    throw error;
  }
  throw new Error('очікували помилку');
}

const interpret = (q: string) => api.get<InterpretDto>('/assist/query', { q });

async function enableDrafts() {
  const list = await api.get<AssistPurposesDto>('/admin/assist/purposes');
  await api.put('/admin/assist/purposes', { version: list.version, purposes: [{ purpose: 'TEXT_DRAFT', enabled: true }] });
}

describe('мок питань і чернеток (core assist, 3-7a)', () => {
  afterEach(() => setMockStandTime(null));

  it('«хто має більше 20 год пропусків у 4КІ1 за жовтень» → повний запит правилами, таблиця з іменами', async () => {
    setMockStandTime('2026-11-20T08:00:00Z');
    const answer = await interpret('хто має більше 20 год пропусків у 4КІ1 за жовтень');
    const group = findGroupByCode('4КІ1');
    expect(answer).toMatchObject({
      source: 'RULES',
      complete: true,
      clarification: null,
      dsl: {
        metric: 'ABSENCE_HOURS',
        scope: { groupId: group?.id, disciplineId: null, studentId: null },
        period: { from: '2026-10-01', to: '2026-10-31' },
        comparator: 'GT',
        threshold: 20,
        groupBy: 'STUDENT',
        order: 'DESC',
        limit: 100,
      },
    });
    expect(answer.interpretation.chips.map((c) => c.field)).toEqual(['metric', 'group', 'period', 'threshold', 'groupBy', 'order']);
    expect(answer.options?.groups.map((g) => g.code)).toContain('4КІ1');

    const result = await api.post<AskResultDto>('/assist/query/run', answer.dsl);
    expect(result.rows.length).toBeGreaterThanOrEqual(3);
    expect(result.rows.every((row) => row.value > 20 && row.student !== null)).toBe(true);
    expect(result.rows.map((r) => r.value)).toEqual([...result.rows.map((r) => r.value)].sort((a, b) => b - a));
    expect(result.columns.map((c) => c.key)).toEqual(['student', 'value', 'secondary']);
    expect(result.total).toBe(result.rows.length);
  });

  it('незрозуміле питання — неповний запит з уточненням і AI_DISABLED (ціль NL_QUERY типово вимкнена)', async () => {
    const answer = await interpret('як справи в 4КІ1');
    expect(answer.complete).toBe(false);
    expect(answer.dsl.metric).toBeNull();
    expect(answer.clarification).toMatch(/що порахувати/);
    expect(answer.notices.map((n) => n.code)).toEqual(['AI_DISABLED']);
  });

  it('чужа група — 403 ASSIST_SCOPE_FORBIDDEN з кодом групи; порожнє питання — 400 за полем q', async () => {
    const readable = new Set(askMockKit.readableGroups().map((r) => r.group.id));
    const foreign = GROUPS.find((g) => !readable.has(g.id));
    if (!foreign) throw new Error('у мок-каталозі має бути чужа група');
    const other = await failure(interpret(`пропуски ${foreign.code}`));
    expect(other.status).toBe(403);
    expect(other.code).toBe('ASSIST_SCOPE_FORBIDDEN');
    expect(other.message).toContain(foreign.code);
    const blank = await failure(api.get('/assist/query', { q: ' ' }));
    expect(blank.status).toBe(400);
    expect(blank.fieldErrors()).toHaveProperty('q');
  });

  it('run: неповний запит — 400 з полями; ліміт обрізає рядки й ставить truncated', async () => {
    const bad = await failure(api.post('/assist/query/run', { metric: 'ABSENCE_HOURS', comparator: 'GT', threshold: null }));
    expect(bad.status).toBe(400);
    expect(Object.keys(bad.fieldErrors())).toEqual(expect.arrayContaining(['scope.groupId', 'period.from', 'threshold', 'limit']));

    const group = findGroupByCode('4КІ1');
    const dsl: CompleteQueryDsl = {
      metric: 'ABSENCE_HOURS',
      scope: { groupId: group?.id ?? '', disciplineId: null, studentId: null },
      period: { from: '2026-09-01', to: '2026-10-31' },
      comparator: null,
      threshold: null,
      groupBy: 'STUDENT',
      order: 'DESC',
      limit: 3,
    };
    const top = await api.post<AskResultDto>('/assist/query/run', dsl);
    expect(top.rows).toHaveLength(3);
    expect(top.truncated).toBe(true);
    expect(top.total).toBeGreaterThan(3);

    const ghost = await failure(api.post('/assist/query/run', { ...dsl, scope: { ...dsl.scope, studentId: '00000000-0000-4000-8000-000000000000' }, groupBy: 'DISCIPLINE' }));
    expect(ghost.status).toBe(404);
    expect(ghost.code).toBe('ASSIST_STUDENT_NOT_FOUND');
  });

  it('чернетка: ціль вимкнено — 503 AI_DISABLED; увімкнено — три різні варіанти з джерелом DEMO', async () => {
    const off = await failure(api.post('/assist/draft', { kind: 'GROUP_ANNOUNCEMENT', context: 'Завтра контрольна' }));
    expect(off.status).toBe(503);
    expect(off.code).toBe('AI_DISABLED');

    await enableDrafts();
    const draft = await api.post<DraftDto>('/assist/draft', { kind: 'GROUP_ANNOUNCEMENT', tone: 'FRIENDLY', context: 'Завтра контрольна' });
    expect(draft.source).toBe('DEMO');
    expect(draft.draft).toContain('Завтра контрольна');
    expect(new Set([draft.draft, ...draft.alternatives]).size).toBe(3);

    const empty = await failure(api.post('/assist/draft', { kind: 'GROUP_ANNOUNCEMENT', context: '  ' }));
    expect(empty.status).toBe(400);
    expect(empty.fieldErrors()).toHaveProperty('context');
  });
});
