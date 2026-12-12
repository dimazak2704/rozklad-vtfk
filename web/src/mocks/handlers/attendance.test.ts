import { describe, expect, it } from 'vitest';
import type { JournalNowDto, JournalTodayDto } from '@/api/attendance';
import { api } from '@/api/client';
import { ApiError } from '@/api/errors';
import type { GradebookColumnDto, GradebookDto, GradebookEntryBatchResponse, GradebookSummaryDto } from '@/api/types';
import { buildNow, type NowSource } from './attendance';
import { demoGradebookId } from './gradebook';
import { setMockStandTime } from './meta';

/** Понеділок 30.11.2026: у Кренціна 2 пара СТП з 4КІ1 (09:40–10:40), 1 пару КМ веде Колесник. */
const MONDAY_10 = '2026-11-30T08:00:00Z';

async function failure(request: Promise<unknown>): Promise<ApiError> {
  try {
    await request;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('Запит мав завершитися помилкою');
}

describe('GET /me/journal/now', () => {
  it('посеред пари віддає поточну пару одним списком: стовпець журналу, студенти групи й їхні клітинки', async () => {
    setMockStandTime(MONDAY_10);
    const now = await api.get<JournalNowDto>('/me/journal/now');
    expect(now).toMatchObject({ state: 'CURRENT', date: '2026-11-30' });
    expect(now.pair).toMatchObject({ date: '2026-11-30', number: 2, startsAt: '09:40', endsAt: '10:40', state: 'CURRENT', discipline: { shortName: 'СТП' } });
    expect(now.pair?.lessons).toEqual([
      expect.objectContaining({ gradebookId: demoGradebookId('СТП'), role: 'OWNER', writable: true, readOnlyReason: null, discipline: expect.objectContaining({ shortName: 'СТП' }) }),
    ]);
    // у групі на дату пари: студент, переведений з групи раніше, у список не потрапляє
    expect(now.pair?.students.length).toBeGreaterThan(20);
    // номер — як у журналі групи (позиція), за зростанням
    const positions = now.pair!.students.map((s) => s.position);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(positions[0]).toBe(1);
    expect(now.pair?.students.every((s) => s.group.code === '4КІ1')).toBe(true);
    expect(now.pair?.marks.map((m) => m.code)).toEqual(expect.arrayContaining(['н', 'в']));
    expect(now.pair?.marks.some((m) => m.foreign)).toBe(false);
  });

  it('до своєї пари віддає наступну, ще закриту для запису (чужа 1 пара — не моя)', async () => {
    setMockStandTime('2026-11-30T07:00:00Z');
    const now = await api.get<JournalNowDto>('/me/journal/now');
    expect(now).toMatchObject({ state: 'NEXT', pair: { state: 'NEXT', number: 2 } });
    expect(now.pair?.lessons[0]).toMatchObject({ writable: false, readOnlyReason: 'PAIR_NOT_STARTED' });
  });

  it('після останньої пари дня шукає наступний день з моїми парами', async () => {
    setMockStandTime('2026-11-30T09:00:00Z');
    const now = await api.get<JournalNowDto>('/me/journal/now');
    expect(now).toMatchObject({ state: 'NEXT', pair: { date: '2026-12-01', number: 3, state: 'NEXT' } });
  });

  it('у канікули на два тижні вперед пар немає — NONE без пари', async () => {
    setMockStandTime('2026-12-30T12:00:00Z');
    const now = await api.get<JournalNowDto>('/me/journal/now');
    expect(now).toEqual({ state: 'NONE', serverTime: expect.any(String), date: '2026-12-30', pair: null });
  });

  it('з columnId відкриває саме цю пару, і пару заміни теж; чужий стовпець — 404', async () => {
    setMockStandTime(MONDAY_10);
    const km = await api.get<GradebookDto>(`/me/journal/gradebooks/${demoGradebookId('КМ')}`);
    const substitute = km.columns.find((c) => c.date === '2026-11-12' && c.kind === 'LESSON') as GradebookColumnDto;
    const now = await api.get<JournalNowDto>('/me/journal/now', { columnId: substitute.id });
    // минула пара заміни: відкривається за посиланням; вона вже почалась — CURRENT, сама пара — PAST
    expect(now).toMatchObject({ state: 'CURRENT', pair: { date: '2026-11-12', state: 'PAST', lessons: [{ role: 'SUBSTITUTE', columnId: substitute.id }] } });

    const foreign = km.columns.find((c) => c.date === '2026-11-30' && c.kind === 'LESSON') as GradebookColumnDto;
    expect((await failure(api.get('/me/journal/now', { columnId: foreign?.id ?? 'unknown' }))).status).toBe(404);
  });

  it('запис звичайним пакетом журналу одразу видно в парі', async () => {
    setMockStandTime(MONDAY_10);
    const before = await api.get<JournalNowDto>('/me/journal/now');
    const row = before.pair!.students[0]!;
    const response = await api.post<GradebookEntryBatchResponse>(`/me/journal/gradebooks/${row.gradebookId}/entries/batch`, {
      atomic: false,
      source: 'PHONE',
      ops: [{ opId: 'op-now-1', columnId: row.columnId, studentId: row.student.id, baseVersion: row.entry?.version ?? null, markCode: 'н' }],
    });
    expect(response.results[0]?.status).toBe('APPLIED');
    const after = await api.get<JournalNowDto>('/me/journal/now');
    const absent = before.pair!.marks.find((m) => m.code === 'н')!;
    expect(after.pair!.students[0]?.entry).toMatchObject({ markId: absent.id, columnId: row.columnId, studentId: row.student.id });
    expect(after.pair!.lessons[0]!.revision).toBeGreaterThan(before.pair!.lessons[0]!.revision);
    expect(after.pair!.lessons[0]!.entryCount).toBe(before.pair!.lessons[0]!.entryCount + (row.entry ? 0 : 1));

    const today = await api.get<JournalTodayDto>('/me/journal/today');
    expect(today.pairs[0]).toMatchObject({ absentCount: 1, studentCount: after.pair!.students.length });
  });
});

describe('GET /me/journal/today', () => {
  it('мої пари сьогодні зі станом, кількістю студентів і тим, чи відмітку вже зроблено', async () => {
    setMockStandTime(MONDAY_10);
    const today = await api.get<JournalTodayDto>('/me/journal/today');
    expect(today.date).toBe('2026-11-30');
    expect(today.pairs).toEqual([
      expect.objectContaining({
        number: 2,
        state: 'CURRENT',
        discipline: expect.objectContaining({ shortName: 'СТП' }),
        lessons: [expect.objectContaining({ group: expect.objectContaining({ code: '4КІ1' }) })],
        absentCount: 0,
        attendanceTaken: false,
      }),
    ]);
    expect(today.pairs[0]!.studentCount).toBeGreaterThan(20);
  });
});

describe('buildNow: потік', () => {
  it('пари двох журналів одного часу — один список, за групою й номером', () => {
    const gb = (code: string, students: string[]): NowSource => {
      const id = `gb-${code}`;
      const column = {
        id: `col-${code}`, kind: 'LESSON', state: 'ACTIVE', subgroupNumber: 0, date: '2026-11-30', pair: 2, startsAt: '09:40', endsAt: '10:40',
        title: null, shortTitle: null, position: 2, movedFrom: null, labelId: null, countsInAverage: true, writable: true, readOnlyReason: null,
        entryCount: 0, version: 0,
        lesson: { lessonId: 'l', origin: 'TEMPLATE', lessonKind: 'LECTURE', teacher: { id: 't1', shortName: 'Т.' }, online: false, changeId: null, changeKind: null },
      } as unknown as GradebookColumnDto;
      const summary = { id, role: 'OWNER', group: { id: `g-${code}`, code, course: 4 }, discipline: { id: 'd', shortName: 'СТП', name: 'СТП', color: null } } as unknown as GradebookSummaryDto;
      const detail = {
        gradebook: summary, columns: [column], entries: [], marks: [], log: [], revision: 1,
        students: students.map((name, i) => ({
          student: { id: `${code}-${name}`, lastName: name, firstName: 'І', middleName: null, fullName: name, shortName: name },
          position: i + 1, memberFrom: '2026-09-01', memberTo: null, memberships: [{ from: '2026-09-01', to: null }], status: 'STUDYING', subgroups: [],
        })),
      } as unknown as GradebookDto;
      return { summary, detail };
    };
    const now = buildNow([gb('4КІ2', ['Ярема', 'Бойко']), gb('4КІ1', ['Антонюк'])], new Date('2026-11-30T08:00:00Z'), 't1', null);
    expect(now?.pair?.lessons.map((t) => t.group.code)).toEqual(['4КІ1', '4КІ2']);
    expect(now?.pair?.students.map((s) => `${s.group.code} ${s.position} ${s.student.lastName}`)).toEqual(['4КІ1 1 Антонюк', '4КІ2 1 Ярема', '4КІ2 2 Бойко']);
  });
});
