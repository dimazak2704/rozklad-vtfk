import { beforeEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { ApiError } from '@/api/errors';
import type { FinalFormulaDto, FinalFormulaRequest, FinalsDto } from '@/api/finals';
import type { GradebookColumnDto, GradebookDto, GradebookEntryBatchResponse } from '@/api/types';
import { explanationText } from '@/components/gradebook/finals';
import { groupNamed, teacherNamed } from '../fixtures';
import { setMockFinalsClosed } from '../finals-state';
import { demoGradebookId, setMockGradebookViewer } from './gradebook';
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
const path = (suffix = '') => `/me/journal/gradebooks/${STP()}${suffix}`;
const finals = () => api.get<FinalsDto>(path('/finals'));
const formula = () => api.get<FinalFormulaDto>(path('/final-formula'));
const owner = () => setMockGradebookViewer({ teacherId: teacherNamed('Кренцін').id, admin: false });
const admin = () => setMockGradebookViewer({ teacherId: null, admin: true });
const curator = () => setMockGradebookViewer({ teacherId: groupNamed('4КІ1').curator?.id as string, admin: false });

const put = (current: FinalFormulaDto, patch: Partial<FinalFormulaRequest>) =>
  api.put<FinalFormulaDto>(path('/final-formula'), {
    version: current.version,
    preset: current.preset,
    rounding: current.rounding,
    weights: current.weights,
    semesterWeight: current.semesterWeight,
    examWeight: current.examWeight,
    creditThreshold: current.creditThreshold,
    ...patch,
  } satisfies FinalFormulaRequest);

beforeEach(() => {
  // четвер 19.11.2026, 10:00 у Києві
  setMockStandTime('2026-11-19T08:00:00Z');
  owner();
});

describe('підсумкові: читання', () => {
  it('типова формула коледжу — середнє КП; другий студент демо — «5 = КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5 → 5»', async () => {
    const dto = await finals();
    const book = await api.get<GradebookDto>(path());
    expect(dto).toMatchObject({ scale: 'TWELVE', closed: null, canClose: true, canReopen: false, version: book.revision, examColumnId: null });
    expect(dto.formula).toMatchObject({ scope: 'COLLEGE', preset: 'KP_AVERAGE', rounding: 'HALF_UP', editable: true, writeNeedsReason: false });
    expect(dto.sources.map((s) => [s.kind, s.label])).toEqual([
      ['CONTROL_PERIOD', 'КП1'],
      ['CONTROL_PERIOD', 'КП2'],
    ]);
    const second = dto.students.find((s) => s.studentId === book.students[1]?.student.id);
    expect(second && explanationText(second)).toBe('5 = КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5 → 5');
    expect(dto.students).toHaveLength(book.students.length);
  });

  it('чек-лист: пари попереду й «н/а» — попередження, борги — що станеться, формула — гаразд', async () => {
    const { checklist, students } = await finals();
    const codes = checklist.map((item) => [item.code, item.severity]);
    expect(codes).toContainEqual(['PAIRS_AHEAD', 'WARNING']);
    expect(codes).toContainEqual(['FORMULA', 'OK']);
    const incomplete = students.filter((s) => s.status === 'INCOMPLETE');
    if (incomplete.length > 0) expect(checklist.find((i) => i.code === 'FINALS_INCOMPLETE')?.count).toBe(incomplete.length);
    expect(checklist.find((i) => i.code === 'DEBTS_TO_OPEN')?.count).toBe(students.filter((s) => s.debt).length);
    expect(codes.some(([, severity]) => severity === 'BLOCKER')).toBe(false);
  });

  it('куратор бачить, але не закриває й не змінює формулу', async () => {
    curator();
    const dto = await finals();
    expect(dto).toMatchObject({ canClose: false, canReopen: false });
    expect(dto.formula.editable).toBe(false);
    expect((await failure(put(dto.formula, { preset: 'WEIGHTED' }))).status).toBe(403);
    expect((await failure(api.post(path('/close'), { version: dto.version }))).status).toBe(403);
  });
});

describe('підсумкові: формула', () => {
  it('ваги КП: зберігаються з новою версією й перераховують підсумкові; «Як у коледжі» прибирає свою', async () => {
    const before = await formula();
    const [kp1, kp2] = (await finals()).sources.map((s) => s.columnId) as [string, string];
    const saved = await put(before, { preset: 'WEIGHTED', weights: [{ columnId: kp1, weight: 0.3 }, { columnId: kp2, weight: 0.7 }], rounding: 'FLOOR' });
    expect(saved).toMatchObject({ scope: 'GRADEBOOK', preset: 'WEIGHTED', rounding: 'FLOOR', version: before.version + 1, updatedBy: teacherNamed('Кренцін').shortName });
    const book = await api.get<GradebookDto>(path());
    const second = (await finals()).students.find((s) => s.studentId === book.students[1]?.student.id);
    expect(second && explanationText(second)).toBe('4 = КП1 4 ×0,3 + КП2 5 ×0,7 = 4,7 → 4');
    const college = await put(saved, { useCollege: true });
    expect(college).toMatchObject({ scope: 'COLLEGE', preset: 'KP_AVERAGE', version: saved.version + 1 });
    // історія журналу бачить зміну формули
    const history = await api.get<{ items: Array<{ op: string; after: Record<string, unknown> | null }> }>(path('/history'));
    expect(history.items.some((row) => row.op === 'CONFIG' && row.after && 'finalFormula' in row.after)).toBe(true);
  });

  it('стара версія — 409; ваги не дають 1 — 400 на weights; поріг поза шкалою — 400', async () => {
    const current = await formula();
    const [kp1, kp2] = (await finals()).sources.map((s) => s.columnId) as [string, string];
    expect((await failure(put(current, { version: current.version + 5 }))).status).toBe(409);
    const weights = await failure(put(current, { preset: 'WEIGHTED', weights: [{ columnId: kp1, weight: 0.5 }, { columnId: kp2, weight: 0.4 }] }));
    expect(weights.status).toBe(400);
    expect(weights.fieldErrors().weights).toBe('Ваги КП разом мають дати 1, а зараз 0,9.');
    const threshold = await failure(put(current, { preset: 'CREDIT', creditThreshold: 13 }));
    expect(threshold.fieldErrors().creditThreshold).toBe('Поріг заліку — від 1 до 12.');
    const stranger = await failure(put(current, { preset: 'WEIGHTED', weights: [{ columnId: 'not-a-kp', weight: 1 }] }));
    expect(stranger.fieldErrors().weights).toMatch(/не є КП/);
  });

  it('адміністратор змінює формулу лише з причиною', async () => {
    admin();
    const current = await formula();
    expect(current.writeNeedsReason).toBe(true);
    expect((await failure(put(current, { preset: 'CREDIT', creditThreshold: 4 }))).fieldErrors().reason).toBe('Вкажіть причину зміни');
    expect(await put(current, { preset: 'CREDIT', creditThreshold: 4, reason: 'Залік за навчальним планом' })).toMatchObject({ preset: 'CREDIT', creditThreshold: 4 });
  });

  it('екзамен без стовпця екзамену — блокер; з оцінками — підсумкова з екзаменом', async () => {
    const current = await formula();
    await put(current, { preset: 'EXAM', semesterWeight: 0.5, examWeight: 0.5 });
    const blocked = await finals();
    expect(blocked.checklist[0]).toMatchObject({ code: 'EXAM_COLUMN_MISSING', severity: 'BLOCKER' });
    const refused = await failure(api.post(path('/close'), { version: blocked.version }));
    expect(refused).toMatchObject({ status: 422, code: 'FINALS_CHECKLIST_BLOCKED' });
    // стовпець екзамену й оцінка одному студентові: блокер лишається для решти
    const column = await api.post<GradebookColumnDto>(path('/columns'), { kind: 'EXAM', title: 'Екзамен', shortTitle: 'Екз', date: '2026-12-20', subgroupNumber: 0, labelId: null, countsInAverage: false });
    const book = await api.get<GradebookDto>(path());
    const studentId = book.students[1]?.student.id as string;
    await api.post<GradebookEntryBatchResponse>(path('/entries/batch'), { atomic: false, source: 'GRID', ops: [{ opId: 'exam-1', columnId: column.id, studentId, baseVersion: null, grade: 10 }] });
    const withExam = await finals();
    expect(withExam.examColumnId).toBe(column.id);
    const second = withExam.students.find((s) => s.studentId === studentId);
    expect(second && explanationText(second)).toBe('7 = Семестр 4,5 ×0,5 + Екз 10 ×0,5 = 7,25 → 7');
    expect(withExam.checklist[0]).toMatchObject({ code: 'EXAM_MISSING', severity: 'BLOCKER', count: book.students.length - 1 });
  });
});

describe('підсумкові: закриття', () => {
  it('власник закриває: запис оцінок і стовпців — 409 FINALS_LOCKED, формула — теж; повторне закриття — 409', async () => {
    const before = await finals();
    const closed = await api.post<FinalsDto>(path('/close'), { version: before.version });
    expect(closed).toMatchObject({ canClose: false, canReopen: false, closed: { by: teacherNamed('Кренцін').shortName } });
    expect(closed.version).toBe(before.version + 1);
    expect(closed.formula.editable).toBe(false);
    const book = await api.get<GradebookDto>(path());
    const lesson = book.columns.find((c) => c.kind === 'LESSON' && c.writable) as GradebookColumnDto;
    const write = await failure(
      api.post(path('/entries/batch'), { atomic: false, source: 'GRID', ops: [{ opId: 'late-1', columnId: lesson.id, studentId: book.students[2]?.student.id, baseVersion: null, grade: 9 }] }),
    );
    expect(write).toMatchObject({ status: 409, code: 'FINALS_LOCKED' });
    expect(write.message).toBe('Відомість закрито: зміни не збережено. Відкрити її знову може адміністратор.');
    expect((await failure(api.post(path('/columns'), { kind: 'MODULE', title: 'М2', date: '2026-11-19' }))).code).toBe('FINALS_LOCKED');
    expect((await failure(put(closed.formula, { preset: 'CREDIT', creditThreshold: 4 }))).code).toBe('FINALS_LOCKED');
    expect((await failure(api.post(path('/close'), { version: closed.version }))).code).toBe('FINALS_ALREADY_CLOSED');
  });

  it('стара версія журналу — 409; адміністратор закриває лише з причиною', async () => {
    const before = await finals();
    expect((await failure(api.post(path('/close'), { version: before.version - 1 }))).status).toBe(409);
    admin();
    expect((await failure(api.post(path('/close'), { version: before.version }))).fieldErrors().reason).toBe('Вкажіть причину зміни');
  });

  it('відкриває лише адміністратор: з причиною й If-Match; без версії — 428, стара — 409', async () => {
    const closed = await api.post<FinalsDto>(path('/close'), { version: (await finals()).version });
    expect((await failure(api.post(path('/reopen'), { reason: 'Перездача' }, { headers: { 'If-Match': `"${closed.version}"` } }))).status).toBe(403);
    admin();
    const asAdmin = await finals();
    expect(asAdmin.canReopen).toBe(true);
    expect((await failure(api.post(path('/reopen'), { reason: 'Перездача' }))).status).toBe(428);
    expect((await failure(api.post(path('/reopen'), { reason: ' ' }, { headers: { 'If-Match': `"${asAdmin.version}"` } }))).fieldErrors().reason).toBeTruthy();
    expect((await failure(api.post(path('/reopen'), { reason: 'Перездача' }, { headers: { 'If-Match': `"${asAdmin.version - 1}"` } }))).status).toBe(409);
    const reopened = await api.post<FinalsDto>(path('/reopen'), { reason: 'Перездача' }, { headers: { 'If-Match': `"${asAdmin.version}"` } });
    expect(reopened).toMatchObject({ closed: null, canClose: true, canReopen: false });
    expect((await failure(api.post(path('/reopen'), { reason: 'Ще раз' }, { headers: { 'If-Match': `"${reopened.version}"` } }))).code).toBe('FINALS_NOT_CLOSED');
  });

  it('«інша вкладка» закриває відомість (лише мок, для e2e)', async () => {
    const response = await fetch(`/api/__mock/journal/gradebooks/${STP()}/close-finals`, { method: 'POST' });
    expect(response.ok).toBe(true);
    expect((await finals()).closed).not.toBeNull();
    setMockFinalsClosed(STP(), null);
    expect((await finals()).closed).toBeNull();
  });
});

describe('пакетний запис: підказки', () => {
  it('оцінка студентові, який зараз в академвідпустці, записується з підказкою STUDENT_ON_LEAVE', async () => {
    const book = await api.get<GradebookDto>(path());
    const onLeave = book.students.find((s) => s.memberTo === '2026-11-01');
    expect(onLeave).toBeDefined();
    const lesson = book.columns.find((c) => c.kind === 'LESSON' && c.writable && c.subgroupNumber === 0 && c.date < '2026-11-01') as GradebookColumnDto;
    const response = await api.post<GradebookEntryBatchResponse>(path('/entries/batch'), {
      atomic: false,
      source: 'GRID',
      ops: [{ opId: 'leave-1', columnId: lesson.id, studentId: onLeave?.student.id, baseVersion: book.entries.find((e) => e.columnId === lesson.id && e.studentId === onLeave?.student.id)?.version ?? null, grade: 9 }],
    });
    expect(response.results[0]?.status).toBe('APPLIED');
    expect(response.warnings).toEqual([expect.objectContaining({ opId: 'leave-1', code: 'STUDENT_ON_LEAVE', studentId: onLeave?.student.id })]);
  });
});
