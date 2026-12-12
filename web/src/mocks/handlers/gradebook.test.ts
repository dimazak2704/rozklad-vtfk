import { beforeEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { ApiError } from '@/api/errors';
import type {
  ControlPeriodComputationDto,
  ControlPeriodComputationRequest,
  GradebookAuditDto,
  GradebookColumnDto,
  GradebookDto,
  GradebookEntryBatchRequest,
  GradebookEntryBatchResponse,
  GradebookEntryOp,
  GradebookEntryOpResult,
  GradebookLabelDto,
  GradebookLessonLogDto,
  GradebookMarkDto,
  GradebookScaleDto,
  GradebookStudentLabelDto,
  GradebookSummaryDto,
  Page,
  SubgroupAssignmentDto,
} from '@/api/types';
import { ACTIVE_SEMESTER, groupNamed, teacherNamed } from '../fixtures';
import { apiPath } from '../kit';
import { DEMO_TRANSFER_FROM } from './contingent';
import {
  DEMO_FINAL_REASON,
  DEMO_OVERRIDE_REASON,
  demoGradebookId,
  LABEL_MADE_UP_ID,
  LABEL_REMOTE_ID,
  MARK_ABSENT_ID,
  MARK_LATE_ID,
  REMOTE_EDITOR,
  setMockGradebookViewer,
  simulateRemoteEdit,
} from './gradebook';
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

const STP = () => demoGradebookId('СТП');
const load = (id: string) => api.get<GradebookDto>(`/me/journal/gradebooks/${id}`);
let opCounter = 0;
const op = (fields: Omit<GradebookEntryOp, 'opId'> & { opId?: string }): GradebookEntryOp => ({ opId: `op-${(opCounter += 1)}`, ...fields });
const batch = (id: string, ops: GradebookEntryOp[], extra: Partial<GradebookEntryBatchRequest> = {}) =>
  api.post<GradebookEntryBatchResponse>(`/me/journal/gradebooks/${id}/entries/batch`, { atomic: false, source: 'GRID', ops, ...extra });

/** Стовпець пари за датою (і парою). */
const lessonAt = (gradebook: GradebookDto, date: string, pair?: number) =>
  gradebook.columns.find((c) => c.kind === 'LESSON' && c.date === date && (pair === undefined || c.pair === pair)) as GradebookColumnDto;
/** Студент, який був у групі весь семестр. */
const steady = (gradebook: GradebookDto) =>
  gradebook.students.find((s) => s.memberFrom === ACTIVE_SEMESTER.startsOn && s.memberTo === null)?.student.id as string;

beforeEach(() => {
  // четвер 19.11.2026, 10:00 у Києві
  setMockStandTime('2026-11-19T08:00:00Z');
});

describe('списки журналів', () => {
  it('Кренцін: СТП — власник, КМ — заміна; решта 4КІ1 — лише у списку адміністратора', async () => {
    const mine = await api.get<GradebookSummaryDto[]>('/me/journal/gradebooks', { semesterId: ACTIVE_SEMESTER.id });
    expect(mine.map((g) => [g.discipline.shortName, g.role])).toEqual([
      ['КМ', 'SUBSTITUTE'],
      ['СТП', 'OWNER'],
    ]);
    const all = await api.get<GradebookSummaryDto[]>('/admin/journal/gradebooks', { semesterId: ACTIVE_SEMESTER.id, groupId: groupNamed('4КІ1').id });
    expect(all.length).toBeGreaterThan(10);
    expect(all.find((g) => g.discipline.shortName === 'Ін.мова')).toMatchObject({ split: true, subgroups: [1, 2], role: 'ADMIN', studentCount: 25 });
    // як у core: без semesterId — активний семестр; без повʼязаного викладача «моїх» журналів немає
    expect(await api.get<GradebookSummaryDto[]>('/me/journal/gradebooks')).toEqual(mine);
    setMockGradebookViewer({ teacherId: null, admin: true });
    expect(await api.get<GradebookSummaryDto[]>('/me/journal/gradebooks')).toEqual([]);
  });

  it('адміністратор, який ще й заміна, у самому журналі — ADMIN (порядок ролей core: OWNER, ADMIN, SUBSTITUTE, CURATOR)', async () => {
    const km = await load(demoGradebookId('КМ'));
    expect(km.gradebook.role).toBe('ADMIN');
    expect(km.writeNeedsReason).toBe(true);
    expect(km.columns.length).toBeGreaterThan(1);
  });

  it('куратор бачить усі журнали групи лише для читання; викладач групи — чужі для перегляду (D-F2); сторонній — 403', async () => {
    const curator = groupNamed('4КІ1').curator?.id as string;
    setMockGradebookViewer({ teacherId: curator, admin: false });
    const list = await api.get<GradebookSummaryDto[]>('/me/journal/gradebooks', { semesterId: ACTIVE_SEMESTER.id });
    expect(list.length).toBeGreaterThan(10);
    expect(list.every((g) => g.role === 'CURATOR')).toBe(true);
    expect((await failure(api.get('/admin/journal/gradebooks', { semesterId: ACTIVE_SEMESTER.id }))).status).toBe(403);

    // Стець веде в 4КІ1 програмування: СТП відкривається, але лише для читання
    setMockGradebookViewer({ teacherId: teacherNamed('Стець').id, admin: false });
    const viewed = await load(STP());
    expect(viewed.gradebook.role).toBe('VIEWER');
    expect(viewed.columns.every((c) => !c.writable && c.readOnlyReason !== null)).toBe(true);
    // у «моїх журналах» чужі дисципліни групи не зʼявляються
    const mine = await api.get<GradebookSummaryDto[]>('/me/journal/gradebooks', { semesterId: ACTIVE_SEMESTER.id });
    expect(mine.map((g) => g.discipline.shortName)).toEqual(['Прогр.']);

    // Довгань у 4КІ1 не викладає
    setMockGradebookViewer({ teacherId: teacherNamed('Довгань').id, admin: false });
    expect(await failure(load(STP()))).toMatchObject({ status: 403, code: 'JOURNAL_NOT_OWNER' });
  });
});

describe('GET /api/me/journal/gradebooks/{id}', () => {
  it('СТП 4КІ1: 25 студентів, пари семестру, стовпець без пари, переїзд, додаткова, модуль', async () => {
    const gradebook = await load(STP());
    expect(gradebook.students).toHaveLength(25);
    expect(gradebook.students.map((s) => s.position)).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
    const lessons = gradebook.columns.filter((c) => c.kind === 'LESSON');
    expect(lessons.length).toBeGreaterThanOrEqual(30);
    expect(lessons.filter((c) => c.date <= '2026-11-30').length).toBeGreaterThanOrEqual(20);

    const orphan = gradebook.columns.filter((c) => c.state === 'ORPHANED');
    expect(orphan).toHaveLength(1);
    // як у core: стовпець без пари зберігає знімок пари, зникає лише урок
    expect(orphan[0]).toMatchObject({ date: '2026-10-13', writable: false, readOnlyReason: 'COLUMN_ORPHANED', lesson: { lessonId: null, origin: 'TEMPLATE', changeKind: null } });
    expect(orphan[0]?.entryCount).toBeGreaterThan(0);
    expect(gradebook.gradebook.orphanedCount).toBe(1);

    expect(lessonAt(gradebook, '2026-10-27')).toMatchObject({ pair: 4, startsAt: '12:10', movedFrom: { date: '2026-10-27', pair: 3 }, lesson: { changeKind: 'SWAP' } });
    expect(lessonAt(gradebook, '2026-11-11')).toMatchObject({ pair: 4, lesson: { origin: 'ADDITIONAL', changeKind: 'ADDITIONAL' } });
    // студент без перерв: один період навчання
    expect(gradebook.students.find((s) => s.student.id === steady(gradebook))?.memberships).toEqual([{ from: ACTIVE_SEMESTER.startsOn, to: null }]);
    expect(gradebook.columns.find((c) => c.kind === 'MODULE')).toMatchObject({ title: 'Модуль 1', shortTitle: 'М1', pair: null, writable: true });

    // минула пара — можна писати, майбутня — ще ні
    expect(lessonAt(gradebook, '2026-11-10')).toMatchObject({ writable: true, readOnlyReason: null });
    expect(lessonAt(gradebook, '2026-11-30')).toMatchObject({ writable: false, readOnlyReason: 'PAIR_NOT_STARTED' });
  });

  it('оцінки, «н», «в», «8 в», довідники й мітка «Дистанційне навчання» у трьох студентів', async () => {
    const gradebook = await load(STP());
    expect(gradebook.entries.some((e) => e.markId === MARK_ABSENT_ID)).toBe(true);
    expect(gradebook.entries.some((e) => e.markId === MARK_LATE_ID && e.grade === null)).toBe(true);
    expect(gradebook.entries.some((e) => e.markId === MARK_LATE_ID && e.grade !== null)).toBe(true);
    expect(gradebook.entries.every((e) => e.grade === null || (e.grade >= 1 && e.grade <= 12))).toBe(true);
    expect(gradebook.marks.map((m) => [m.code, m.scope])).toEqual([
      ['н', 'COLLEGE'],
      ['в', 'COLLEGE'],
      ['на', 'COLLEGE'],
      ['доп', 'TEACHER'],
    ]);
    expect(gradebook.labels.every((l) => l.meaning.length > 0)).toBe(true);
    expect(gradebook.studentLabels.filter((l) => l.labelId === LABEL_REMOTE_ID)).toHaveLength(3);
    expect(gradebook.log.length).toBeGreaterThan(0);
    expect(gradebook.writeNeedsReason).toBe(false);
    // переведений студент не має клітинок до переведення
    const transferred = gradebook.students.find((s) => s.memberFrom === DEMO_TRANSFER_FROM)?.student.id;
    const columnDate = new Map(gradebook.columns.map((c) => [c.id, c.date]));
    expect(gradebook.entries.filter((e) => e.studentId === transferred).every((e) => (columnDate.get(e.columnId) as string) >= DEMO_TRANSFER_FROM)).toBe(true);
  });

  it('ETag з ревізією: той самий — 304, після запису — нове тіло', async () => {
    const url = new URL(apiPath(`/me/journal/gradebooks/${STP()}`), window.location.origin);
    const first = await fetch(url);
    const etag = first.headers.get('ETag') as string;
    expect(etag).toMatch(/^"r\d+-c\d+-OWNER"$/);
    expect((await fetch(url, { headers: { 'If-None-Match': etag } })).status).toBe(304);
    const gradebook = (await first.json()) as GradebookDto;
    await batch(gradebook.gradebook.id, [op({ columnId: lessonAt(gradebook, '2026-11-10').id, studentId: steady(gradebook), grade: 9 })]);
    expect((await fetch(url, { headers: { 'If-None-Match': etag } })).status).toBe(200);
  });

  it('невідомий журнал — 404', async () => {
    expect((await failure(load('00000000-0000-4000-8000-000000000000'))).status).toBe(404);
  });
});

describe('POST …/entries/batch', () => {
  it('APPLIED, повтор opId — DUPLICATE, стара версія — CONFLICT з поточним значенням; ревізія росте, аудит пишеться', async () => {
    const gradebook = await load(STP());
    const column = lessonAt(gradebook, '2026-11-10');
    const studentId = gradebook.students.find((s) => !gradebook.entries.some((e) => e.columnId === column.id && e.studentId === s.student.id) && s.memberTo === null)?.student.id as string;

    const first = await batch(gradebook.gradebook.id, [op({ opId: 'op-a', columnId: column.id, studentId, baseVersion: null, grade: 11, markCode: 'В' })]);
    expect(first.revision).toBe(gradebook.revision + 1);
    expect(first.results[0]).toMatchObject({ status: 'APPLIED', entry: { grade: 11, markId: MARK_LATE_ID, version: 0, updatedBy: 'Кренцін' } });

    const again = await batch(gradebook.gradebook.id, [op({ opId: 'op-a', columnId: column.id, studentId, baseVersion: null, grade: 11 })]);
    expect(again).toMatchObject({ revision: first.revision, results: [{ status: 'DUPLICATE', entry: { grade: 11, version: 0 } }] });

    const stale = await batch(gradebook.gradebook.id, [op({ columnId: column.id, studentId, baseVersion: null, grade: 4 })]);
    expect(stale.results[0]).toMatchObject({ status: 'CONFLICT', current: { grade: 11, version: 0 } });

    const update = await batch(gradebook.gradebook.id, [op({ columnId: column.id, studentId, baseVersion: 0, markCode: null })]);
    expect(update.results[0]).toMatchObject({ status: 'APPLIED', entry: { grade: 11, markId: null, version: 1 } });

    const history = await api.get<Page<GradebookAuditDto>>(`/me/journal/gradebooks/${gradebook.gradebook.id}/history`, { studentId, columnId: column.id });
    expect(history.items.map((a) => [a.op, a.before?.markCode ?? null, a.after?.markCode ?? null])).toEqual([
      ['UPDATE', 'в', null],
      ['CREATE', null, 'в'],
    ]);
  });

  it('відмови з кодами: шкала, позначка, майбутня пара, без пари, не в групі', async () => {
    const gradebook = await load(STP());
    const held = lessonAt(gradebook, '2026-11-10').id;
    const studentId = steady(gradebook);
    const transferred = gradebook.students.find((s) => s.memberFrom === DEMO_TRANSFER_FROM)?.student.id as string;
    const response = await batch(gradebook.gradebook.id, [
      op({ columnId: held, studentId, grade: 13 }),
      op({ columnId: held, studentId, markCode: 'зк' }),
      op({ columnId: lessonAt(gradebook, '2026-11-30').id, studentId, grade: 10 }),
      op({ columnId: gradebook.columns.find((c) => c.state === 'ORPHANED')?.id as string, studentId, grade: 10 }),
      op({ columnId: lessonAt(gradebook, '2026-09-01').id, studentId: transferred, grade: 10 }),
      op({ columnId: 'unknown', studentId, grade: 10 }),
    ]);
    expect(response.results.map((r) => [r.status, r.problem?.code])).toEqual([
      ['REJECTED', 'GRADE_OUT_OF_SCALE'],
      ['REJECTED', 'MARK_UNKNOWN'],
      ['REJECTED', 'PAIR_NOT_STARTED'],
      ['REJECTED', 'COLUMN_ORPHANED'],
      ['REJECTED', 'STUDENT_NOT_IN_GRADEBOOK'],
      ['REJECTED', 'COLUMN_NOT_FOUND'],
    ]);
    expect(response.revision).toBe(gradebook.revision);
  });

  it('атомарна вставка з однією відмовою — 422 з results і нічого не збережено', async () => {
    const gradebook = await load(STP());
    const held = lessonAt(gradebook, '2026-11-10').id;
    const studentId = steady(gradebook);
    const error = await failure(
      batch(gradebook.gradebook.id, [op({ columnId: held, studentId, grade: 12 }), op({ columnId: held, studentId, grade: 0 })], { atomic: true, source: 'PASTE' }),
    );
    expect(error).toMatchObject({ status: 422, code: 'GRADEBOOK_BATCH_REJECTED' });
    expect(error.batchResults.map((r) => r.status)).toEqual(['APPLIED', 'REJECTED']);
    const after = await load(gradebook.gradebook.id);
    expect(after.revision).toBe(gradebook.revision);
    expect(after.entries).toEqual(gradebook.entries);
  });

  it('clear і порожнє значення прибирають клітинку', async () => {
    const gradebook = await load(STP());
    const [first, second] = gradebook.entries.filter((e) => e.grade !== null && e.markId === null && e.comment === null && e.labelId === null);
    const response = await batch(gradebook.gradebook.id, [
      op({ columnId: first?.columnId as string, studentId: first?.studentId as string, clear: true }),
      op({ columnId: second?.columnId as string, studentId: second?.studentId as string, grade: null }),
    ]);
    expect(response.results.map((r) => [r.status, r.entry])).toEqual([
      ['APPLIED', null],
      ['APPLIED', null],
    ]);
    expect((await load(gradebook.gradebook.id)).entries).toHaveLength(gradebook.entries.length - 2);
  });

  it('перевірка пакета: порожній, понад 500 дій, адміністратор без причини — 400', async () => {
    const id = STP();
    expect((await failure(batch(id, []))).fieldErrors()).toEqual({ ops: 'Немає жодної дії' });
    const many = Array.from({ length: 501 }, () => op({ columnId: 'c', studentId: 's', grade: 5 }));
    expect((await failure(batch(id, many))).fieldErrors()).toEqual({ ops: 'Не більше 500 дій за раз' });
    setMockGradebookViewer({ teacherId: null, admin: true });
    expect((await failure(batch(id, [op({ columnId: 'c', studentId: 's', grade: 5 })]))).fieldErrors()).toEqual({
      reason: 'Адміністратор вносить зміни лише з причиною.',
    });
  });

  it('адміністратор пише з причиною — аудит її зберігає; куратор — 403', async () => {
    const gradebook = await load(STP());
    setMockGradebookViewer({ teacherId: null, admin: true });
    const column = lessonAt(gradebook, '2026-11-10').id;
    const studentId = steady(gradebook);
    await batch(gradebook.gradebook.id, [op({ columnId: column, studentId, grade: 7 })], { reason: 'Виправлення за заявою викладача' });
    const [audit] = (await api.get<Page<GradebookAuditDto>>(`/me/journal/gradebooks/${gradebook.gradebook.id}/history`)).items;
    expect(audit).toMatchObject({ actor: 'Адміністратор', reason: 'Виправлення за заявою викладача', source: 'GRID', after: { grade: 7 } });

    setMockGradebookViewer({ teacherId: groupNamed('4КІ1').curator?.id as string, admin: false });
    const error = await failure(batch(gradebook.gradebook.id, [op({ columnId: column, studentId, grade: 7 })]));
    expect(error).toMatchObject({ status: 403, code: 'JOURNAL_NOT_OWNER' });
  });
});

describe('заміна (SUBSTITUTE)', () => {
  it('бачить лише свій стовпець і пише в нього 14 днів після пари', async () => {
    setMockGradebookViewer({ teacherId: teacherNamed('Кренцін').id, admin: false });
    const id = demoGradebookId('КМ');
    const gradebook = await load(id);
    expect(gradebook.gradebook.role).toBe('SUBSTITUTE');
    expect(gradebook.columns).toHaveLength(1);
    const [column] = gradebook.columns as [GradebookColumnDto];
    expect(column).toMatchObject({ date: '2026-11-12', writable: true, lesson: { changeKind: 'REPLACE_TEACHER', teacher: { shortName: 'Кренцін' } } });
    const ok = await batch(id, [op({ columnId: column.id, studentId: steady(gradebook), markCode: 'н' })]);
    expect(ok.results[0]?.status).toBe('APPLIED');

    setMockStandTime('2026-11-27T08:00:00Z');
    const late = await batch(id, [op({ columnId: column.id, studentId: steady(gradebook), grade: 8 })]);
    expect(late.results[0]?.problem?.code).toBe('SUBSTITUTE_EXPIRED');
  });
});

describe('поділена дисципліна (Ін.мова)', () => {
  it('стовпці несуть підгрупу; студент іншої підгрупи — відмова; перехід між підгрупами враховано', async () => {
    const id = demoGradebookId('Ін.мова');
    const gradebook = await load(id);
    expect(gradebook.gradebook).toMatchObject({ role: 'ADMIN', split: true });
    expect(gradebook.writeNeedsReason).toBe(true);
    expect(new Set(gradebook.columns.map((c) => c.subgroupNumber))).toEqual(new Set([1, 2]));
    const moved = gradebook.students.find((s) => s.subgroups.length === 2) as GradebookDto['students'][number];
    expect(moved.subgroups.map((s) => s.number)).toEqual([2, 1]);

    const column = (date: string, subgroup: number) =>
      gradebook.columns.find((c) => c.date === date && c.subgroupNumber === subgroup) as GradebookColumnDto;
    const reason = { reason: 'Перенесення з паперового журналу' };
    // до 12.10 студент у 2-й підгрупі, після — у 1-й
    const response = await batch(
      id,
      [op({ columnId: column('2026-10-08', 2).id, studentId: moved.student.id, grade: 10 }), op({ columnId: column('2026-11-12', 1).id, studentId: moved.student.id, grade: 9 })],
      reason,
    );
    expect(response.results.map((r) => r.status)).toEqual(['APPLIED', 'APPLIED']);
    const wrong = await batch(id, [op({ columnId: column('2026-11-12', 2).id, studentId: moved.student.id, grade: 10 })], reason);
    expect(wrong.results[0]?.problem?.code).toBe('STUDENT_NOT_IN_GRADEBOOK');
  });

  it('власник змінює поділ для своєї дисципліни; не поділена — 422', async () => {
    const english = demoGradebookId('Ін.мова');
    setMockGradebookViewer({ teacherId: teacherNamed('Прокопчук').id, admin: false });
    const before = await api.get<SubgroupAssignmentDto[]>(`/me/journal/gradebooks/${english}/subgroups`);
    expect(before.every((a) => a.discipline === null)).toBe(true); // поки що типовий поділ групи
    const studentId = before.find((a) => a.subgroupNumber === 1 && a.validTo === null)?.studentId as string;
    const after = await api.put<SubgroupAssignmentDto[]>(`/me/journal/gradebooks/${english}/subgroups`, { from: '2026-11-19', items: [{ studentId, subgroupNumber: 2 }] });
    const own = after.filter((a) => a.studentId === studentId);
    expect(own.every((a) => a.discipline?.shortName === 'Ін.мова')).toBe(true);
    expect(own.find((a) => a.validTo === null)?.subgroupNumber).toBe(2);
    const gradebook = await load(english);
    expect(gradebook.gradebook.role).toBe('OWNER');
    expect(gradebook.students.find((s) => s.student.id === studentId)?.subgroups.at(-1)).toMatchObject({ number: 2, validFrom: '2026-11-19' });

    setMockGradebookViewer({ teacherId: teacherNamed('Кренцін').id, admin: false });
    const error = await failure(api.put(`/me/journal/gradebooks/${STP()}/subgroups`, { items: [] }));
    expect(error).toMatchObject({ status: 422, code: 'GRADEBOOK_NOT_SPLIT' });
  });
});

describe('власні стовпці', () => {
  const columns = () => `/me/journal/gradebooks/${STP()}/columns`;

  it('створення, правка з версією, видалення з оцінками лише з підтвердженням', async () => {
    const created = await api.post<GradebookColumnDto>(columns(), { kind: 'CONTROL', title: 'Контрольна робота 1', shortTitle: 'КР1', date: '2026-11-03' });
    expect(created).toMatchObject({ kind: 'CONTROL', state: 'ACTIVE', pair: null, position: 100, writable: true, entryCount: 0, version: 0 });
    const updated = await api.put<GradebookColumnDto>(`${columns()}/${created.id}`, { kind: 'CONTROL', title: 'КР 1', date: '2026-11-03', version: 0 });
    expect(updated).toMatchObject({ title: 'КР 1', version: 1 });
    expect((await failure(api.put(`${columns()}/${created.id}`, { kind: 'CONTROL', title: 'x', date: '2026-11-03', version: 0 }))).isStaleData).toBe(true);

    const gradebook = await load(STP());
    await batch(STP(), [op({ columnId: created.id, studentId: steady(gradebook), grade: 9 })]);
    const blocked = await failure(api.delete(`${columns()}/${created.id}`));
    expect(blocked).toMatchObject({ status: 409, code: 'COLUMN_HAS_ENTRIES' });
    // як у core: розширення `entries` — скільки клітинок у стовпці
    const raw = await fetch(new URL(apiPath(`${columns()}/${created.id}`), window.location.origin), { method: 'DELETE' });
    expect(((await raw.json()) as { entries: number }).entries).toBe(1);
    // вид стовпця після створення не змінюється (400 на kind)
    expect((await failure(api.put(`${columns()}/${created.id}`, { kind: 'MODULE', title: 'КР 1', date: '2026-11-03', version: 1 }))).fieldErrors()).toEqual({
      kind: 'Вид стовпця не змінюється: створіть новий стовпець.',
    });
    await api.delete(`${columns()}/${created.id}`, { query: { withEntries: true } });
    const after = await load(STP());
    expect(after.columns.some((c) => c.id === created.id)).toBe(false);
    expect(after.entries.some((e) => e.columnId === created.id)).toBe(false);
    const audits = (await api.get<Page<GradebookAuditDto>>(`/me/journal/gradebooks/${STP()}/history`, { columnId: created.id })).items;
    expect(audits.map((a) => a.op)).toEqual(['DELETE_COLUMN', 'CREATE', 'CONFIG', 'CONFIG']);
    expect(audits[0]?.before).toMatchObject({ kind: 'CONTROL', title: 'КР 1', entries: [{ grade: 9 }] });
  });

  it('адміністратор змінює стовпці лише з причиною; вона в аудиті', async () => {
    setMockGradebookViewer({ teacherId: null, admin: true });
    const body = { kind: 'MODULE', title: 'Модуль 2', date: '2026-11-05' };
    expect((await failure(api.post(columns(), body))).fieldErrors()).toEqual({ reason: 'Адміністратор вносить зміни лише з причиною.' });
    const created = await api.post<GradebookColumnDto>(columns(), { ...body, reason: 'Заявка викладача' });
    expect((await failure(api.delete(`${columns()}/${created.id}`))).fieldErrors()).toEqual({ reason: 'Адміністратор вносить зміни лише з причиною.' });
    await api.delete(`${columns()}/${created.id}`, { query: { reason: 'Помилково додано' } });
    const audits = (await api.get<Page<GradebookAuditDto>>(`/me/journal/gradebooks/${STP()}/history`, { columnId: created.id })).items;
    expect(audits.map((a) => [a.op, a.actor, a.reason])).toEqual([
      ['CONFIG', 'Адміністратор', 'Помилково додано'],
      ['CONFIG', 'Адміністратор', 'Заявка викладача'],
    ]);
  });

  it('стовпець пари вручну не створити й не видалити; КП — фаза 1b; стовпець без пари — можна', async () => {
    expect(await failure(api.post(columns(), { kind: 'LESSON', title: 'Пара', date: '2026-11-03' }))).toMatchObject({ status: 422, code: 'COLUMN_NOT_CUSTOM' });
    expect(await failure(api.post(columns(), { kind: 'CONTROL_PERIOD', title: 'КП 1', date: '2026-11-03' }))).toMatchObject({
      status: 422,
      code: 'COLUMN_KIND_NOT_SUPPORTED',
    });
    const gradebook = await load(STP());
    expect(await failure(api.delete(`${columns()}/${lessonAt(gradebook, '2026-11-10').id}`))).toMatchObject({ status: 422, code: 'COLUMN_NOT_CUSTOM' });
    const orphan = gradebook.columns.find((c) => c.state === 'ORPHANED') as GradebookColumnDto;
    await api.delete(`${columns()}/${orphan.id}`, { query: { withEntries: true, version: orphan.version } });
    expect((await load(STP())).gradebook.orphanedCount).toBe(0);
  });

  it('поля перевіряються; куратор стовпців не змінює', async () => {
    const error = await failure(api.post(columns(), { kind: 'MODULE', title: ' ', date: '2027-01-10', subgroupNumber: 3 }));
    expect(error.fieldErrors()).toEqual({ date: 'Дата в межах семестру', subgroupNumber: 'Немає такої підгрупи', title: 'Обовʼязкове поле' });
    setMockGradebookViewer({ teacherId: groupNamed('4КІ1').curator?.id as string, admin: false });
    expect(await failure(api.post(columns(), { kind: 'MODULE', title: 'М2', date: '2026-11-03' }))).toMatchObject({ status: 403, code: 'JOURNAL_NOT_OWNER' });
  });
});

describe('довідники викладача', () => {
  it('позначки: коледжу, потім мої; код не повторює видимі без огляду на регістр; позначку коледжу не змінити', async () => {
    const marks = await api.get<GradebookMarkDto[]>('/me/journal/marks');
    expect(marks.map((m) => [m.code, m.scope])).toEqual([
      ['н', 'COLLEGE'],
      ['в', 'COLLEGE'],
      ['на', 'COLLEGE'],
      ['доп', 'TEACHER'],
    ]);
    const clash = await failure(api.post('/me/journal/marks', { code: 'Н', meaning: 'Нема' }));
    expect(clash.fieldErrors()).toEqual({ code: 'Код «н» уже має позначка коледжу «Відсутній на парі».' });
    expect((await failure(api.post('/me/journal/marks', { code: 'зк', meaning: 'Залік', averageMode: 'VALUE' }))).fieldErrors()).toEqual({
      numericValue: 'Для режиму «своє значення» вкажіть число від 0 до 12.',
    });
    expect(await failure(api.put(`/me/journal/marks/${MARK_ABSENT_ID}`, { code: 'н', meaning: 'x', version: 0 }))).toMatchObject({ status: 403, code: 'JOURNAL_NOT_OWNER' });

    const created = await api.post<GradebookMarkDto>('/me/journal/marks', { code: 'зк', meaning: 'Залік з курсової', averageMode: 'VALUE', numericValue: 12, colorToken: 'add' });
    expect(created).toMatchObject({ scope: 'TEACHER', code: 'зк', numericValue: 12, version: 0 });
    const updated = await api.put<GradebookMarkDto>(`/me/journal/marks/${created.id}`, { code: 'зк', meaning: 'Залік', averageMode: 'IGNORE', version: 0 });
    expect(updated).toMatchObject({ meaning: 'Залік', numericValue: null, version: 1 });
    expect((await failure(api.put(`/me/journal/marks/${created.id}`, { code: 'зк', meaning: 'Залік', version: 0 }))).status).toBe(409);
    // нова позначка одразу пишеться в журнал: «ЗК» = «зк»
    const gradebook = await load(STP());
    const column = lessonAt(gradebook, '2026-11-10');
    await batch(STP(), [op({ columnId: column.id, studentId: steady(gradebook), markCode: 'ЗК' })]);
    expect(await failure(api.delete(`/me/journal/marks/${created.id}`, { query: { version: 1 } }))).toMatchObject({ status: 409 });

    setMockGradebookViewer({ teacherId: teacherNamed('Стець').id, admin: false });
    expect((await api.get<GradebookMarkDto[]>('/me/journal/marks')).map((m) => m.code)).toEqual(['н', 'в', 'на']);
    expect((await failure(api.delete(`/me/journal/marks/${created.id}`))).status).toBe(404);
    setMockGradebookViewer({ teacherId: null, admin: true });
    expect(await failure(api.get('/me/journal/marks'))).toMatchObject({ status: 403 });
  });

  it('мітки: значення обовʼязкове, назва не повторюється, невикористану можна видалити', async () => {
    expect((await failure(api.post('/me/journal/labels', { target: 'CELL', name: 'Відпрацьовано', meaning: '' }))).fieldErrors()).toEqual({
      meaning: 'Обовʼязкове поле: це легенда журналу',
      name: 'Мітка «Відпрацьовано» у вас уже є.',
    });
    const label = await api.post<GradebookLabelDto>('/me/journal/labels', { target: 'STUDENT', name: 'Староста', meaning: 'Староста групи', colorToken: 'accent' });
    expect((await api.get<GradebookLabelDto[]>('/me/journal/labels')).at(-1)).toMatchObject({ name: 'Староста', scope: 'TEACHER' });
    await api.delete(`/me/journal/labels/${label.id}`, { query: { version: 0 } });
    expect((await api.get<GradebookLabelDto[]>('/me/journal/labels')).some((l) => l.id === label.id)).toBe(false);
  });
});

describe('мітки студентів, повернення значення, CSV', () => {
  it('мітка студенту в цьому журналі — у журналі, знята — зникає; чужа мітка — 400', async () => {
    const gradebook = await load(STP());
    const studentId = steady(gradebook);
    const madeUp = await failure(api.post(`/me/journal/gradebooks/${STP()}/student-labels`, { studentId, labelId: LABEL_MADE_UP_ID }));
    expect(madeUp.fieldErrors()).toEqual({ labelId: 'Такої мітки студента немає' });
    const created = await api.post<GradebookStudentLabelDto>(`/me/journal/gradebooks/${STP()}/student-labels`, { studentId, labelId: LABEL_REMOTE_ID });
    expect(created).toMatchObject({ studentId, gradebookId: STP(), validFrom: ACTIVE_SEMESTER.startsOn });
    expect((await load(STP())).studentLabels.some((l) => l.id === created.id)).toBe(true);
    await api.delete(`/me/journal/gradebooks/${STP()}/student-labels/${created.id}`, { query: { version: 0 } });
    expect((await load(STP())).studentLabels.some((l) => l.id === created.id)).toBe(false);
  });

  it('«Повернути це значення» пише значення до зміни новим записом аудиту', async () => {
    const gradebook = await load(STP());
    const column = lessonAt(gradebook, '2026-11-10');
    const studentId = steady(gradebook);
    await batch(STP(), [op({ columnId: column.id, studentId, grade: 5, markCode: null, clear: undefined })]);
    await batch(STP(), [op({ columnId: column.id, studentId, grade: 9 })]);
    const history = await api.get<Page<GradebookAuditDto>>(`/me/journal/gradebooks/${STP()}/history`, { columnId: column.id, studentId });
    const change = history.items[0] as GradebookAuditDto;
    expect([change.before?.grade, change.after?.grade]).toEqual([5, 9]);
    const result = await api.post<GradebookEntryOpResult>(`/me/journal/gradebooks/${STP()}/history/${change.id}/restore`, {});
    expect(result).toMatchObject({ status: 'APPLIED', entry: { grade: 5 } });
    const after = await api.get<Page<GradebookAuditDto>>(`/me/journal/gradebooks/${STP()}/history`, { columnId: column.id, studentId });
    expect(after.items).toHaveLength(history.items.length + 1);
    expect((await failure(api.post(`/me/journal/gradebooks/${STP()}/history/unknown/restore`, {}))).status).toBe(404);
    // зміну налаштувань (не клітинки) не відновити — 422, як у core
    const label = await api.post<GradebookStudentLabelDto>(`/me/journal/gradebooks/${STP()}/student-labels`, { studentId, labelId: LABEL_REMOTE_ID });
    const config = (await api.get<Page<GradebookAuditDto>>(`/me/journal/gradebooks/${STP()}/history`, { studentId })).items.find(
      (a) => a.op === 'CONFIG' && (a.after as Record<string, unknown> | null)?.studentLabelId === label.id,
    ) as GradebookAuditDto;
    expect(await failure(api.post(`/me/journal/gradebooks/${STP()}/history/${config.id}/restore`, {}))).toMatchObject({
      status: 422,
      code: 'AUDIT_NOT_RESTORABLE',
    });
  });

  it('повернення, яке порушує правила, — 422 GRADEBOOK_BATCH_REJECTED з results (атомарний пакет core)', async () => {
    const gradebook = await load(STP());
    const column = lessonAt(gradebook, '2026-11-10');
    const studentId = steady(gradebook);
    await batch(STP(), [op({ columnId: column.id, studentId, markCode: 'доп' })]);
    await batch(STP(), [op({ columnId: column.id, studentId, markCode: 'н' })]);
    const change = (await api.get<Page<GradebookAuditDto>>(`/me/journal/gradebooks/${STP()}/history`, { columnId: column.id, studentId })).items[0] as GradebookAuditDto;
    // позначки «доп» більше немає серед моїх: повернути її не можна
    setMockGradebookViewer({ teacherId: null, admin: true });
    const error = await failure(api.post(`/me/journal/gradebooks/${STP()}/history/${change.id}/restore`, { reason: 'Перевірка' }));
    expect(error).toMatchObject({ status: 422, code: 'GRADEBOOK_BATCH_REJECTED' });
    expect(error.batchResults[0]?.problem?.code).toBe('MARK_UNKNOWN');
  });

  it('CSV: BOM, «;», шапка з датами й парами, клітинка «8 в»', async () => {
    const file = await api.file(`/me/journal/gradebooks/${STP()}/export.csv`);
    expect(file.name).toBe('4КІ1 СТП.csv');
    const bytes = new Uint8Array(await file.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder().decode(bytes.slice(3));
    const [header, first] = text.split('\r\n');
    expect(header).toMatch(/^№;Студент;\d\d\.\d\d п\.\d;/);
    expect(header).toContain(';М1;');
    expect(first).toMatch(/^1;\S+ \S+/);
    expect(text).toMatch(/;\d{1,2} в;/);
  });
});

describe('хвиля 1f: шкала, колір стовпця, тема пари, журнали групи (OWNER-FEEDBACK 2026-11-20)', () => {
  const owner = () => setMockGradebookViewer({ teacherId: teacherNamed('Кренцін').id, admin: false });

  it('шкала журналу у DTO і в перевірці запису: 12-бальний СТП, 5-бальний журнал без демо-оцінок', async () => {
    owner();
    const stp = await load(STP());
    expect(stp.scale).toMatchObject({ scale: 'TWELVE', min: 1, max: 12 });
    expect(stp.gradebook.gradeScale).toBe('TWELVE');
    setMockGradebookViewer({ teacherId: teacherNamed('Кренцін').id, admin: true });
    const five = (await api.get<GradebookSummaryDto[]>('/admin/journal/gradebooks', { semesterId: ACTIVE_SEMESTER.id })).find((g) => g.gradeScale === 'FIVE');
    expect(five).toBeDefined();
    const gradebook = await load(five?.id as string);
    const column = gradebook.columns.find((c) => c.writable && c.subgroupNumber === 0) as GradebookColumnDto;
    const response = await batch(gradebook.gradebook.id, [op({ columnId: column.id, studentId: steady(gradebook), grade: 6 }), op({ columnId: column.id, studentId: steady(gradebook), grade: 5 })], {
      reason: 'Перевірка шкали',
    });
    expect(response.results.map((r) => [r.status, r.problem?.code ?? null])).toEqual([
      ['REJECTED', 'GRADE_OUT_OF_SCALE'],
      ['APPLIED', null],
    ]);
    expect(response.results[0]?.problem?.detail).toBe('Оцінка в цьому журналі — ціле число від 1 до 5.');
  });

  it('колір стовпця пари: лише колір і пояснення, з версією й аудитом; застаріла версія — 409; чужа назва — 400', async () => {
    owner();
    const gradebook = await load(STP());
    const lesson = lessonAt(gradebook, '2026-11-10');
    const url = `/me/journal/gradebooks/${STP()}/columns/${lesson.id}`;
    const saved = await api.put<GradebookColumnDto>(url, { kind: 'LESSON', colour: 'teal', colourMeaning: ' практичні ', version: lesson.version });
    expect(saved).toMatchObject({ id: lesson.id, kind: 'LESSON', colour: 'teal', colourMeaning: 'практичні', version: lesson.version + 1, date: lesson.date });
    const after = await load(STP());
    expect(after.revision).toBeGreaterThan(gradebook.revision);
    const history = await api.get<Page<GradebookAuditDto>>(`/me/journal/gradebooks/${STP()}/history`, { columnId: lesson.id });
    expect(history.items[0]).toMatchObject({ op: 'CONFIG', after: expect.objectContaining({ colour: 'teal' }) });

    expect(await failure(api.put(url, { kind: 'LESSON', colour: 'red', colourMeaning: '', version: lesson.version }))).toMatchObject({ status: 409 });
    expect((await failure(api.put(url, { kind: 'LESSON', colour: 'magenta', colourMeaning: '', version: saved.version }))).status).toBe(400);
    const cleared = await api.put<GradebookColumnDto>(url, { kind: 'LESSON', colour: '', colourMeaning: 'без кольору не зберігається', version: saved.version });
    expect(cleared).toMatchObject({ colour: null, colourMeaning: null });
    // демо: «Модуль 1» має колір з поясненням, а повна зміна власного стовпця колір не губить
    const module = after.columns.find((c) => c.kind === 'MODULE') as GradebookColumnDto;
    expect(module).toMatchObject({ colour: 'violet', colourMeaning: 'модульний контроль' });
    const renamed = await api.put<GradebookColumnDto>(`/me/journal/gradebooks/${STP()}/columns/${module.id}`, {
      kind: 'MODULE',
      title: 'Модуль 1 (тести)',
      date: module.date,
      version: module.version,
    });
    expect(renamed).toMatchObject({ title: 'Модуль 1 (тести)', colour: 'violet' });
  });

  it('тема пари: створення з version null, зміна з версією, 409 на застарілій, 400 на задовгій, порожня — прибрати', async () => {
    owner();
    const gradebook = await load(STP());
    const lesson = lessonAt(gradebook, '2026-11-09');
    expect(gradebook.log.some((l) => l.columnId === lesson.id)).toBe(false);
    const url = `/me/journal/columns/${lesson.id}/log`;
    const created = await api.put<GradebookLessonLogDto>(url, { topic: ' Патерни: стратегія ', version: null });
    expect(created).toMatchObject({ columnId: lesson.id, topic: 'Патерни: стратегія', version: 0 });
    expect((await load(STP())).log.find((l) => l.columnId === lesson.id)?.topic).toBe('Патерни: стратегія');

    expect(await failure(api.put(url, { topic: 'Інша тема', version: null }))).toMatchObject({ status: 409 });
    expect((await failure(api.put(url, { topic: 'я'.repeat(501), version: 0 }))).status).toBe(400);
    const cleared = await api.put<GradebookLessonLogDto>(url, { topic: '  ', version: 0 });
    expect(cleared).toMatchObject({ topic: null, version: 1 });
  });

  it('тема: перегляд групи — 403; майбутню пару планують наперед; адміністратор без причини — 400; немає стовпця — 404', async () => {
    const gradebook = await load(STP());
    const held = lessonAt(gradebook, '2026-11-09');
    const future = gradebook.columns.find((c) => c.kind === 'LESSON' && c.date > '2026-11-19') as GradebookColumnDto;
    setMockGradebookViewer({ teacherId: teacherNamed('Стець').id, admin: false });
    expect(await failure(api.put(`/me/journal/columns/${held.id}/log`, { topic: 'Чужа тема', version: null }))).toMatchObject({ status: 403 });
    owner();
    // тему вказують і до початку пари (`LessonLogService.TOPIC_ALLOWED` у core), оцінки — ні
    expect(await api.put<GradebookLessonLogDto>(`/me/journal/columns/${future.id}/log`, { topic: 'Наперед', version: null })).toMatchObject({ topic: 'Наперед' });
    setMockGradebookViewer({ teacherId: null, admin: true });
    expect((await failure(api.put(`/me/journal/columns/${held.id}/log`, { topic: 'Без причини', version: null }))).status).toBe(400);
    expect((await failure(api.put('/me/journal/columns/no-such-column/log', { topic: 'x', version: null }))).status).toBe(404);
  });

  it('журнали групи (D-F2): викладач групи бачить усі, свої — з роллю, чужі — VIEWER; сторонній — 404', async () => {
    const group = groupNamed('4КІ1').id;
    setMockGradebookViewer({ teacherId: teacherNamed('Стець').id, admin: false });
    const list = await api.get<GradebookSummaryDto[]>(`/me/journal/groups/${group}/gradebooks`, { semesterId: ACTIVE_SEMESTER.id });
    expect(list.length).toBeGreaterThan(10);
    expect(list.find((g) => g.discipline.shortName === 'Прогр.')?.role).toBe('OWNER');
    expect(list.filter((g) => g.discipline.shortName !== 'Прогр.').every((g) => g.role === 'VIEWER')).toBe(true);
    // запис у чужий журнал — відмова, як і раніше
    const stp = await load(STP());
    const column = lessonAt(stp, '2026-11-09');
    expect(await failure(batch(STP(), [op({ columnId: column.id, studentId: steady(stp), grade: 5 })]))).toMatchObject({ status: 403 });

    setMockGradebookViewer({ teacherId: teacherNamed('Довгань').id, admin: false });
    expect((await failure(api.get(`/me/journal/groups/${group}/gradebooks`))).status).toBe(404);
  });

  it('англійська другої підгрупи не ставить оцінку студентові першої (D-F2, регресія)', async () => {
    const id = demoGradebookId('Ін.мова');
    setMockGradebookViewer({ teacherId: teacherNamed('Гарболінська').id, admin: false });
    const gradebook = await load(id);
    expect(gradebook.gradebook.role).toBe('OWNER');
    const first = gradebook.columns.find((c) => c.subgroupNumber === 1 && c.date <= '2026-11-19') as GradebookColumnDto;
    const second = gradebook.columns.find((c) => c.subgroupNumber === 2 && c.date <= '2026-11-19' && c.writable) as GradebookColumnDto;
    expect(first).toMatchObject({ writable: false, readOnlyReason: 'OTHER_SUBGROUP' });
    expect(second.writable).toBe(true);
    const studentOfFirst = gradebook.students.find((s) => s.subgroups.length === 1 && s.subgroups[0]?.number === 1)?.student.id as string;
    const response = await batch(id, [op({ columnId: first.id, studentId: studentOfFirst, grade: 10 })]);
    expect(response.results[0]).toMatchObject({ status: 'REJECTED', problem: { code: 'OTHER_SUBGROUP' } });

    // викладач першої підгрупи пише своїм
    setMockGradebookViewer({ teacherId: teacherNamed('Прокопчук').id, admin: false });
    const own = await batch(id, [op({ columnId: first.id, studentId: studentOfFirst, grade: 10 })]);
    expect(own.results[0]?.status).toBe('APPLIED');
  });
});

describe('хвиля 1: КП, шкала журналу, жива зміна (lane 1-1b)', () => {
  const owner = () => setMockGradebookViewer({ teacherId: teacherNamed('Кренцін').id, admin: false });
  const kpColumn = (gradebook: GradebookDto, number: number) => {
    const ref = gradebook.controlPeriods?.find((item) => item.number === number);
    return gradebook.columns.find((c) => c.id === ref?.columnId) as GradebookColumnDto;
  };
  const computation = (columnId: string) => api.get<ControlPeriodComputationDto>(`/me/journal/columns/${columnId}/computation`);
  const request = (dto: ControlPeriodComputationDto, patch: Partial<ControlPeriodComputationRequest> = {}): ControlPeriodComputationRequest => ({
    version: dto.version,
    mode: dto.mode,
    includeKinds: dto.includeKinds,
    rounding: dto.rounding,
    decimals: dto.decimals,
    minGrades: dto.minGrades,
    marked: dto.columns.flatMap((c) => (c.ticked === null ? [] : [{ columnId: c.id, included: c.ticked }])),
    overrides: null,
    ...patch,
  });

  it('читання журналу: КП1 і КП2 у controlPeriods, значення КП у derived; своє значення — з причиною', async () => {
    owner();
    const stp = await load(STP());
    expect(stp.controlPeriods?.map((ref) => [ref.number, ref.range, ref.startsOn, ref.endsOn])).toEqual([
      [1, 'kp1', ACTIVE_SEMESTER.startsOn, '2026-10-31'],
      [2, 'kp2', '2026-11-01', ACTIVE_SEMESTER.endsOn],
    ]);
    const kp1 = kpColumn(stp, 1);
    expect(kp1).toMatchObject({ kind: 'CONTROL_PERIOD', date: '2026-10-31' });
    const values = (stp.derived ?? []).filter((d) => d.columnId === kp1.id);
    expect(values.length).toBeGreaterThan(10);
    expect(values.filter((d) => d.overridden)).toEqual([
      expect.objectContaining({ status: 'OVERRIDDEN', value: 10, reason: DEMO_OVERRIDE_REASON }),
      // приклад підсумкової (3-1b): другий студент — КП1 4, КП2 5
      expect.objectContaining({ status: 'OVERRIDDEN', value: 4, reason: DEMO_FINAL_REASON, studentId: stp.students[1]?.student.id }),
    ]);
    expect(values.every((d) => d.status !== 'NO_GRADES')).toBe(true);
  });

  it('розрахунок: розклад студента збігається з derived, джерела — пари періоду, решта з причиною', async () => {
    owner();
    const stp = await load(STP());
    const kp1 = kpColumn(stp, 1);
    const dto = await computation(kp1.id);
    expect(dto).toMatchObject({ number: 1, editable: true, writeNeedsReason: false, mode: 'PERIOD_AUTO', minGrades: 2, scale: 'TWELVE' });
    expect(dto.overridable.length).toBe(dto.students.length);
    const late = dto.columns.find((c) => c.date > '2026-10-31' && c.kind === 'LESSON');
    expect(late).toMatchObject({ included: false, exclusion: 'OUTSIDE_PERIOD', ticked: null });
    expect(dto.columns.find((c) => c.kind === 'CONTROL_PERIOD')).toMatchObject({ included: false, exclusion: 'CONTROL_PERIOD' });
    const computed = dto.students.find((s) => s.status === 'COMPUTED');
    expect(computed?.used.length).toBeGreaterThanOrEqual(2);
    const derived = stp.derived?.find((d) => d.columnId === kp1.id && d.studentId === computed?.studentId);
    expect(derived?.value).toBe(computed?.value);
  });

  it('PUT …/computation: позначка стовпця й правила з версією; застаріла — 409; своє значення без причини — 422; куратор — 403', async () => {
    owner();
    const stp = await load(STP());
    const kp1 = kpColumn(stp, 1);
    const before = await computation(kp1.id);
    const late = before.columns.find((c) => c.date > '2026-10-31' && c.kind === 'LESSON') as ControlPeriodComputationDto['columns'][number];
    const saved = await api.put<ControlPeriodComputationDto>(`/me/journal/columns/${kp1.id}/computation`, request(before, { marked: [{ columnId: late.id, included: true }], rounding: 'FLOOR' }));
    expect(saved.version).toBe(before.version + 1);
    expect(saved.columns.find((c) => c.id === late.id)).toMatchObject({ included: true, ticked: true });
    expect(saved.rounding).toBe('FLOOR');
    expect(await failure(api.put(`/me/journal/columns/${kp1.id}/computation`, request(before)))).toMatchObject({ status: 409 });

    const student = saved.students.find((s) => s.override === null) as ControlPeriodComputationDto['students'][number];
    const noReason = request(saved, { overrides: [{ studentId: student.studentId, grade: 11, reason: ' ', baseVersion: student.entryVersion }] });
    expect(await failure(api.put(`/me/journal/columns/${kp1.id}/computation`, noReason))).toMatchObject({ status: 422, code: 'OVERRIDE_REASON_REQUIRED' });
    const withReason = request(saved, { overrides: [{ studentId: student.studentId, grade: 11, reason: 'Захистив проєкт', baseVersion: student.entryVersion }] });
    const overridden = await api.put<ControlPeriodComputationDto>(`/me/journal/columns/${kp1.id}/computation`, withReason);
    expect(overridden.students.find((s) => s.studentId === student.studentId)).toMatchObject({ status: 'OVERRIDDEN', value: 11, override: { grade: 11, reason: 'Захистив проєкт' } });
    const cleared = overridden.students.find((s) => s.studentId === student.studentId) as ControlPeriodComputationDto['students'][number];
    const removed = await api.put<ControlPeriodComputationDto>(
      `/me/journal/columns/${kp1.id}/computation`,
      request(overridden, { overrides: [{ studentId: student.studentId, grade: null, reason: null, baseVersion: cleared.entryVersion }] }),
    );
    expect(removed.students.find((s) => s.studentId === student.studentId)?.override).toBeNull();

    setMockGradebookViewer({ teacherId: groupNamed('4КІ1').curator?.id as string, admin: false });
    const asCurator = await computation(kp1.id);
    expect(asCurator).toMatchObject({ editable: false, overridable: [] });
    expect(await failure(api.put(`/me/journal/columns/${kp1.id}/computation`, request(asCurator)))).toMatchObject({ status: 403 });
    expect((await failure(computation('no-such-column'))).status).toBe(404);
  });

  it('PUT …/computation: помилки як у core (1-1a) — без джерел 400, поза шкалою й чужий студент 422', async () => {
    owner();
    const stp = await load(STP());
    const kp1 = kpColumn(stp, 1);
    const before = await computation(kp1.id);
    const url = `/me/journal/columns/${kp1.id}/computation`;
    const noTicks = await failure(api.put(url, request(before, { mode: 'EXPLICIT', marked: [] })));
    expect(noTicks.status).toBe(400);
    expect(noTicks.fieldErrors()).toHaveProperty('marked');
    const noKinds = await failure(api.put(url, request(before, { includeKinds: [] })));
    expect(noKinds.status).toBe(400);
    expect(noKinds.fieldErrors()).toHaveProperty('includeKinds');
    const student = before.students.find((s) => s.override === null) as ControlPeriodComputationDto['students'][number];
    const tooHigh = request(before, { overrides: [{ studentId: student.studentId, grade: 13, reason: 'Так', baseVersion: student.entryVersion }] });
    expect(await failure(api.put(url, tooHigh))).toMatchObject({ status: 422, code: 'GRADE_OUT_OF_SCALE' });
    const stranger = request(before, { overrides: [{ studentId: 'no-such-student', grade: 5, reason: 'Так', baseVersion: null }] });
    expect(await failure(api.put(url, stranger))).toMatchObject({ status: 422, code: 'STUDENT_NOT_IN_GRADEBOOK' });
  });

  it('PUT …/grade-scale: власник — поки немає оцінок; адміністратор — з причиною й лише якщо оцінки вміщаються', async () => {
    owner();
    const stp = await load(STP());
    const locked = await failure(api.put(`/me/journal/gradebooks/${STP()}/grade-scale`, { gradeScale: 'FIVE', version: stp.scale?.version }));
    expect(locked).toMatchObject({ status: 422, code: 'SCALE_LOCKED' });
    setMockGradebookViewer({ teacherId: null, admin: true });
    expect((await failure(api.put(`/me/journal/gradebooks/${STP()}/grade-scale`, { gradeScale: 'HUNDRED', version: stp.scale?.version }))).status).toBe(400);
    const outside = await failure(api.put(`/me/journal/gradebooks/${STP()}/grade-scale`, { gradeScale: 'FIVE', version: stp.scale?.version, reason: 'Помилка шкали' }));
    expect(outside).toMatchObject({ status: 422, code: 'GRADES_OUT_OF_NEW_SCALE' });
    const hundred = await api.put<GradebookScaleDto>(`/me/journal/gradebooks/${STP()}/grade-scale`, { gradeScale: 'HUNDRED', version: stp.scale?.version, reason: 'Шкільний компонент' });
    expect(hundred).toMatchObject({ scale: 'HUNDRED', min: 0, max: 100, source: 'GRADEBOOK', changeable: true });
    expect(await failure(api.put(`/me/journal/gradebooks/${STP()}/grade-scale`, { gradeScale: 'TWELVE', version: stp.scale?.version, reason: 'Ще раз' }))).toMatchObject({ status: 409 });
  });

  it('жива зміна з «іншої вкладки»: клітинка іншого викладача, ревізія росте', async () => {
    owner();
    const stp = await load(STP());
    const change = simulateRemoteEdit(STP());
    expect(change.revision).toBe(stp.revision + 1);
    const after = await load(STP());
    expect(after.entries.find((e) => e.columnId === change.columnId && e.studentId === change.studentId)).toMatchObject({ grade: change.grade, updatedBy: REMOTE_EDITOR });
  });
});
