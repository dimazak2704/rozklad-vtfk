import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import { ifMatch, insightPaths, type GroupGradesDto, type GroupLabelsDto, type NoteDto, type RulesPreviewDto, type StudentLabelDto } from '@/api/curator';
import type { ApiError } from '@/api/errors';
import { ACTIVE_SEMESTER, groupNamed } from '../fixtures';
import { mockId } from '../ids';
import { MOCK_LABEL_OPTION_IDS } from './curator-insight';

const failure = (promise: Promise<unknown>) => promise.then(() => null, (e: unknown) => e as ApiError);
const group = groupNamed('4КІ1');
const semesterId = ACTIVE_SEMESTER.id;

type WireRisks = { students: number; atRisk: number; byRule: Record<string, number>; rows: Array<{ student: { id: string }; atRisk: boolean; reasons: Array<{ rule: string; text: string }>; level: string; noteCount: number }> };

afterEach(() => {
  vi.useRealTimers();
});

const risks = () => api.get<WireRisks>(insightPaths.risks(group.id), { semesterId });

// форма відповідей — контракт 2-5a (`CuratorInsightDtos`); сторінки читають саме її

describe('мок-API: успішність і ризики куратора', () => {
  it('зведення: дисципліни зі шкалою, клітинка на студента, 12-бальна має п’ятибальний еквівалент', async () => {
    const grades = await api.get<GroupGradesDto>(insightPaths.grades(group.id), { semesterId });
    expect(grades.disciplines.length).toBeGreaterThan(1);
    expect(grades.disciplines.some((d) => d.scale === 'TWELVE')).toBe(true);
    expect(grades.rows.length).toBeGreaterThan(20);
    for (const row of grades.rows) expect(row.cells).toHaveLength(grades.disciplines.length);
    const twelve = grades.disciplines.findIndex((d) => d.scale === 'TWELVE');
    const cell = grades.rows.map((r) => r.cells[twelve]).find((c) => c !== null);
    expect(cell?.averageFive).toBeLessThanOrEqual(5);
    expect(grades.disciplineAverages).toHaveLength(grades.disciplines.length);
  });

  it('ризики: усі студенти семестру, причини реченням з порогом, лічильники за правилами', async () => {
    const body = await risks();
    expect(body.rows).toHaveLength(body.students);
    expect(body.atRisk).toBe(body.rows.filter((r) => r.atRisk).length);
    const weak = body.rows.find((r) => r.reasons.some((x) => x.rule === 'TWOS'));
    expect(weak?.reasons.find((x) => x.rule === 'TWOS')?.text).toMatch(/незадовільн\S+ оцін\S+ \(поріг — 2\)/);
    expect(body.byRule.TWOS).toBeGreaterThan(0);
    expect(body.rows.every((r) => ['NONE', 'WARN', 'CRITICAL'].includes(r.level))).toBe(true);
  });

  it('чужа група — 404, як на сервері', async () => {
    const error = await failure(api.get(insightPaths.risks(mockId('group', 'чужа')), { semesterId }));
    expect(error?.status).toBe(404);
  });

  it('картка студента не з моїх груп — 404', async () => {
    const error = await failure(api.get(insightPaths.card(mockId('student', 'нема')), { semesterId }));
    expect(error?.status).toBe(404);
  });
});

describe('мок-API: нотатки куратора', () => {
  it('створення, зміна з If-Match, 428 без версії, 409 на застарілу, видалення', async () => {
    const studentId = (await risks()).rows[5]?.student.id as string;
    const created = await api.post<NoteDto>(insightPaths.notes(group.id, studentId), { body: '  Демо-дані: розмова з батьками  ' });
    expect(created).toMatchObject({ body: 'Демо-дані: розмова з батьками', mine: true, version: 0 });

    const missing = await failure(api.put(insightPaths.note(group.id, created.id), { body: 'інше' }));
    expect(missing?.status).toBe(428);
    const changed = await api.put<NoteDto>(insightPaths.note(group.id, created.id), { body: 'Демо-дані: оновлено' }, { headers: ifMatch(0) });
    expect(changed.version).toBe(1);
    const stale = await failure(api.delete(insightPaths.note(group.id, created.id), { headers: ifMatch(0) }));
    expect(stale?.status).toBe(409);
    await api.delete(insightPaths.note(group.id, created.id), { headers: ifMatch(1) });
    const after = await api.get<{ items: NoteDto[] }>(insightPaths.notes(group.id, studentId));
    expect(after.items.some((n) => n.id === created.id)).toBe(false);
  });

  it('порожня й задовга нотатка — помилки поля body', async () => {
    const studentId = (await risks()).rows[6]?.student.id as string;
    const blank = await failure(api.post(insightPaths.notes(group.id, studentId), { body: '   ' }));
    expect(blank?.errors[0]).toMatchObject({ field: 'body', message: 'Напишіть текст нотатки.' });
    const long = await failure(api.post(insightPaths.notes(group.id, studentId), { body: 'а'.repeat(2001) }));
    expect(long?.errors[0]?.field).toBe('body');
  });
});

describe('мок-API: мітки групи й живий підрахунок правил', () => {
  it('мітка в усіх журналах групи: додати, повтор — помилка поля, зняти з версією', async () => {
    const studentId = (await risks()).rows[9]?.student.id as string;
    const saved = await api.post<StudentLabelDto>(insightPaths.labels(group.id), { studentId, labelId: MOCK_LABEL_OPTION_IDS.headman, semesterId, validFrom: null, validTo: null });
    expect(saved).toMatchObject({ groupWide: true, editable: true, name: 'Староста', validFrom: ACTIVE_SEMESTER.startsOn });
    const again = await failure(api.post(insightPaths.labels(group.id), { studentId, labelId: MOCK_LABEL_OPTION_IDS.headman }));
    expect(again?.errors[0]?.field).toBe('labelId');
    const list = await api.get<GroupLabelsDto>(insightPaths.labels(group.id), { semesterId });
    expect(list.options.length).toBeGreaterThan(1);
    expect(list.items.some((l) => l.id === saved.id)).toBe(true);
    await api.delete(insightPaths.label(group.id, saved.id), { headers: ifMatch(0), query: { semesterId } });
  });

  it('кінець дії раніше початку — помилка validTo', async () => {
    const studentId = (await risks()).rows[10]?.student.id as string;
    const error = await failure(api.post(insightPaths.labels(group.id), { studentId, labelId: MOCK_LABEL_OPTION_IDS.schedule, validFrom: '2026-10-10', validTo: '2026-10-01' }));
    expect(error?.errors[0]?.field).toBe('validTo');
  });

  it('суворіші правила зачіпають більше студентів; другий поріг ≤ першого — 400', async () => {
    const draft = (twosMin: number, averageBelow: number) => ({
      absenceWarnHours: 20,
      absenceCriticalHours: 40,
      thresholdScope: 'SEMESTER',
      risk: { twosMin, notCertifiedMin: 1, averageBelow, absenceLevel: 'WARN', debtsMin: 1 },
    });
    const loose = await api.post<RulesPreviewDto>(insightPaths.rulesPreview, draft(100, 1));
    const strict = await api.post<RulesPreviewDto>(insightPaths.rulesPreview, draft(1, 4.5));
    expect(strict.atRisk).toBeGreaterThan(loose.atRisk);
    expect(strict.students).toBe(loose.students);
    const bad = await failure(api.post(insightPaths.rulesPreview, { ...draft(2, 3), absenceCriticalHours: 10 }));
    expect(bad?.status).toBe(400);
  });
});
