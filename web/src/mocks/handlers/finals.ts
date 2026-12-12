/**
 * Мок підсумкових журналу (lane 3-1b; контракт — lane 3-1a, J-03, J-13, DEC-23, DEC-24):
 *
 * - GET  /api/me/journal/gradebooks/{id}/finals — джерела (КП, екзамен), підсумкові з поясненням, чек-лист закриття;
 * - GET/PUT …/final-formula — формула журналу з версією (`useCollege` — знову типова коледжу); ADMIN — з причиною;
 * - POST …/close — закрити відомість (власник чи ADMIN): блокер у чек-листі — 422 `FINALS_CHECKLIST_BLOCKED`;
 * - POST …/reopen — відкрити знову (лише ADMIN, причина, `If-Match`);
 * - POST /api/__mock/journal/gradebooks/{id}/close-finals[?quiet] — «інша вкладка» закриває відомість (e2e відмови
 *   запису); `quiet` — без події `journal.changed`, щоб запис дійшов до замка.
 *
 * Після закриття журнал відмовляє в записі (409 `FINALS_LOCKED`, handlers/gradebook.ts). Розрахунок — той самий
 * `computeFinal`, що показує попередній перегляд формули (як `WeightedAverageCalculator` у core).
 */
import { http, HttpResponse } from 'msw';
import type {
  FinalFormulaDto,
  FinalFormulaRequest,
  FinalsCheckDto,
  FinalsCloseRequest,
  FinalsDto,
  FinalSourceDto,
  FinalsReopenRequest,
  FinalStudentDto,
} from '@/api/finals';
import type { FieldErrorDto, Uuid } from '@/api/types';
import {
  computeFinal,
  debtsText,
  FINAL_ROUNDING_LABEL,
  formulaEffective,
  formulaProblem,
  PRESET_LABEL,
  type FinalFormulaDraft,
} from '@/components/gradebook/finals';
import { collegeFormula, finalsOf, type StoredFinalFormula } from '../finals-state';
import { apiPath, badRequest, problem, readJson } from '../kit';
import { mockFinalsChanged, mockFinalsInput, type MockFinalsInput } from './gradebook';
import { mockNow } from './meta';

const REASON_REQUIRED = 'Вкажіть причину зміни';

const isEditor = (input: MockFinalsInput) => input.role === 'OWNER' || input.role === 'ADMIN';

function sourcesOf(input: MockFinalsInput): FinalSourceDto[] {
  const sources: FinalSourceDto[] = input.controlPeriods.map((kp) => ({ columnId: kp.columnId, kind: 'CONTROL_PERIOD', label: kp.label, values: kp.values }));
  if (input.exam) {
    sources.push({
      columnId: input.exam.columnId,
      kind: 'EXAM',
      label: input.exam.label,
      values: input.exam.values.map((v) => ({ ...v, notCertified: false })),
    });
  }
  return sources;
}

function formulaDto(input: MockFinalsInput): FinalFormulaDto {
  const finals = finalsOf(input.gradebookId);
  const college = collegeFormula();
  const own = finals.formula;
  const base = own ?? { ...college, weights: {}, updatedAt: null, updatedBy: null };
  return {
    gradebookId: input.gradebookId,
    scope: own ? 'GRADEBOOK' : 'COLLEGE',
    preset: base.preset,
    rounding: base.rounding,
    weights: Object.entries(base.weights).map(([columnId, weight]) => ({ columnId, weight })),
    semesterWeight: base.semesterWeight,
    examWeight: base.examWeight,
    creditThreshold: base.creditThreshold,
    controlForm: null,
    editable: isEditor(input) && finals.closed === null,
    writeNeedsReason: input.role === 'ADMIN',
    version: finals.formulaVersion,
    updatedAt: base.updatedAt,
    updatedBy: base.updatedBy,
    college,
  };
}

function studentsOf(input: MockFinalsInput, formula: FinalFormulaDto, sources: readonly FinalSourceDto[]): FinalStudentDto[] {
  const effective = formulaEffective(formula, input.scale);
  return input.studentIds.map((studentId) => computeFinal(effective, sources, studentId, input.scale));
}

/** Чек-лист «Закрити відомість»: блокери спершу; рядок OK — що вже гаразд. */
function checklistOf(input: MockFinalsInput, formula: FinalFormulaDto, students: readonly FinalStudentDto[]): FinalsCheckDto[] {
  const items: FinalsCheckDto[] = [];
  const effective = formulaEffective(formula, input.scale);
  const missingExam = effective.preset === 'EXAM' ? students.filter((s) => s.terms.some((t) => t.kind === 'EXAM' && t.value === null && !t.notCertified)) : [];
  if (effective.preset === 'EXAM' && !input.exam) {
    items.push({ code: 'EXAM_COLUMN_MISSING', severity: 'BLOCKER', count: students.length, detail: 'Формула бере екзамен, а стовпця екзамену в журналі немає: додайте його й поставте оцінки.', studentIds: [] });
  } else if (missingExam.length > 0) {
    items.push({
      code: 'EXAM_MISSING',
      severity: 'BLOCKER',
      count: missingExam.length,
      detail: `Немає оцінки за екзамен: ${missingExam.length} студ. Поставте оцінку або «на».`,
      studentIds: missingExam.map((s) => s.studentId),
    });
  }
  const examIds = new Set(missingExam.map((s) => s.studentId));
  const incomplete = students.filter((s) => s.status === 'INCOMPLETE' && !examIds.has(s.studentId));
  if (incomplete.length > 0) {
    items.push({
      code: 'FINALS_INCOMPLETE',
      severity: 'WARNING',
      count: incomplete.length,
      detail: `Підсумкова «н/а» у ${incomplete.length} студ.: бракує значення КП. Під час закриття це стане академборгом.`,
      studentIds: incomplete.map((s) => s.studentId),
    });
  }
  if (input.pairsAhead > 0) {
    items.push({
      code: 'PAIRS_AHEAD',
      severity: 'WARNING',
      count: input.pairsAhead,
      detail: `До кінця семестру ще ${input.pairsAhead} пар: оцінок за них після закриття вже не внести.`,
      studentIds: [],
    });
  }
  const debts = students.filter((s) => s.debt);
  if (debts.length > 0) {
    items.push({ code: 'DEBTS_TO_OPEN', severity: 'INFO', count: debts.length, detail: `Відкриється ${debtsText(debts.length)}.`, studentIds: debts.map((s) => s.studentId) });
  }
  if (students.length > 0 && students.every((s) => s.status === 'COMPUTED')) {
    items.push({ code: 'ALL_COMPUTED', severity: 'OK', count: students.length, detail: 'Підсумкову пораховано всім студентам.', studentIds: [] });
  }
  items.push({
    code: 'FORMULA',
    severity: 'OK',
    count: 0,
    detail: `Формула «${PRESET_LABEL[effective.preset]}», округлення ${FINAL_ROUNDING_LABEL[effective.rounding].toLowerCase()}${formula.scope === 'COLLEGE' ? ' (як у коледжі)' : ''}.`,
    studentIds: [],
  });
  return items;
}

function finalsDto(id: Uuid): FinalsDto {
  const input = mockFinalsInput(id);
  const finals = finalsOf(id);
  const formula = formulaDto(input);
  const sources = sourcesOf(input);
  const students = studentsOf(input, formula, sources);
  return {
    gradebookId: id,
    semesterId: input.semesterId,
    scale: input.scale,
    formula,
    finalColumnId: null,
    examColumnId: input.exam?.columnId ?? null,
    sources,
    students,
    checklist: checklistOf(input, formula, students),
    closed: finals.closed,
    canClose: isEditor(input) && finals.closed === null,
    canReopen: input.role === 'ADMIN' && finals.closed !== null,
    version: input.revision,
    semesterEndsOn: input.semesterEndsOn,
  };
}

const forbidden = (detail: string) => problem({ status: 403, slug: 'forbidden', code: 'JOURNAL_NOT_OWNER', detail });

const staleData = () =>
  problem({ status: 409, slug: 'stale-data', title: 'Дані змінилися', detail: 'Відомість щойно змінив хтось інший. Оновіть сторінку й спробуйте ще раз.' });

const lockedFormula = () =>
  problem({ status: 409, slug: 'conflict', code: 'FINALS_LOCKED', title: 'Відомість закрито', detail: 'Відомість закрито: формулу вже не змінити. Відкрити її знову може адміністратор.' });

function requireReason(input: MockFinalsInput, reason: string | null | undefined): string | null {
  const stripped = reason?.trim() || null;
  if (input.role === 'ADMIN' && !stripped) throw badRequest('Перевірте запит.', [{ field: 'reason', message: REASON_REQUIRED }]);
  return stripped;
}

const describe = (formula: StoredFinalFormula | null): Record<string, unknown> =>
  formula
    ? { preset: formula.preset, rounding: formula.rounding, weights: formula.weights, semesterWeight: formula.semesterWeight, examWeight: formula.examWeight, creditThreshold: formula.creditThreshold }
    : { scope: 'COLLEGE' };

/** PUT …/final-formula: власник чи ADMIN (з причиною); закрита відомість — 409; стара версія — 409; ваги — 400. */
function saveFormula(id: Uuid, body: FinalFormulaRequest): Response {
  const input = mockFinalsInput(id);
  if (!isEditor(input)) return forbidden('Формулу підсумкової змінює власник журналу.');
  const finals = finalsOf(id);
  if (finals.closed) return lockedFormula();
  const reason = requireReason(input, body.reason);
  if (typeof body.version !== 'number') throw badRequest('Перевірте запит.', [{ field: 'version', message: 'Вкажіть версію формули.' }]);
  if (body.version !== finals.formulaVersion) return staleData();
  const before = describe(finals.formula);
  if (body.useCollege) {
    finals.formula = null;
  } else {
    const kpIds = input.controlPeriods.map((kp) => kp.columnId);
    const errors: FieldErrorDto[] = [];
    if (!(body.preset in PRESET_LABEL)) errors.push({ field: 'preset', message: 'Невідома формула.' });
    if (!(body.rounding in FINAL_ROUNDING_LABEL)) errors.push({ field: 'rounding', message: 'Невідоме округлення.' });
    if (body.weights.some((w) => !kpIds.includes(w.columnId))) errors.push({ field: 'weights', message: 'Вага для стовпця, що не є КП цього журналу.' });
    if (errors.length > 0) throw badRequest('Перевірте формулу.', errors);
    const draft: FinalFormulaDraft = {
      useCollege: false,
      preset: body.preset,
      rounding: body.rounding,
      weights: Object.fromEntries(body.weights.map((w) => [w.columnId, w.weight])),
      semesterWeight: body.semesterWeight ?? NaN,
      examWeight: body.examWeight ?? NaN,
      creditThreshold: body.creditThreshold ?? NaN,
    };
    const field = body.preset === 'WEIGHTED' ? 'weights' : body.preset === 'EXAM' ? 'semesterWeight' : 'creditThreshold';
    const wrong = formulaProblem(draft, kpIds, input.scale);
    if (wrong) throw badRequest('Перевірте формулу.', [{ field, message: wrong }]);
    finals.formula = {
      preset: body.preset,
      rounding: body.rounding,
      weights: body.preset === 'WEIGHTED' ? draft.weights : {},
      semesterWeight: body.preset === 'EXAM' ? body.semesterWeight : null,
      examWeight: body.preset === 'EXAM' ? body.examWeight : null,
      creditThreshold: body.preset === 'CREDIT' ? body.creditThreshold : null,
      updatedAt: mockNow().toISOString(),
      updatedBy: input.actor,
    };
  }
  finals.formulaVersion += 1;
  mockFinalsChanged(id, { finalFormula: before }, { finalFormula: describe(finals.formula) }, reason);
  return HttpResponse.json(formulaDto(mockFinalsInput(id)));
}

/** POST …/close: власник чи ADMIN (з причиною), версія журналу, без блокерів у чек-листі. */
function closeFinals(id: Uuid, body: FinalsCloseRequest): Response {
  const input = mockFinalsInput(id);
  if (!isEditor(input)) return forbidden('Відомість закриває власник журналу.');
  const finals = finalsOf(id);
  if (finals.closed) return problem({ status: 409, slug: 'conflict', code: 'FINALS_ALREADY_CLOSED', detail: 'Відомість уже закрито.' });
  const reason = requireReason(input, body.reason);
  if (typeof body.version !== 'number') throw badRequest('Перевірте запит.', [{ field: 'version', message: 'Вкажіть версію журналу.' }]);
  if (body.version !== input.revision) return staleData();
  const current = finalsDto(id);
  const blockers = current.checklist.filter((item) => item.severity === 'BLOCKER');
  if (blockers.length > 0) {
    return problem({
      status: 422,
      slug: 'business-rule',
      code: 'FINALS_CHECKLIST_BLOCKED',
      detail: blockers.map((item) => item.detail).join(' '),
      extensions: { checklist: current.checklist },
    });
  }
  const debts = current.students.filter((s) => s.debt).length;
  finals.closed = { at: mockNow().toISOString(), by: input.actor };
  mockFinalsChanged(id, { closed: null }, { closed: finals.closed.at, debts }, reason);
  return HttpResponse.json(finalsDto(id));
}

/** Версія з `If-Match: "N"`; без заголовка — 428, як `PreconditionRequired` у core. */
function versionFrom(request: Request): number | Response {
  const match = request.headers.get('If-Match')?.match(/^(?:W\/)?"(\d+)"$/);
  if (!match) return problem({ status: 428, slug: 'precondition-required', detail: 'Потрібна версія журналу (If-Match).' });
  return Number(match[1]);
}

/** POST …/reopen: лише ADMIN, причина обовʼязкова, версія з `If-Match` (DEC-23). */
function reopenFinals(id: Uuid, request: Request, body: FinalsReopenRequest): Response {
  const input = mockFinalsInput(id);
  if (input.role !== 'ADMIN') return forbidden('Відкрити відомість знову може лише адміністратор.');
  const finals = finalsOf(id);
  if (!finals.closed) return problem({ status: 409, slug: 'conflict', code: 'FINALS_NOT_CLOSED', detail: 'Відомість і так відкрита.' });
  const version = versionFrom(request);
  if (version instanceof Response) return version;
  const reason = body.reason?.trim() || null;
  if (!reason) throw badRequest('Перевірте запит.', [{ field: 'reason', message: 'Вкажіть, чому відомість відкривають знову' }]);
  if (version !== input.revision) return staleData();
  const before = finals.closed;
  finals.closed = null;
  mockFinalsChanged(id, { closed: before.at }, { closed: null }, reason);
  return HttpResponse.json(finalsDto(id));
}

/** Лише мок: відомість закриває «інша вкладка» (власник з іншого пристрою), щоб e2e побачив відмову запису. */
/** `quiet` — без `journal.changed`: подія ще не дійшла, і наступний запис наштовхується на замок (409). */
function closeFromElsewhere(id: Uuid, quiet: boolean): Response {
  const input = mockFinalsInput(id);
  const finals = finalsOf(id);
  if (!finals.closed) {
    finals.closed = { at: mockNow().toISOString(), by: input.actor };
    if (!quiet) mockFinalsChanged(id, { closed: null }, { closed: finals.closed.at }, null);
  }
  return HttpResponse.json({ closed: finals.closed, revision: mockFinalsInput(id).revision });
}

export const handlers = [
  http.get(apiPath('/me/journal/gradebooks/:id/finals'), ({ params }) => HttpResponse.json(finalsDto(String(params.id)))),

  http.get(apiPath('/me/journal/gradebooks/:id/final-formula'), ({ params }) => HttpResponse.json(formulaDto(mockFinalsInput(String(params.id))))),

  http.put(apiPath('/me/journal/gradebooks/:id/final-formula'), async ({ params, request }) =>
    saveFormula(String(params.id), await readJson<FinalFormulaRequest>(request)),
  ),

  http.post(apiPath('/me/journal/gradebooks/:id/close'), async ({ params, request }) => closeFinals(String(params.id), await readJson<FinalsCloseRequest>(request))),

  http.post(apiPath('/me/journal/gradebooks/:id/reopen'), async ({ params, request }) =>
    reopenFinals(String(params.id), request, await readJson<FinalsReopenRequest>(request)),
  ),

  http.post(apiPath('/__mock/journal/gradebooks/:id/close-finals'), ({ params, request }) =>
    closeFromElsewhere(String(params.id), new URL(request.url).searchParams.has('quiet')),
  ),
];
