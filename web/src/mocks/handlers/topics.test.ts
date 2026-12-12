import { beforeEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { ApiError } from '@/api/errors';
import type { AcceptResultDto, TopicImportResultDto, TopicPlanDto, TopicSuggestionsDto } from '@/api/topics';
import type { GradebookDto } from '@/api/types';
import { groupNamed, teacherNamed } from '../fixtures';
import { demoGradebookId, setMockGradebookViewer } from './gradebook';
import { setMockStandTime } from './meta';
import { parsePastedTopics } from './topics';

async function failure(request: Promise<unknown>): Promise<ApiError> {
  try {
    await request;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('Запит мав завершитися помилкою');
}

const STP = () => demoGradebookId('СТП');
const plan = (id: string) => api.get<TopicPlanDto>(`/me/journal/gradebooks/${id}/topic-plan`);
const suggestions = (id: string) => api.get<TopicSuggestionsDto>(`/me/journal/gradebooks/${id}/topic-suggestions`);

beforeEach(() => {
  setMockStandTime('2026-11-19T08:00:00Z');
  // Кренцін — власник СТП, без прав адміністратора: пише без причини
  setMockGradebookViewer({ teacherId: teacherNamed('Кренцін').id, admin: false });
});

describe('план тем (мок)', () => {

  it('план СТП скопійовано з програми; прогрес рахує відставання до сьогодні', async () => {
    expect((await api.get<GradebookDto>(`/me/journal/gradebooks/${STP()}`)).gradebook.role).toBe('OWNER');
    const current = await plan(STP());
    expect(current.editable).toBe(true);
    expect(current.items.length).toBe(16);
    expect(current.items.every((item) => item.source === 'PROGRAM')).toBe(true);
    expect(current.program).toMatchObject({ topics: 16 });
    expect(current.progress.topics).toBe(16);
    expect(current.progress.lagPairs).toBeGreaterThan(0);
  });

  it('PUT: увесь план з версією; застаріла версія — 409; невідомий id — 400', async () => {
    const current = await plan(STP());
    const [first, second, ...rest] = current.items;
    const saved = await api.put<TopicPlanDto>(`/me/journal/gradebooks/${STP()}/topic-plan`, {
      version: current.version,
      items: [second, first, ...rest].map((item) => ({ id: item?.id, section: item?.section, title: item?.title, kind: item?.kind, hours: item?.hours })),
    });
    expect(saved.version).toBe(current.version + 1);
    expect(saved.items[0]?.id).toBe(second?.id);
    const stale = await failure(api.put(`/me/journal/gradebooks/${STP()}/topic-plan`, { version: current.version, items: [] }));
    expect(stale.isStaleData).toBe(true);
    const unknown = await failure(
      api.put(`/me/journal/gradebooks/${STP()}/topic-plan`, { version: saved.version, items: [{ id: 'x', title: 'А', kind: 'LAB', hours: 2 }] }),
    );
    expect(unknown.errors[0]?.field).toBe('items[0].id');
  });

  it('вставка: попередній перегляд нічого не змінює, запис додає теми; порожній текст — 422', async () => {
    const current = await plan(STP());
    const text = 'Розділ 4. Додатково\nТема 17. Огляд — 4 год\nПідсумкове заняття';
    const preview = await api.post<TopicImportResultDto>(`/me/journal/gradebooks/${STP()}/topic-plan/paste`, { version: current.version, text }, { query: { dryRun: true } });
    expect(preview.applied).toBe(false);
    expect(preview.rows.map((r) => [r.section, r.title, r.hours, r.hoursGuessed])).toEqual([
      ['Розділ 4. Додатково', 'Огляд', 4, false],
      ['Розділ 4. Додатково', 'Підсумкове заняття', 2, true],
    ]);
    expect(preview.warnings).toHaveLength(1);
    expect((await plan(STP())).version).toBe(current.version);
    const applied = await api.post<TopicImportResultDto>(`/me/journal/gradebooks/${STP()}/topic-plan/paste`, { version: current.version, text }, { query: { dryRun: false } });
    expect(applied.plan?.items).toHaveLength(18);
    const none = await failure(
      api.post(`/me/journal/gradebooks/${STP()}/topic-plan/paste`, { version: applied.plan?.version, text: 'Усього\t54' }, { query: { dryRun: false } }),
    );
    expect(none.code).toBe('TOPIC_PASTE_EMPTY');
  });

  it('підказки: «Прийняти всі до сьогодні» пише теми в журнал, відставання зникає, майбутні лишаються привидами', async () => {
    const before = await suggestions(STP());
    const due = before.suggestions.filter((s) => s.date <= before.today);
    expect(due.length).toBeGreaterThan(0);
    expect(before.suggestions.some((s) => s.date > before.today)).toBe(true);
    const result = await api.post<AcceptResultDto>(`/me/journal/gradebooks/${STP()}/topic-suggestions/accept`, { version: before.planVersion, until: before.today });
    expect(result.accepted).toBe(due.length);
    const gradebook = await api.get<GradebookDto>(`/me/journal/gradebooks/${STP()}`);
    expect(gradebook.log.find((l) => l.columnId === due[0]?.columnId)?.topic).toBe(due[0]?.topic);
    const after = await suggestions(STP());
    expect(after.progress.lagPairs).toBe(0);
    expect(after.suggestions.every((s) => s.date > after.today)).toBe(true);
    expect(after.progress.coveredTopics).toBeGreaterThan(0);
  });

  it('прийняття без пар і дати — 400; зі старою версією плану — 409', async () => {
    const current = await suggestions(STP());
    expect((await failure(api.post(`/me/journal/gradebooks/${STP()}/topic-suggestions/accept`, { version: current.planVersion }))).errors[0]?.field).toBe('until');
    const stale = await failure(api.post(`/me/journal/gradebooks/${STP()}/topic-suggestions/accept`, { version: current.planVersion + 5, until: current.today }));
    expect(stale.status).toBe(409);
  });

  it('куратор читає план, але не пише: 403 JOURNAL_NOT_OWNER', async () => {
    setMockGradebookViewer({ teacherId: groupNamed('4КІ1').curator?.id ?? null, admin: false });
    const read = await plan(STP());
    expect(read.editable).toBe(false);
    const denied = await failure(api.put(`/me/journal/gradebooks/${STP()}/topic-plan`, { version: read.version, items: [] }));
    expect(denied).toMatchObject({ status: 403, code: 'JOURNAL_NOT_OWNER' });
  });

  it('адміністратор пише з причиною, без неї — 400 на reason; програми КМ немає — 422', async () => {
    setMockGradebookViewer({ teacherId: null, admin: true });
    const km = demoGradebookId('КМ');
    const current = await plan(km);
    expect(current).toMatchObject({ editable: true, writeNeedsReason: true, program: null, items: [] });
    const noReason = await failure(api.put(`/me/journal/gradebooks/${km}/topic-plan`, { version: current.version, items: [] }));
    expect(noReason.errors[0]?.field).toBe('reason');
    const missing = await failure(api.post(`/me/journal/gradebooks/${km}/topic-plan/import-program`, { version: current.version, reason: 'перевірка' }, { query: { dryRun: true } }));
    expect(missing.code).toBe('PROGRAM_TOPICS_MISSING');
  });
});

describe('parsePastedTopics', () => {
  it('рядки таблиці з табуляцією: назва — найдовша текстова клітинка, години — число; «Усього» пропускається', () => {
    const { rows, warnings } = parsePastedTopics('1\tВступ до курсу\t2\n2\tЛабораторна робота 1\t4\nУсього\t6', 2);
    expect(rows.map((r) => [r.title, r.hours, r.kind])).toEqual([
      ['Вступ до курсу', 2, 'LECTURE'],
      ['Лабораторна робота 1', 4, 'LAB'],
    ]);
    expect(warnings).toEqual([]);
  });
});
