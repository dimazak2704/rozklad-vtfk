import { beforeEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { ApiError } from '@/api/errors';
import type { BulkStudentsResultDto, GroupStudentDto, Page, StudentDetailDto, StudentDto, SubgroupAssignmentDto } from '@/api/types';
import { addDays } from '@/lib/date';
import { ACTIVE_SEMESTER, disciplineNamed, groupNamed } from '../fixtures';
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
const roster = (on?: string) => api.get<GroupStudentDto[]>(`/admin/groups/${group.id}/students`, { on });
const firstStudying = async () => (await roster())[0]?.student as StudentDto;

beforeEach(() => setMockStandTime('2026-11-19T08:00:00Z'));

describe('студенти 4КІ1 (згенеровані)', () => {
  it('25 різних згенерованих людей; список групи — на дату', async () => {
    const all = await api.get<Page<StudentDto>>('/admin/students', { size: 200 });
    expect(all.total).toBe(25);
    expect(new Set(all.items.map((s) => s.fullName)).size).toBe(25);
    expect(all.items[0]?.shortName).toMatch(/^\S+ \S\. \S\.$/);

    // до переведення: без переведеного, з тією, що згодом пішла в академвідпустку
    expect(await roster(addDays(DEMO_TRANSFER_FROM, -1))).toHaveLength(24);
    const now = await roster(DEMO_LEAVE_FROM);
    expect(now).toHaveLength(24);
    expect(now.every(({ student, membership }) => student.status === 'STUDYING' && membership.group.code === '4КІ1')).toBe(true);
  });

  it('стан на дату виводиться з історії: академвідпустка, переведений з 4КІ2', async () => {
    const all = (await api.get<Page<StudentDto>>('/admin/students', { size: 200 })).items;
    expect(all.filter((s) => s.status === 'ACADEMIC_LEAVE')).toHaveLength(1);
    const transferred = (await roster()).find((r) => r.membership.reason === 'TRANSFER')?.student as StudentDto;
    const before = await api.get<StudentDetailDto>(`/admin/students/${transferred.id}`, { on: '2026-09-15' });
    expect(before.student.group?.code).toBe('4КІ2');
    expect(before.memberships.map((m) => [m.group.code, m.endReason])).toEqual([
      ['4КІ2', 'TRANSFER'],
      ['4КІ1', null],
    ]);
    expect((await failure(api.get('/admin/students', { on: 'вчора' }))).fieldErrors()).toEqual({ on: 'Дата у форматі РРРР-ММ-ДД' });
  });

  it('пошук за номером залікової книжки й сортування', async () => {
    expect((await api.get<Page<StudentDto>>('/admin/students', { q: 'КІ-23-001' })).items.map((s) => s.recordBookNo)).toEqual(['КІ-23-001']);
    const desc = await api.get<Page<StudentDto>>('/admin/students', { sort: 'recordBookNo,desc', size: 1 });
    expect(desc.items[0]?.recordBookNo).toBe('КІ-23-025');
  });
});

describe('POST/PUT/DELETE /api/admin/students', () => {
  it('перевіряє поля; зайнятий номер — 400 з іменем власника', async () => {
    const error = await failure(api.post('/admin/students', { lastName: ' ', firstName: 'Іван', email: 'nope', recordBookNo: 'КІ-23-002' }));
    expect(error.fieldErrors()).toMatchObject({ lastName: 'Обовʼязкове поле', email: 'Некоректна адреса e-mail.' });
    expect(error.fieldErrors().recordBookNo).toMatch(/^Цей номер залікової книжки вже має студент /);
  });

  it('створення (картка), правка з версією (застаріла — 409), видалення з історією', async () => {
    const created = await api.post<StudentDetailDto>('/admin/students', { lastName: 'Мʼякота', firstName: 'Олесь' });
    expect(created.student).toMatchObject({ status: 'NOT_ENROLLED', group: null, funding: null, version: 0, shortName: 'Мʼякота О.' });
    const id = created.student.id;
    const updated = await api.put<StudentDetailDto>(`/admin/students/${id}`, { lastName: 'Мʼякота', firstName: 'Олесь', middleName: 'Іванович', version: 0 });
    expect(updated.student).toMatchObject({ version: 1, shortName: 'Мʼякота О. І.' });
    expect((await failure(api.put(`/admin/students/${id}`, { lastName: 'Х', firstName: 'Y', version: 0 }))).isStaleData).toBe(true);
    await api.post(`/admin/students/${id}/memberships`, { action: 'ENROLL', groupId: group.id, date: '2026-11-19' });
    await api.delete(`/admin/students/${id}`);
    expect((await failure(api.get(`/admin/students/${id}`))).status).toBe(404);
    expect((await roster()).some((r) => r.student.id === id)).toBe(false);
  });

  it('студента з оцінками в журналі не видалити — 409', async () => {
    const all = (await api.get<Page<StudentDto>>('/admin/students', { size: 200 })).items;
    const results = await Promise.all(all.map((s) => api.delete(`/admin/students/${s.id}`).then(() => null, (e: ApiError) => e)));
    expect(results.some((e) => e?.status === 409 && /на нього посилаються інші дані/.test(e.message))).toBe(true);
  });

  it('новий студент одразу в групі з датою й фінансуванням', async () => {
    const detail = await api.post<StudentDetailDto>(`/admin/groups/${group.id}/students`, {
      lastName: 'Гнатюк',
      firstName: 'Лука',
      enrolledOn: '2026-11-16',
      funding: 'CONTRACT',
      orderRef: '№ 250-к',
    });
    expect(detail.student).toMatchObject({ status: 'STUDYING', funding: 'CONTRACT', group: { code: '4КІ1' } });
    expect(detail.memberships).toEqual([expect.objectContaining({ reason: 'ENROLL', validFrom: '2026-11-16', orderRef: '№ 250-к' })]);
  });
});

describe('історія навчання', () => {
  const change = (id: string, body: object) => api.post<StudentDetailDto>(`/admin/students/${id}/memberships`, body);

  it('переведення з дати закриває попередній період напередодні; ті самі коди 422, що в core', async () => {
    const { id } = await firstStudying();
    expect(await failure(change(id, { action: 'ENROLL', groupId: other.id, date: '2026-11-19' }))).toMatchObject({ status: 422, code: 'STUDENT_ALREADY_STUDYING' });
    expect(await failure(change(id, { action: 'TRANSFER', groupId: group.id, date: '2026-11-19' }))).toMatchObject({ code: 'TRANSFER_SAME_GROUP' });
    expect(await failure(change(id, { action: 'LEAVE', date: ACTIVE_SEMESTER.startsOn }))).toMatchObject({ code: 'MEMBERSHIP_TOO_EARLY' });
    expect((await failure(change(id, { action: 'TRANSFER', date: '2026-11-19' }))).fieldErrors()).toEqual({ groupId: 'Оберіть групу.' });

    const moved = await change(id, { action: 'TRANSFER', groupId: other.id, date: '2026-11-16', orderRef: '№ 251-к' });
    expect(moved.memberships.map((m) => [m.group.code, m.validFrom, m.validTo, m.endReason])).toEqual([
      ['4КІ1', ACTIVE_SEMESTER.startsOn, '2026-11-15', 'TRANSFER'],
      ['4КІ2', '2026-11-16', null, null],
    ]);
    expect(await failure(change(id, { action: 'EXPEL', date: '2026-11-10' }))).toMatchObject({ code: 'MEMBERSHIP_LATER_EXISTS' });
  });

  it('відрахування, потім поновлення; поновити без перерви не можна', async () => {
    const { id } = await firstStudying();
    expect(await failure(change(id, { action: 'RETURN', groupId: group.id, date: '2026-11-19' }))).toMatchObject({ code: 'STUDENT_ALREADY_STUDYING' });
    const expelled = await change(id, { action: 'EXPEL', date: '2026-11-17' });
    expect(expelled.student.status).toBe('EXPELLED');
    expect(await failure(change(id, { action: 'LEAVE', date: '2026-11-19' }))).toMatchObject({ code: 'STUDENT_NOT_STUDYING' });
    const back = await change(id, { action: 'RETURN', groupId: group.id, date: '2026-11-19' });
    expect(back.student.status).toBe('STUDYING');

    const fresh = await api.post<StudentDetailDto>('/admin/students', { lastName: 'Новак', firstName: 'Ян' });
    expect(await failure(change(fresh.student.id, { action: 'RETURN', groupId: group.id, date: '2026-11-19' }))).toMatchObject({ code: 'RETURN_WITHOUT_BREAK' });
  });

  it('фінансування з дати: запис на ту саму дату замінюється, видалення', async () => {
    const { id } = await firstStudying();
    await api.post(`/admin/students/${id}/funding`, { funding: 'CONTRACT', validFrom: '2026-11-01' });
    const replaced = await api.post<StudentDetailDto>(`/admin/students/${id}/funding`, { funding: 'OTHER', validFrom: '2026-11-01' });
    expect(replaced.funding.filter((f) => f.validFrom === '2026-11-01').map((f) => f.funding)).toEqual(['OTHER']);
    expect(replaced.student.funding).toBe('OTHER');
    const last = replaced.funding.at(-1)?.id as string;
    const after = await api.delete<StudentDetailDto>(`/admin/students/${id}/funding/${last}`);
    expect(after.funding.some((f) => f.id === last)).toBe(false);
    expect((await failure(api.delete(`/admin/students/${id}/funding/${last}`))).status).toBe(404);
  });
});

describe('POST /api/admin/students/bulk', () => {
  const bulk = (text: string, dryRun: boolean, extra: object = {}) =>
    api.post<BulkStudentsResultDto>('/admin/students/bulk', { groupId: group.id, enrolledOn: '2026-11-19', text, ...extra }, { query: { dryRun } });
  const text = [
    'ПІБ\tНомер залікової книжки\tФінансування\tПідгрупа',
    'Нестеренко Ілля Олегович\tКІ-26-900\tконтракт\t1',
    '',
    '"Кириленко Мирослава Андріївна"\t\tбюджет\t2',
    'Помилка\t\tгроші\t7',
    'Нестеренко Ілля Олегович\tКІ-26-900\t\t',
  ].join('\n');

  it('dryRun: заголовок задає стовпці, помилки рядків з назвою стовпця, нічого не записано', async () => {
    const result = await bulk(text, true);
    expect(result).toMatchObject({ dryRun: true, canApply: false, created: 2, errors: 2, group: { code: '4КІ1' } });
    expect(result.rows.map((r) => [r.line, r.action, r.funding, r.subgroup])).toEqual([
      [2, 'CREATE', 'CONTRACT', 1],
      [4, 'CREATE', 'REGIONAL_ORDER', 2],
      [5, 'ERROR', null, 7],
      [6, 'ERROR', null, null],
    ]);
    expect(result.rows[2]?.errors.map((e) => e.column)).toEqual(['name', 'funding']);
    expect(result.rows[3]?.errors).toEqual([{ column: 'recordBookNo', message: 'Номер залікової книжки вже є в рядку 2.' }]);
    expect(await roster()).toHaveLength(24);
  });

  it('справжній запуск з помилками — 422 STUDENT_PASTE_INVALID з рядками; без помилок — пише все, повтор нічого не змінює', async () => {
    const error = await failure(bulk(text, false));
    expect(error).toMatchObject({ status: 422, code: 'STUDENT_PASTE_INVALID', message: 'У вставці є помилки (рядків: 2). Нічого не збережено.' });
    expect(error.pasteRows.filter((r) => r.action === 'ERROR')).toHaveLength(2);
    expect(await roster()).toHaveLength(24);

    const clean = text.split('\n').slice(0, 4).join('\n');
    const applied = await bulk(clean, false);
    expect(applied).toMatchObject({ dryRun: false, canApply: true, created: 2 });
    expect(applied.rows.every((r) => r.studentId !== null)).toBe(true);
    const members = await roster();
    expect(members).toHaveLength(26);
    expect(members.find((r) => r.student.recordBookNo === 'КІ-26-900')?.student.funding).toBe('CONTRACT');
    const split = await api.get<SubgroupAssignmentDto[]>(`/admin/groups/${group.id}/student-subgroups`, { semesterId: ACTIVE_SEMESTER.id });
    expect(split.find((a) => a.studentId === applied.rows[0]?.studentId)).toMatchObject({ subgroupNumber: 1, validFrom: '2026-11-19' });

    const again = await bulk(clean, true);
    expect(again.rows.map((r) => r.action)).toEqual(['UNCHANGED', 'UNCHANGED']);
  });

  it('збіг за номером оновлює ПІБ; студент іншої групи — помилка; поганий запит — 400', async () => {
    const { student } = (await roster())[0] as GroupStudentDto;
    const update = await bulk(`Новоприбула Марта Іванівна\t${student.recordBookNo}`, true);
    expect(update.rows[0]).toMatchObject({ action: 'UPDATE', studentId: student.id, changes: [`ПІБ: ${student.fullName} → Новоприбула Марта Іванівна`] });
    const elsewhere = await bulk(`${student.fullName}\t${student.recordBookNo}`, true, { groupId: other.id });
    expect(elsewhere.rows[0]?.errors).toEqual([{ column: 'name', message: 'Студент навчається в групі 4КІ1: переведіть його в картці студента.' }]);
    const bad = await failure(api.post('/admin/students/bulk', { groupId: crypto.randomUUID(), enrolledOn: '2026-11-19', text: '\n' }));
    expect(bad.fieldErrors()).toEqual({ groupId: 'Групу не знайдено.', text: 'Вставте хоча б один рядок зі студентом.' });
  });
});

describe('підгрупи студентів', () => {
  const path = `/admin/groups/${group.id}/student-subgroups`;
  const query = { query: { semesterId: ACTIVE_SEMESTER.id } };
  const list = () => api.get<SubgroupAssignmentDto[]>(path, { semesterId: ACTIVE_SEMESTER.id });

  it('типовий поділ з історією переходу', async () => {
    const rows = await list();
    expect(rows.every((r) => r.discipline === null && r.group.code === '4КІ1')).toBe(true);
    const closed = rows.filter((r) => r.validTo !== null);
    expect(closed).toEqual([expect.objectContaining({ subgroupNumber: 2, validTo: addDays(DEMO_SUBGROUP_MOVE_FROM, -1) })]);
    expect(rows.filter((r) => r.studentId === closed[0]?.studentId).map((r) => r.subgroupNumber)).toEqual([2, 1]);
  });

  it('новий номер з дати закриває попередній; повтор нічого не змінює; поділ за дисципліною окремо', async () => {
    const first = (await list()).find((r) => r.subgroupNumber === 1 && r.validTo === null) as SubgroupAssignmentDto;
    const body = { from: '2026-11-02', items: [{ studentId: first.studentId, subgroupNumber: 2 }] };
    const after = await api.put<SubgroupAssignmentDto[]>(path, body, query);
    expect(after.filter((r) => r.studentId === first.studentId).map((r) => [r.subgroupNumber, r.validFrom, r.validTo])).toEqual([
      [1, first.validFrom, '2026-11-01'],
      [2, '2026-11-02', null],
    ]);
    expect(await api.put<SubgroupAssignmentDto[]>(path, body, query)).toEqual(after);

    const english = disciplineNamed('Ін.мова');
    const own = await api.put<SubgroupAssignmentDto[]>(path, { items: [{ studentId: first.studentId, disciplineId: english.id, subgroupNumber: 1 }] }, query);
    expect(own.find((r) => r.discipline?.id === english.id)).toMatchObject({ subgroupNumber: 1, validFrom: ACTIVE_SEMESTER.startsOn });
    // null — поза поділом з дати
    const removed = await api.put<SubgroupAssignmentDto[]>(path, { from: '2026-12-01', items: [{ studentId: first.studentId, disciplineId: english.id, subgroupNumber: null }] }, query);
    expect(removed.find((r) => r.discipline?.id === english.id)?.validTo).toBe('2026-11-30');
  });

  it('помилки рядків і дати', async () => {
    const outsider = await api.post<StudentDetailDto>('/admin/students', { lastName: 'Сторонній', firstName: 'Тест' });
    const bad = await failure(
      api.put(path, { from: '2027-03-01', items: [{ studentId: outsider.student.id, subgroupNumber: 3 }, { studentId: crypto.randomUUID(), subgroupNumber: 1 }] }, query),
    );
    expect(bad.fieldErrors()).toMatchObject({
      from: 'Дата має бути в межах семестру (01.09.2026 – 30.12.2026).',
      'items[0].subgroupNumber': 'У групі 4КІ1 немає підгрупи 3.',
      'items[1].studentId': 'Студента не знайдено.',
    });
    const notMember = await failure(api.put(path, { items: [{ studentId: outsider.student.id, subgroupNumber: 1 }] }, query));
    expect(notMember.fieldErrors()).toEqual({ 'items[0].studentId': 'Студент не навчається в групі 4КІ1 у цьому семестрі з 01.09.2026.' });
  });
});
