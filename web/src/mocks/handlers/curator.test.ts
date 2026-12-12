import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import { curatorPaths, ifMatch } from '@/api/curator';
import type {
  WireAttendance,
  WireCuratedGroup,
  WireExcuse,
  WireExcuses,
  WireOverview,
  WireRules,
  WireStudentAbsences,
} from '@/api/curator-wire';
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

const overview = () => api.get<WireOverview>(curatorPaths.overview(group.id), { semesterId });
const excuses = async () => (await api.get<WireExcuses>(curatorPaths.excuses(group.id), { semesterId })).items;

// мок відповідає у формі core (CuratorDtos): ці перевірки — контракт, який читає api/curator-wire.ts

describe('куратор у мок-API', () => {
  it('профіль персоналу має extensions.curatedGroups з 4КІ1, а список груп — кількість студентів', async () => {
    const me = await api.get<MeProfile>('/me');
    expect(me.extensions?.curatedGroups).toEqual([{ id: group.id, code: '4КІ1' }]);
    const groups = await api.get<WireCuratedGroup[]>(curatorPaths.groups);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ code: '4КІ1', mine: true });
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
    const unexcused = data.attention.map((line) => line.unexcusedHours);
    expect(data.attention[0]?.level).toBe('CRITICAL');
    expect(data.attention.every((line) => line.unexcusedHours >= 20)).toBe(true);
    expect(unexcused[0]).toBeGreaterThanOrEqual(40);
    expect(data.overWarn).toBe(data.attention.length);
    expect(data.overCritical).toBe(data.attention.filter((line) => line.level === 'CRITICAL').length);
    const seeded = await excuses();
    expect(seeded).toHaveLength(2);
    expect(seeded.every((excuse) => excuse.coveredHours > 0 && excuse.editable)).toBe(true);
  });

  it('до початку семестру пропусків немає', async () => {
    at('2026-08-20T10:00:00+03:00');
    const data = await overview();
    expect(data.hours).toEqual({ total: 0, excused: 0, unexcused: 0 });
    expect(data.attention).toEqual([]);
  });

  it('матриця: стовпці місяців і дисциплін, клітинки складаються в підсумок рядка', async () => {
    at('2026-12-10T10:00:00+02:00');
    const byMonth = await api.get<WireAttendance>(curatorPaths.attendance(group.id), { semesterId, by: 'MONTH' });
    expect(byMonth.by).toBe('MONTH');
    expect(byMonth.columns.map((c) => c.key)).toEqual(['2026-09', '2026-10', '2026-11', '2026-12']);
    expect(byMonth.columns[0]).toMatchObject({ label: 'вер.', title: 'вересень 2026', month: '2026-09' });
    for (const row of byMonth.rows) {
      expect(row.cells.reduce((n, c) => n + c.total, 0)).toBe(row.total.total);
    }
    const byDiscipline = await api.get<WireAttendance>(curatorPaths.attendance(group.id), { semesterId, by: 'DISCIPLINE' });
    expect(byDiscipline.columns.length).toBeGreaterThan(2);
    expect(byDiscipline.totals.reduce((n, c) => n + c.total, 0)).toBe(byMonth.totals.reduce((n, c) => n + c.total, 0));
  });

  it('невідоме групування — 400, без семестру — 400, чужа група — 404', async () => {
    expect((await failure(api.get(curatorPaths.attendance(group.id), { semesterId, by: 'WEEK' })))?.status).toBe(400);
    expect((await failure(api.get(curatorPaths.overview(group.id))))?.status).toBe(400);
    expect((await failure(api.get(curatorPaths.overview(groupNamed('3КІ1').id), { semesterId })))?.status).toBe(404);
  });

  it('довідка робить пропуски студента поважними, а видалення повертає їх', async () => {
    at('2026-12-10T10:00:00+02:00');
    const worst = (await overview()).attention[0];
    if (!worst) throw new Error('немає студента понад поріг');
    const studentId = worst.student.id;
    const before = await api.get<WireStudentAbsences>(curatorPaths.studentAbsences(studentId), { semesterId });
    const unexcusedDay = before.absences.find((item) => !item.excused);
    if (!unexcusedDay) throw new Error('немає пропуску без причини');

    const created = await api.post<WireExcuse>(curatorPaths.excuses(group.id), {
      studentId,
      from: unexcusedDay.date,
      to: unexcusedDay.date,
      reason: 'MEDICAL',
      note: '  ',
    });
    expect(created).toMatchObject({ version: 0, note: null, reason: 'MEDICAL' });
    expect(created.coveredHours).toBeGreaterThan(0);

    const after = await api.get<WireStudentAbsences>(curatorPaths.studentAbsences(studentId), { semesterId });
    expect(after.total.unexcused).toBe(before.total.unexcused - created.coveredHours);
    expect(after.absences.find((item) => item.date === unexcusedDay.date)?.excusedBy).toBe('EXCUSE');

    await api.delete(curatorPaths.excuse(group.id, created.id), { headers: ifMatch(0) });
    const restored = await api.get<WireStudentAbsences>(curatorPaths.studentAbsences(studentId), { semesterId });
    expect(restored.total.unexcused).toBe(before.total.unexcused);
  });

  it('довідки: перетин — 422 EXCUSE_OVERLAP, дати навпаки — 400, стара версія — 409, без If-Match — 428', async () => {
    const [seeded] = await excuses();
    if (!seeded) throw new Error('немає засіяних довідок');
    const overlap = await failure(
      api.post(curatorPaths.excuses(group.id), { studentId: seeded.student.id, from: seeded.to, to: seeded.to, reason: 'OTHER', note: null }),
    );
    expect(overlap).toMatchObject({ status: 422, code: 'EXCUSE_OVERLAP' });

    const reversed = await failure(
      api.post(curatorPaths.excuses(group.id), { studentId: seeded.student.id, from: '2026-11-10', to: '2026-11-09', reason: 'OTHER', note: null }),
    );
    expect(reversed?.status).toBe(400);
    expect(reversed?.errors.map((e) => e.field)).toEqual(['to']);

    const body = { from: seeded.from, to: seeded.to, reason: 'OFFICIAL', note: 'Наказ' };
    const saved = await api.put<WireExcuse>(curatorPaths.excuse(group.id, seeded.id), body, { headers: ifMatch(seeded.version) });
    expect(saved).toMatchObject({ version: seeded.version + 1, reason: 'OFFICIAL', note: 'Наказ' });
    expect(await failure(api.put(curatorPaths.excuse(group.id, seeded.id), body, { headers: ifMatch(seeded.version) }))).toMatchObject({
      status: 409,
      code: 'EXCUSE_CHANGED',
    });
    expect((await failure(api.delete(curatorPaths.excuse(group.id, seeded.id))))?.status).toBe(428);
  });

  it('правила: збереження з версією, 409 на стару, 400 коли другий поріг не більший', async () => {
    const rules = await api.get<WireRules>(curatorPaths.rules);
    expect(rules).toMatchObject({ version: 0, absenceWarnHours: 20, absenceCriticalHours: 40, thresholdScope: 'SEMESTER' });
    expect(rules.risk).toEqual({ twosMin: 2, notCertifiedMin: 1, averageBelow: 3, absenceLevel: 'WARN', debtsMin: 1 });
    const body = { version: 0, absenceWarnHours: 16, absenceCriticalHours: 32, thresholdScope: 'SEMESTER', risk: rules.risk };
    const saved = await api.put<WireRules>(curatorPaths.rules, body);
    expect(saved).toMatchObject({ version: 1, absenceWarnHours: 16 });
    expect(await failure(api.put(curatorPaths.rules, body))).toMatchObject({ status: 409, code: 'CURATOR_RULES_CHANGED' });
    const invalid = await failure(api.put(curatorPaths.rules, { ...body, version: 1, absenceCriticalHours: 16 }));
    expect(invalid?.errors.map((e) => e.field)).toEqual(['absenceCriticalHours']);
  });
});
