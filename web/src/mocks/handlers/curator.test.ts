import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import {
  curatorPaths,
  ifMatch,
  type CuratedGroupDto,
  type CuratorAttendanceDto,
  type CuratorExcuseDto,
  type CuratorOverviewDto,
  type CuratorRuleSetDto,
  type StudentAbsencesDto,
} from '@/api/curator';
import type { ApiError } from '@/api/errors';
import type { MeProfile } from '@/app/routes/model';
import { ACTIVE_SEMESTER, groupNamed } from '../fixtures';

const failure = (promise: Promise<unknown>) => promise.then(() => null, (e: unknown) => e as ApiError);
const group = groupNamed('4КІ1');
const semesterId = ACTIVE_SEMESTER.id;

function at(instant: string): void {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(instant));
}

afterEach(() => {
  vi.useRealTimers();
});

const overview = () => api.get<CuratorOverviewDto>(curatorPaths.overview(group.id), { semesterId });

describe('куратор у мок-API', () => {
  it('профіль персоналу має extensions.curatedGroups з 4КІ1, а список груп — кількість студентів', async () => {
    const me = await api.get<MeProfile>('/me');
    expect(me.extensions?.curatedGroups).toEqual([{ id: group.id, code: '4КІ1' }]);
    const groups = await api.get<CuratedGroupDto[]>(curatorPaths.groups);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ code: '4КІ1' });
    expect(groups[0]?.studentCount).toBeGreaterThan(20);
  });

  it('огляд: години з розбивкою, студенти понад пороги найгіршими першими', async () => {
    at('2026-12-10T10:00:00+02:00');
    const data = await overview();
    expect(data.asOf).toBe('2026-12-10');
    expect(data.thresholds).toEqual({ warnHours: 20, criticalHours: 40, scope: 'SEMESTER' });
    expect(data.hours.total).toBe(data.hours.excused + data.hours.unexcused);
    expect(data.attention.map((line) => line.level)).toContain('CRITICAL');
    expect(data.attention.filter((line) => line.level === 'WARN').length).toBeGreaterThanOrEqual(1);
    const unexcused = data.attention.map((line) => line.hours.unexcused);
    expect(data.attention[0]?.level).toBe('CRITICAL');
    expect(data.attention.every((line) => line.hours.unexcused >= 20)).toBe(true);
    expect(unexcused[0]).toBeGreaterThanOrEqual(40);
    expect(data.excuses.count).toBe(2);
    const seeded = await api.get<CuratorExcuseDto[]>(curatorPaths.excuses(group.id), { semesterId });
    expect(seeded.every((excuse) => excuse.hoursCovered > 0)).toBe(true);
  });

  it('до початку семестру пропусків немає', async () => {
    at('2026-08-20T10:00:00+03:00');
    const data = await overview();
    expect(data.hours).toEqual({ total: 0, excused: 0, unexcused: 0 });
    expect(data.attention).toEqual([]);
  });

  it('матриця: стовпці місяців і дисциплін, клітинки складаються в підсумок рядка', async () => {
    at('2026-12-10T10:00:00+02:00');
    const byMonth = await api.get<CuratorAttendanceDto>(curatorPaths.attendance(group.id), { semesterId, by: 'month' });
    expect(byMonth.columns.map((c) => c.key)).toEqual(['2026-09', '2026-10', '2026-11', '2026-12']);
    expect(byMonth.columns[0]).toMatchObject({ label: 'вер.', title: 'вересень 2026' });
    for (const row of byMonth.rows) {
      expect(row.cells.reduce((n, c) => n + c.total, 0)).toBe(row.hours.total);
    }
    const byDiscipline = await api.get<CuratorAttendanceDto>(curatorPaths.attendance(group.id), { semesterId, by: 'discipline' });
    expect(byDiscipline.columns.length).toBeGreaterThan(2);
    expect(byDiscipline.totals.reduce((n, c) => n + c.total, 0)).toBe(byMonth.totals.reduce((n, c) => n + c.total, 0));
  });

  it('невідоме групування — 400, без семестру — 400, чужа група — 404', async () => {
    expect((await failure(api.get(curatorPaths.attendance(group.id), { semesterId, by: 'week' })))?.status).toBe(400);
    expect((await failure(api.get(curatorPaths.overview(group.id))))?.status).toBe(400);
    expect((await failure(api.get(curatorPaths.overview(groupNamed('3КІ1').id), { semesterId })))?.status).toBe(404);
  });

  it('довідка робить пропуски студента поважними, а видалення повертає їх', async () => {
    at('2026-12-10T10:00:00+02:00');
    const worst = (await overview()).attention[0];
    if (!worst) throw new Error('немає студента понад поріг');
    const studentId = worst.student.id;
    const before = await api.get<StudentAbsencesDto>(curatorPaths.studentAbsences(group.id, studentId), { semesterId });
    const unexcusedDay = before.items.find((item) => item.excusedBy === null);
    if (!unexcusedDay) throw new Error('немає пропуску без причини');

    const created = await api.post<CuratorExcuseDto>(curatorPaths.excuses(group.id), {
      studentId,
      dateFrom: unexcusedDay.date,
      dateTo: unexcusedDay.date,
      kind: 'MEDICAL',
      note: '  ',
    });
    expect(created).toMatchObject({ version: 0, note: null, kind: 'MEDICAL' });
    expect(created.hoursCovered).toBeGreaterThan(0);

    const after = await api.get<StudentAbsencesDto>(curatorPaths.studentAbsences(group.id, studentId), { semesterId });
    expect(after.hours.unexcused).toBe(before.hours.unexcused - created.hoursCovered);
    expect(after.items.find((item) => item.date === unexcusedDay.date)?.excusedBy).toBe('EXCUSE');

    await api.delete(curatorPaths.excuse(group.id, created.id), { headers: ifMatch(0) });
    const restored = await api.get<StudentAbsencesDto>(curatorPaths.studentAbsences(group.id, studentId), { semesterId });
    expect(restored.hours.unexcused).toBe(before.hours.unexcused);
  });

  it('довідки: перетин — 422 EXCUSE_OVERLAP, дати навпаки — 400, стара версія — 409, без If-Match — 428', async () => {
    const [seeded] = await api.get<CuratorExcuseDto[]>(curatorPaths.excuses(group.id), { semesterId });
    if (!seeded) throw new Error('немає засіяних довідок');
    const overlap = await failure(
      api.post(curatorPaths.excuses(group.id), { studentId: seeded.student.id, dateFrom: seeded.dateTo, dateTo: seeded.dateTo, kind: 'OTHER', note: null }),
    );
    expect(overlap).toMatchObject({ status: 422, code: 'EXCUSE_OVERLAP' });

    const reversed = await failure(
      api.post(curatorPaths.excuses(group.id), { studentId: seeded.student.id, dateFrom: '2026-11-10', dateTo: '2026-11-09', kind: 'OTHER', note: null }),
    );
    expect(reversed?.status).toBe(400);
    expect(reversed?.errors.map((e) => e.field)).toEqual(['dateTo']);

    const body = { dateFrom: seeded.dateFrom, dateTo: seeded.dateTo, kind: 'OFFICIAL', note: 'Наказ' };
    const saved = await api.put<CuratorExcuseDto>(curatorPaths.excuse(group.id, seeded.id), body, { headers: ifMatch(seeded.version) });
    expect(saved).toMatchObject({ version: seeded.version + 1, kind: 'OFFICIAL', note: 'Наказ' });
    expect((await failure(api.put(curatorPaths.excuse(group.id, seeded.id), body, { headers: ifMatch(seeded.version) })))?.isStaleData).toBe(true);
    expect((await failure(api.delete(curatorPaths.excuse(group.id, seeded.id))))?.status).toBe(428);
  });

  it('правила: збереження з версією, 409 на стару, 400 коли другий поріг не більший', async () => {
    const rules = await api.get<CuratorRuleSetDto>(curatorPaths.rules);
    expect(rules).toMatchObject({ version: 0, warnHours: 20, criticalHours: 40 });
    const body = { version: 0, warnHours: 16, criticalHours: 32, scope: 'SEMESTER', risk: rules.risk };
    const saved = await api.put<CuratorRuleSetDto>(curatorPaths.rules, body);
    expect(saved).toMatchObject({ version: 1, warnHours: 16 });
    expect((await failure(api.put(curatorPaths.rules, body)))?.status).toBe(409);
    const invalid = await failure(api.put(curatorPaths.rules, { ...body, version: 1, criticalHours: 16 }));
    expect(invalid?.errors.map((e) => e.field)).toEqual(['criticalHours']);
  });
});
