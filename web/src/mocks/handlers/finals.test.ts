import { beforeEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { ApiError } from '@/api/errors';
import type { FinalFormulaDto, FinalFormulaRequest, FinalsCloseResultDto, FinalsDto, FinalsReopenResultDto } from '@/api/finals';
import type { GradebookColumnDto, GradebookDto, GradebookEntryBatchResponse } from '@/api/types';
import { explanationText, finalInputs } from '@/components/gradebook/finals';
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
const book = () => api.get<GradebookDto>(path());
const owner = () => setMockGradebookViewer({ teacherId: teacherNamed('Кренцін').id, admin: false });
const admin = () => setMockGradebookViewer({ teacherId: null, admin: true });
const curator = () => setMockGradebookViewer({ teacherId: groupNamed('4КІ1').curator?.id as string, admin: false });

const put = (current: FinalFormulaDto, patch: Partial<FinalFormulaRequest>) =>
  api.put<FinalFormulaDto>(path('/final-formula'), {
    version: current.version,
    preset: current.preset,
    kpWeights: current.kpWeights,
    examWeight: current.examWeight,
    rounding: current.rounding,
    controlForm: current.controlForm,
    reason: null,
    ...patch,
  } satisfies FinalFormulaRequest);

const close = (version: number, patch: Record<string, unknown> = {}) =>
  api.post<FinalsCloseResultDto>(path('/close'), { version, dryRun: false, confirmWarnings: true, reason: null, ...patch });
const reopen = (reason: string, version?: number) =>
  api.post<FinalsReopenResultDto>(`/admin/journal/gradebooks/${STP()}/reopen`, { reason }, version === undefined ? {} : { headers: { 'If-Match': `"${version}"` } });

/** Середній бал рядка є в кожного студента демо: блокера «немає підсумкової» немає, відомість можна закрити. */
async function closable(): Promise<number> {
  const saved = await put(await formula(), { preset: 'GRADES_AVERAGE', kpWeights: [] });
  return saved.version;
}

beforeEach(() => {
  // четвер 19.11.2026, 10:00 у Києві
  setMockStandTime('2026-11-19T08:00:00Z');
  owner();
});

describe('підсумкові: читання', () => {
  it('типова формула коледжу — середнє КП; другий студент демо — «5 = КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5 → 5»', async () => {
    const dto = await finals();
    const gradebook = await book();
    expect(dto.state).toMatchObject({ control: 'NONE', scale: 'TWELVE', closed: false, closedAt: null, finalColumnId: null, examColumnId: null, version: 0 });
    expect(dto.state.formula).toMatchObject({ scope: 'COLLEGE', preset: 'KP_AVERAGE', rounding: 'HALF_UP', loadControl: 'NONE', controlForm: null, version: 0 });
    expect(dto.students.map((s) => s.id)).toEqual(gradebook.students.map((row) => row.student.id));
    const second = dto.finals.find((s) => s.studentId === gradebook.students[1]?.student.id);
    expect(second?.explanation).toBe('КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5 → 5');
    expect(second && explanationText(second)).toBe('5 = КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5 → 5');
    // КП2 ще йде: частина студентів без нього — «н/а»
    expect(dto.finals.some((f) => f.status === 'INCOMPLETE' && f.missing.includes('KP2'))).toBe(true);
  });

  it('finalInputs з журналу бере КП за номером і середній бал рядка', async () => {
    const gradebook = await book();
    const inputs = finalInputs(gradebook);
    expect(inputs.kps.map((kp) => kp.number)).toEqual([1, 2]);
    const second = inputs.students.get(gradebook.students[1]?.student.id as string);
    expect([...(second?.kps.values() ?? [])].map((v) => v.value)).toEqual([4, 5]);
    expect(second?.average).not.toBeNull();
  });

  it('куратор бачить, але не закриває й не змінює формулу', async () => {
    curator();
    const dto = await finals();
    expect(dto.finals.length).toBeGreaterThan(0);
    expect((await failure(put(dto.state.formula, { preset: 'GRADES_AVERAGE' }))).status).toBe(403);
    expect((await failure(close(dto.state.version))).status).toBe(403);
  });
});

describe('підсумкові: формула', () => {
  it('КП з вагами: нова версія, перераховані підсумкові, запис в історії; «як у коледжі» повертає типову', async () => {
    const before = await formula();
    const saved = await put(before, {
      preset: 'KP_WEIGHTED',
      kpWeights: [
        { number: 1, weight: 3 },
        { number: 2, weight: 7 },
      ],
      rounding: 'FLOOR',
    });
    expect(saved).toMatchObject({ scope: 'GRADEBOOK', preset: 'KP_WEIGHTED', rounding: 'FLOOR', version: 1, updatedBy: teacherNamed('Кренцін').shortName });
    const gradebook = await book();
    const second = (await finals()).finals.find((s) => s.studentId === gradebook.students[1]?.student.id);
    expect(second && explanationText(second)).toBe('4 = КП1 4 ×0,3 + КП2 5 ×0,7 = 4,7 → 4');
    const college = await put(saved, { inherit: true });
    expect(college).toMatchObject({ scope: 'COLLEGE', preset: 'KP_AVERAGE', version: 2 });
    const history = await api.get<{ items: Array<{ op: string; after: Record<string, unknown> | null }> }>(path('/history'));
    expect(history.items.some((row) => row.op === 'CONFIG' && row.after && 'finalFormula' in row.after)).toBe(true);
  });

  it('свій контроль: залік — «зар»/«нз»; екзамен без стовпця — «н/а» з «Іспит»', async () => {
    const credit = await put(await formula(), { controlForm: 'CREDIT' });
    expect(credit).toMatchObject({ controlForm: 'CREDIT', control: 'CREDIT', loadControl: 'NONE' });
    const computed = (await finals()).finals.filter((f) => f.status === 'COMPUTED');
    expect(computed.every((f) => f.display === 'зар' || f.display === 'нз')).toBe(true);
    await put(credit, { controlForm: 'EXAM' });
    const exam = await finals();
    expect(exam.state.control).toBe('EXAM');
    expect(exam.finals.every((f) => f.status === 'INCOMPLETE' && f.missing.includes('EXAM'))).toBe(true);
  });

  it('стара версія — 409; хибні ваги — 400 з усіма помилками полів', async () => {
    const current = await formula();
    expect((await failure(put(current, { version: current.version + 5 }))).status).toBe(409);
    const weights = await failure(
      put(current, {
        preset: 'KP_WEIGHTED',
        kpWeights: [
          { number: 1, weight: 0 },
          { number: 1, weight: 101 },
        ],
      }),
    );
    expect(weights.status).toBe(400);
    expect(weights.fieldErrors()).toMatchObject({
      'kpWeights[0].weight': 'Вага КП — число більше 0 і не більше 100, до трьох знаків після коми.',
      'kpWeights[1].number': 'Вага цього КП вже вказана.',
    });
    expect((await failure(put(current, { preset: 'KP_WEIGHTED', kpWeights: [] }))).fieldErrors().kpWeights).toMatch(/хоча б одного КП/);
    expect((await failure(put(current, { preset: 'KP_AVERAGE', kpWeights: [{ number: 1, weight: 1 }] }))).fieldErrors().kpWeights).toMatch(/лише для зваженого/);
    expect((await failure(put(current, { examWeight: 0 }))).fieldErrors().examWeight).toMatch(/Вага іспиту/);
  });

  it('адміністратор змінює формулу лише з причиною', async () => {
    admin();
    const current = await formula();
    expect((await failure(put(current, { preset: 'GRADES_AVERAGE' }))).fieldErrors().reason).toBe('Адміністратор вносить зміни лише з причиною.');
    expect(await put(current, { preset: 'GRADES_AVERAGE', reason: 'За навчальним планом' })).toMatchObject({ preset: 'GRADES_AVERAGE' });
  });
});

describe('підсумкові: закриття', () => {
  it('посеред семестру: dryRun показує блокер «немає підсумкової» й попередження; закрити — 422 FINALS_CLOSE_BLOCKED', async () => {
    const dry = await close(0, { dryRun: true });
    expect(dry.closed).toBe(false);
    expect(dry.checklist.map((item) => [item.code, item.severity])).toEqual([
      ['FINALS_MISSING', 'BLOCKER'],
      ['UNFILLED_PAIRS', 'WARNING'],
      ['PAIRS_AHEAD', 'WARNING'],
    ]);
    expect(dry.checklist[0]?.detail).toMatch(/^Немає підсумкової в \d+ студентів/);
    const refused = await failure(close(0));
    expect(refused).toMatchObject({ status: 422, code: 'FINALS_CLOSE_BLOCKED' });
    expect((await finals()).state.closed).toBe(false);
  });

  it('попередження без підтвердження — 422 FINALS_CLOSE_NEEDS_CONFIRMATION', async () => {
    const version = await closable();
    expect(await failure(close(version, { confirmWarnings: false }))).toMatchObject({ status: 422, code: 'FINALS_CLOSE_NEEDS_CONFIRMATION' });
  });

  it('власник закриває: запис оцінок, стовпців і формули — 409 FINALS_LOCKED; повторне закриття — 409', async () => {
    const version = await closable();
    const closed = await close(version);
    expect(closed).toMatchObject({ closed: true, closedBy: teacherNamed('Кренцін').shortName, version: version + 1, debtsOpened: 0 });
    const dto = await finals();
    expect(dto.state).toMatchObject({ closed: true, version: version + 1 });
    expect(dto.log).toEqual([expect.objectContaining({ action: 'CLOSE', actor: teacherNamed('Кренцін').shortName })]);
    const gradebook = await book();
    const lesson = gradebook.columns.find((c) => c.kind === 'LESSON' && c.state === 'ACTIVE') as GradebookColumnDto;
    expect(lesson.writable).toBe(false);
    expect(lesson.readOnlyReason).toBe('FINALS_LOCKED');
    const write = await failure(
      api.post(path('/entries/batch'), { atomic: false, source: 'GRID', ops: [{ opId: 'late-1', columnId: lesson.id, studentId: gradebook.students[2]?.student.id, baseVersion: null, grade: 9 }] }),
    );
    expect(write).toMatchObject({ status: 409, code: 'FINALS_LOCKED' });
    expect(write.message).toBe('Відомість закрито: змінити оцінки можна лише після того, як адміністратор її відкриє.');
    expect((await failure(api.post(path('/columns'), { kind: 'MODULE', title: 'М2', date: '2026-11-19' }))).code).toBe('FINALS_LOCKED');
    expect((await failure(put(dto.state.formula, { preset: 'KP_AVERAGE' }))).code).toBe('FINALS_LOCKED');
    expect((await failure(close(dto.state.version))).code).toBe('GRADEBOOK_ALREADY_CLOSED');
  });

  it('стара версія — 409; адміністратор закриває лише з причиною', async () => {
    const version = await closable();
    expect((await failure(close(version - 1))).status).toBe(409);
    admin();
    expect((await failure(close(version))).fieldErrors().reason).toBe('Адміністратор вносить зміни лише з причиною.');
    expect(await close(version, { reason: 'Сесію завершено' })).toMatchObject({ closed: true });
  });

  it('відкриває лише адміністратор: причина, If-Match; без версії — 428, стара — 409, не закрита — 409', async () => {
    const closed = await close(await closable());
    expect((await failure(reopen('Перескладання', closed.version))).status).toBe(403);
    admin();
    expect(await failure(reopen('Перескладання'))).toMatchObject({ status: 428, code: 'IF_MATCH_REQUIRED' });
    expect((await failure(reopen(' ', closed.version))).fieldErrors().reason).toBe('Вкажіть причину, з якої відомість відкривають.');
    expect((await failure(reopen('Перескладання', closed.version - 1))).status).toBe(409);
    const reopened = await reopen('Перескладання', closed.version);
    expect(reopened).toMatchObject({ closed: false, version: closed.version + 1 });
    const dto = await finals();
    expect(dto.state.closed).toBe(false);
    expect(dto.log.map((row) => [row.action, row.reason])).toEqual([
      ['CLOSE', null],
      ['REOPEN', 'Перескладання'],
    ]);
    expect(await failure(reopen('Ще раз', reopened.version))).toMatchObject({ status: 409, code: 'GRADEBOOK_NOT_CLOSED' });
  });

  it('«інша вкладка» закриває відомість (лише мок, для e2e)', async () => {
    const response = await fetch(`/api/__mock/journal/gradebooks/${STP()}/close-finals?quiet`, { method: 'POST' });
    expect(response.ok).toBe(true);
    expect((await finals()).state.closed).toBe(true);
    setMockFinalsClosed(STP(), null);
    expect((await finals()).state.closed).toBe(false);
  });
});

describe('пакетний запис: підказки', () => {
  it('оцінка студентові, який зараз в академвідпустці, записується з підказкою STUDENT_ON_LEAVE', async () => {
    const gradebook = await book();
    const onLeave = gradebook.students.find((s) => s.memberTo === '2026-11-01');
    expect(onLeave).toBeDefined();
    const lesson = gradebook.columns.find((c) => c.kind === 'LESSON' && c.writable && c.subgroupNumber === 0 && c.date < '2026-11-01') as GradebookColumnDto;
    const response = await api.post<GradebookEntryBatchResponse>(path('/entries/batch'), {
      atomic: false,
      source: 'GRID',
      ops: [
        {
          opId: 'leave-1',
          columnId: lesson.id,
          studentId: onLeave?.student.id,
          baseVersion: gradebook.entries.find((e) => e.columnId === lesson.id && e.studentId === onLeave?.student.id)?.version ?? null,
          grade: 9,
        },
      ],
    });
    expect(response.results[0]?.status).toBe('APPLIED');
    expect(response.warnings).toEqual([expect.objectContaining({ opId: 'leave-1', code: 'STUDENT_ON_LEAVE', studentId: onLeave?.student.id, suggestion: null })]);
  });
});
