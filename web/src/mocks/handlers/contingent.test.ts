import { beforeEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { ApiError } from '@/api/errors';
import { addDays } from '@/lib/date';
import type { BulkStudentsResultDto, GroupSubgroupsDto, MembershipDto, Page, StudentDto } from '@/api/types';
import { ACTIVE_SEMESTER, groupNamed } from '../fixtures';
import { DEMO_LEAVE_FROM, DEMO_SUBGROUP_MOVE_FROM, DEMO_TRANSFER_FROM } from './contingent';
import { setMockStandTime } from './meta';

async function failure(request: Promise<unknown>): Promise<ApiError> {
  try {
    await request;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('Запит мав завершитися помилкою');
}

const group = groupNamed('4КІ1');
const other = groupNamed('4КІ2');
const membersOn = (date: string) => api.get<StudentDto[]>(`/admin/groups/${group.id}/students`, { date });

beforeEach(() => setMockStandTime('2026-11-19T08:00:00Z'));

describe('студенти 4КІ1 (згенеровані)', () => {
  it('25 різних згенерованих людей; на дату — лише ті, хто тоді в групі', async () => {
    const all = await api.get<Page<StudentDto>>('/admin/students', { size: 200 });
    expect(all.total).toBe(25);
    expect(new Set(all.items.map((s) => `${s.lastName} ${s.firstName} ${s.middleName}`)).size).toBe(25);
    expect(all.items[0]?.shortName).toMatch(/^\S+ \S\. \S\.$/);

    // до переведення: без переведеного, з тією, що згодом пішла в академвідпустку
    expect(await membersOn(addDays(DEMO_TRANSFER_FROM, -1))).toHaveLength(24);
    // після 02.11: переведений є, академвідпустки немає
    const now = await membersOn(DEMO_LEAVE_FROM);
    expect(now).toHaveLength(24);
    expect(now.every((s) => s.status === 'STUDYING' && s.group?.code === '4КІ1')).toBe(true);
  });

  it('стан виводиться з членства: одна в академвідпустці', async () => {
    const onLeave = await api.get<Page<StudentDto>>('/admin/students', { status: 'ACADEMIC_LEAVE' });
    expect(onLeave.items).toHaveLength(1);
    expect(onLeave.items[0]?.group).toBeNull();
    expect((await failure(api.get('/admin/students', { status: 'BOGUS' }))).fieldErrors()).toEqual({ status: 'Невідомий стан' });
  });

  it('пошук за прізвищем і № заліковки', async () => {
    const page = await api.get<Page<StudentDto>>('/admin/students', { q: 'КІ-23-001' });
    expect(page.items.map((s) => s.recordBookNo)).toEqual(['КІ-23-001']);
  });
});

describe('POST/PUT/DELETE /api/admin/students', () => {
  it('перевіряє поля українською; № заліковки унікальний', async () => {
    const error = await failure(api.post('/admin/students', { lastName: ' ', firstName: 'Іван1', email: 'nope', recordBookNo: 'КІ-23-002' }));
    expect(error.fieldErrors()).toEqual({
      lastName: 'Обовʼязкове поле',
      firstName: 'Лише літери, апостроф і дефіс',
      email: 'Некоректний e-mail',
      recordBookNo: 'Цей номер заліковки вже має інший студент',
    });
  });

  it('створення, правка з версією (застаріла — 409), видалення без членства', async () => {
    const created = await api.post<StudentDto>('/admin/students', { lastName: 'Мʼякота', firstName: 'Олесь', funding: 'CONTRACT' });
    expect(created).toMatchObject({ status: 'NOT_ENROLLED', group: null, funding: 'CONTRACT', version: 0, shortName: 'Мʼякота О.' });
    const updated = await api.put<StudentDto>(`/admin/students/${created.id}`, { lastName: 'Мʼякота', firstName: 'Олесь', middleName: 'Іванович', version: 0 });
    expect(updated).toMatchObject({ version: 1, shortName: 'Мʼякота О. І.' });
    expect((await failure(api.put(`/admin/students/${created.id}`, { lastName: 'Х', firstName: 'Y', version: 0 }))).isStaleData).toBe(true);
    await api.delete(`/admin/students/${created.id}`);
    expect((await failure(api.put(`/admin/students/${created.id}`, { lastName: 'Х', firstName: 'Y' }))).status).toBe(404);
  });

  it('студента з членством не видалити', async () => {
    const [someone] = await membersOn('2026-11-19');
    const error = await failure(api.delete(`/admin/students/${someone?.id}`));
    expect(error).toMatchObject({ status: 409, code: 'STUDENT_HAS_DATA' });
  });
});

describe('членство', () => {
  it('перетин — 422 MEMBERSHIP_OVERLAP; закриття з причиною змінює стан', async () => {
    const [student] = await membersOn('2026-11-19');
    const id = student?.id as string;
    const overlap = await failure(api.post(`/admin/students/${id}/memberships`, { groupId: other.id, validFrom: '2026-11-01', reason: 'TRANSFER' }));
    expect(overlap).toMatchObject({ status: 422, code: 'MEMBERSHIP_OVERLAP' });

    const [current] = await api.get<MembershipDto[]>(`/admin/students/${id}/memberships`);
    const noReason = await failure(api.put(`/admin/students/${id}/memberships/${current?.id}`, { validFrom: current?.validFrom, validTo: '2026-11-15', endReason: null, version: 0 }));
    expect(noReason.fieldErrors()).toEqual({ endReason: 'Вкажіть, чому членство закрито' });
    await api.put(`/admin/students/${id}/memberships/${current?.id}`, { validFrom: current?.validFrom, validTo: '2026-11-15', endReason: 'EXPEL', version: 0 });
    expect((await api.get<Page<StudentDto>>('/admin/students', { status: 'EXPELLED' })).items.map((s) => s.id)).toEqual([id]);

    const moved = await api.post<MembershipDto>(`/admin/students/${id}/memberships`, { groupId: other.id, validFrom: '2026-11-16', reason: 'RETURN' });
    expect(moved.group.code).toBe('4КІ2');
    expect((await membersOn('2026-11-19')).some((s) => s.id === id)).toBe(false);
  });
});

describe('POST /api/admin/students/bulk', () => {
  const tsv = [
    'Прізвище\tІмʼя\tПо батькові\t№ заліковки',
    'Нестеренко\tІлля\tОлегович\tКІ-26-900',
    '',
    'Кириленко Мирослава Андріївна',
    'Помилка\t\t',
    'Нестеренко\tІлля\tОлегович\tКІ-26-900',
  ].join('\n');

  it('dryRun показує дії й помилки рядків і нічого не пише', async () => {
    const result = await api.post<BulkStudentsResultDto>('/admin/students/bulk', { groupId: group.id, validFrom: '2026-11-19', tsv }, { query: { dryRun: true } });
    expect(result).toMatchObject({ dryRun: true, applied: false, created: 2, errorCount: 2 });
    expect(result.rows.map((r) => [r.line, r.action])).toEqual([
      [2, 'CREATE'],
      [4, 'CREATE'],
      [5, 'ERROR'],
      [6, 'ERROR'],
    ]);
    expect(result.rows[2]?.errors).toEqual(['Імʼя: обовʼязкове поле']);
    expect(result.rows[3]?.errors).toEqual(['Номер заліковки повторює рядок 2', 'ПІБ повторює рядок 2']);
    expect(await membersOn('2026-11-19')).toHaveLength(24);
  });

  it('з помилками нічого не зберігає; без помилок — створює й зараховує, повтор — SKIP', async () => {
    const withErrors = await api.post<BulkStudentsResultDto>('/admin/students/bulk', { groupId: group.id, validFrom: '2026-11-19', tsv }, { query: { dryRun: false } });
    expect(withErrors.applied).toBe(false);
    const clean = tsv.split('\n').slice(0, 4).join('\n');
    const applied = await api.post<BulkStudentsResultDto>('/admin/students/bulk', { groupId: group.id, validFrom: '2026-11-19', tsv: clean }, { query: { dryRun: false } });
    expect(applied).toMatchObject({ applied: true, created: 2 });
    expect(await membersOn('2026-11-19')).toHaveLength(26);
    const again = await api.post<BulkStudentsResultDto>('/admin/students/bulk', { groupId: group.id, validFrom: '2026-11-19', tsv: clean }, { query: { dryRun: true } });
    expect(again.rows.map((r) => r.action)).toEqual(['SKIP', 'SKIP']);
  });

  it('студент іншої групи на ту саму дату — помилка рядка; поганий запит — 400', async () => {
    const [someone] = await membersOn('2026-11-19');
    const result = await api.post<BulkStudentsResultDto>(
      '/admin/students/bulk',
      { groupId: other.id, validFrom: '2026-11-19', tsv: `${someone?.lastName}\t${someone?.firstName}\t${someone?.middleName}\t${someone?.recordBookNo}` },
      { query: { dryRun: true } },
    );
    expect(result.rows[0]?.errors).toEqual(['Студент на цю дату в групі 4КІ1: спершу закрийте те членство']);
    expect((await failure(api.post('/admin/students/bulk', { groupId: 'x', validFrom: 'вчора', tsv: '' }))).fieldErrors()).toEqual({
      groupId: 'Оберіть групу',
      tsv: 'Вставте список студентів',
      validFrom: 'Дата у форматі РРРР-ММ-ДД',
    });
  });
});

describe('поділ на підгрупи', () => {
  const path = `/admin/groups/${group.id}/subgroup-assignments`;
  const query = { query: { semesterId: ACTIVE_SEMESTER.id } };

  it('типовий поділ з історією переходу', async () => {
    const split = await api.get<GroupSubgroupsDto>(path, { semesterId: ACTIVE_SEMESTER.id });
    expect(split).toMatchObject({ disciplineId: null, subgroups: [1, 2], version: 0 });
    const moved = split.assignments.filter((a) => a.validTo !== null);
    expect(moved).toHaveLength(1);
    expect(moved[0]).toMatchObject({ subgroupNumber: 2, validTo: addDays(DEMO_SUBGROUP_MOVE_FROM, -1) });
    expect(split.assignments.filter((a) => a.studentId === moved[0]?.studentId).map((a) => a.subgroupNumber)).toEqual([2, 1]);
  });

  it('новий номер з дати закриває попередній; версія й перевірки', async () => {
    const before = await api.get<GroupSubgroupsDto>(path, { semesterId: ACTIVE_SEMESTER.id });
    const first = before.assignments.find((a) => a.subgroupNumber === 1 && a.validTo === null) as GroupSubgroupsDto['assignments'][number];
    const body = { effectiveFrom: '2026-11-02', assignments: [{ studentId: first.studentId, subgroupNumber: 2 }], version: 0 };
    const after = await api.put<GroupSubgroupsDto>(path, body, query);
    expect(after.version).toBe(1);
    expect(after.assignments.filter((a) => a.studentId === first.studentId).map((a) => [a.subgroupNumber, a.validTo])).toEqual([
      [1, '2026-11-01'],
      [2, null],
    ]);
    expect((await failure(api.put(path, body, query))).isStaleData).toBe(true);
    const bad = await failure(api.put(path, { effectiveFrom: '2027-03-01', assignments: [{ studentId: first.studentId, subgroupNumber: 3 }], version: 1 }, query));
    expect(bad.fieldErrors()).toEqual({ 'assignments[0].subgroupNumber': 'Немає такої підгрупи', effectiveFrom: 'Дата в межах семестру' });
  });
});

