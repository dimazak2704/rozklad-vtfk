/**
 * Мок підсумкових (lane 3-1b) за контрактом core lane 3-1a (`MyFinalsController`, `AdminFinalsController`):
 * - GET/PUT /api/me/journal/gradebooks/{id}/final-formula — формула журналу (версія журналу; `inherit`; ADMIN —
 *   з причиною; закрита відомість — 409 `FINALS_LOCKED`);
 * - GET /api/me/journal/gradebooks/{id}/finals — стан відомості й підсумкова кожного студента з поясненням;
 * - POST /api/me/journal/gradebooks/{id}/close — `dryRun` (лише чек-лист), блокер — 422 `FINALS_CLOSE_BLOCKED`,
 *   непідтверджені попередження — 422 `FINALS_CLOSE_NEEDS_CONFIRMATION`, уже закрито — 409;
 * - POST /api/admin/journal/gradebooks/{id}/reopen — лише ADMIN, причина, `If-Match` з версією журналу;
 * - POST /api/__mock/journal/gradebooks/{id}/close-finals[?quiet] — «інша вкладка» закриває відомість (e2e відмови
 *   запису); `quiet` — без події `journal.changed`, щоб запис дійшов до замка.
 *
 * Розрахунок — той самий `computeFinal`, що показує попередній перегляд формули (як `FinalCalculator` у core).
 * Контроль з навантаження в демо — без підсумкового контролю (осінній семестр дисципліни на рік): так підсумкова
 * — оцінка, а екзамен чи залік викладач може задати у формулі журналу.
 */
import { http, HttpResponse } from 'msw';
import type {
  FinalControl,
  FinalFormulaDto,
  FinalFormulaRequest,
  FinalsCheckDto,
  FinalsCloseRequest,
  FinalsCloseResultDto,
  FinalsDto,
  FinalsReopenRequest,
  FinalValueDto,
} from '@/api/finals';
import type { FieldErrorDto, Uuid } from '@/api/types';
import { computeFinal, finalInputs, formulaEffective, KP_WEIGHT_MAX, PRESET_LABEL, FINAL_ROUNDING_LABEL, CONTROL_LABEL } from '@/components/gradebook/finals';
import { collegeFormula, finalsOf, type StoredFinalFormula } from '../finals-state';
import { apiPath, badRequest, problem, readJson } from '../kit';
import { mockFinalsChanged, mockFinalsInput, type MockFinalsInput } from './gradebook';
import { mockNow } from './meta';

/** Контроль з навантаження демо-журналів. */
const LOAD_CONTROL: FinalControl = 'NONE';
const REASON_REQUIRED = 'Адміністратор вносить зміни лише з причиною.';
const isEditor = (input: MockFinalsInput) => input.role === 'OWNER' || input.role === 'ADMIN';

function formulaDto(id: Uuid): FinalFormulaDto {
  const finals = finalsOf(id);
  const college = collegeFormula();
  const rules = finals.own ?? college;
  const controlForm = finals.own?.controlForm ?? null;
  return {
    scope: finals.own ? 'GRADEBOOK' : 'COLLEGE',
    preset: rules.preset,
    kpWeights: Object.entries(rules.kpWeights).map(([number, weight]) => ({ number: Number(number), weight })),
    examWeight: rules.examWeight,
    rounding: rules.rounding,
    controlForm,
    loadControl: LOAD_CONTROL,
    control: controlForm ?? LOAD_CONTROL,
    pinned: false,
    updatedBy: rules.updatedBy,
    updatedAt: rules.updatedAt,
    version: finals.version,
  };
}

function finalsList(input: MockFinalsInput, formula: FinalFormulaDto): FinalValueDto[] {
  const inputs = finalInputs(input.book);
  const effective = formulaEffective(formula);
  return input.book.students.map((row) => computeFinal(effective, inputs, row.student.id, input.scale));
}

function finalsDto(id: Uuid): FinalsDto {
  const input = mockFinalsInput(id);
  const finals = finalsOf(id);
  const formula = formulaDto(id);
  return {
    state: {
      control: formula.control ?? LOAD_CONTROL,
      scale: input.scale,
      formula,
      finalColumnId: null,
      examColumnId: input.book.columns.find((c) => c.kind === 'EXAM' && c.state !== 'HIDDEN')?.id ?? null,
      closed: finals.closed !== null,
      closedAt: finals.closed?.at ?? null,
      closedBy: finals.closed?.by ?? null,
      openDebts: 0,
      liquidatedDebts: 0,
      version: finals.version,
    },
    students: input.book.students.map((row) => row.student),
    finals: finalsList(input, formula),
    log: finals.log,
    revision: input.revision,
  };
}

/** Чек-лист закриття, як `FinalsService.checklist` у core: блокер — підсумкової немає; решта — попередження. */
function checklistOf(input: MockFinalsInput, finals: readonly FinalValueDto[], control: FinalControl): FinalsCheckDto[] {
  const items: FinalsCheckDto[] = [];
  const missing = finals.filter((f) => f.status === 'INCOMPLETE').map((f) => f.studentId);
  if (missing.length > 0) {
    items.push({
      code: 'FINALS_MISSING',
      severity: 'BLOCKER',
      count: missing.length,
      detail: `Немає підсумкової в ${missing.length} студентів: бракує оцінок КП чи іспиту. Поставте їх або виставте підсумкову вручну з причиною.`,
      studentIds: missing,
      columnIds: [],
    });
  }
  const filled = new Set(input.book.entries.map((e) => e.columnId));
  const unfilled = input.lessons.filter((l) => l.started && !filled.has(l.columnId)).map((l) => l.columnId);
  const ahead = input.lessons.filter((l) => !l.started).map((l) => l.columnId);
  if (unfilled.length > 0) {
    items.push({ code: 'UNFILLED_PAIRS', severity: 'WARNING', count: unfilled.length, detail: `Пар без жодного запису: ${unfilled.length}.`, studentIds: [], columnIds: unfilled });
  }
  if (ahead.length > 0) {
    items.push({
      code: 'PAIRS_AHEAD',
      severity: 'WARNING',
      count: ahead.length,
      detail: `Попереду ще пар за розкладом: ${ahead.length}. Після закриття оцінки за них не поставити.`,
      studentIds: [],
      columnIds: ahead,
    });
  }
  const overridden = finals.filter((f) => f.status === 'OVERRIDDEN').map((f) => f.studentId);
  if (overridden.length > 0) {
    items.push({ code: 'OVERRIDES', severity: 'WARNING', count: overridden.length, detail: `Підсумкову виставлено вручну: ${overridden.length} студентам.`, studentIds: overridden, columnIds: [] });
  }
  const debtors = control === 'NONE' ? [] : finals.filter((f) => f.status === 'NOT_CERTIFIED' || (f.status !== 'INCOMPLETE' && f.status !== 'RETAKEN' && f.passed === false)).map((f) => f.studentId);
  if (debtors.length > 0) {
    items.push({ code: 'DEBTS', severity: 'WARNING', count: debtors.length, detail: `Академічних боргів після закриття: ${debtors.length}.`, studentIds: debtors, columnIds: [] });
  }
  return items;
}

const forbidden = (detail: string) => problem({ status: 403, slug: 'forbidden', code: 'JOURNAL_NOT_OWNER', detail });

const staleData = () =>
  problem({ status: 409, slug: 'stale-data', title: 'Дані змінилися', detail: 'Журнал щойно змінив хтось інший. Оновіть сторінку й спробуйте ще раз.' });

const locked = () =>
  problem({
    status: 409,
    slug: 'conflict',
    code: 'FINALS_LOCKED',
    title: 'Конфлікт',
    detail: 'Відомість закрито: змінити оцінки можна лише після того, як адміністратор її відкриє.',
  });

function requireReason(input: MockFinalsInput, reason: string | null | undefined): string | null {
  const stripped = reason?.trim() || null;
  if (input.role === 'ADMIN' && !stripped) throw badRequest('Перевірте запит.', [{ field: 'reason', message: REASON_REQUIRED }]);
  return stripped;
}

const describe = (formula: StoredFinalFormula | null): Record<string, unknown> =>
  formula
    ? { preset: formula.preset, kpWeights: formula.kpWeights, examWeight: formula.examWeight, rounding: formula.rounding, controlForm: formula.controlForm }
    : { scope: 'COLLEGE' };

const decimals = (value: number) => (String(value).split('.')[1] ?? '').length;

/** Ті самі правила, що `FinalFormulaService.validate` у core: усі помилки разом (400). */
function validate(body: FinalFormulaRequest): FieldErrorDto[] {
  const errors: FieldErrorDto[] = [];
  if (!body.preset || !(body.preset in PRESET_LABEL)) errors.push({ field: 'preset', message: 'Оберіть, як рахувати підсумкову.' });
  if (!body.rounding || !(body.rounding in FINAL_ROUNDING_LABEL)) errors.push({ field: 'rounding', message: 'Оберіть округлення.' });
  if (body.controlForm != null && !(body.controlForm in CONTROL_LABEL)) errors.push({ field: 'controlForm', message: 'Невідома форма контролю.' });
  const exam = body.examWeight ?? 0.5;
  if (!(exam > 0 && exam <= 1) || decimals(exam) > 3) errors.push({ field: 'examWeight', message: 'Вага іспиту — число більше 0 і не більше 1, до трьох знаків після коми.' });
  const weights = body.kpWeights ?? [];
  if (body.preset === 'KP_WEIGHTED') {
    if (weights.length === 0) errors.push({ field: 'kpWeights', message: 'Для зваженого середнього вкажіть вагу хоча б одного КП.' });
    const seen = new Set<number>();
    weights.forEach((w, i) => {
      if (!Number.isInteger(w.number) || w.number < 1 || w.number > 10) errors.push({ field: `kpWeights[${i}].number`, message: 'Номер КП — від 1 до 10.' });
      else if (seen.has(w.number)) errors.push({ field: `kpWeights[${i}].number`, message: 'Вага цього КП вже вказана.' });
      seen.add(w.number);
      if (!(w.weight > 0 && w.weight <= KP_WEIGHT_MAX) || decimals(w.weight) > 3) {
        errors.push({ field: `kpWeights[${i}].weight`, message: 'Вага КП — число більше 0 і не більше 100, до трьох знаків після коми.' });
      }
    });
  } else if (weights.length > 0) {
    errors.push({ field: 'kpWeights', message: 'Ваги КП задають лише для зваженого середнього.' });
  }
  return errors;
}

/** PUT …/final-formula: власник чи ADMIN (з причиною); закрита відомість — 409; стара версія — 409; помилки — 400. */
function saveFormula(id: Uuid, body: FinalFormulaRequest): Response {
  const input = mockFinalsInput(id);
  if (!isEditor(input)) return forbidden('Формулу підсумкової змінює власник журналу.');
  const reason = requireReason(input, body.reason);
  const finals = finalsOf(id);
  if (finals.closed) return locked();
  if (typeof body.version !== 'number') throw badRequest('Перевірте запит.', [{ field: 'version', message: 'Вкажіть версію.' }]);
  if (body.version !== finals.version) return staleData();
  const before = describe(finals.own);
  if (body.inherit) {
    if (!finals.own) return HttpResponse.json(formulaDto(id));
    finals.own = null;
  } else {
    const errors = validate(body);
    if (errors.length > 0) throw badRequest('Перевірте формулу.', errors);
    finals.own = {
      preset: body.preset,
      kpWeights: Object.fromEntries(body.kpWeights.map((w) => [w.number, w.weight])),
      examWeight: body.examWeight ?? 0.5,
      rounding: body.rounding,
      controlForm: body.controlForm ?? null,
      updatedAt: mockNow().toISOString(),
      updatedBy: input.actor,
    };
  }
  finals.version += 1;
  mockFinalsChanged(id, { finalFormula: before }, { finalFormula: describe(finals.own) }, reason);
  return HttpResponse.json(formulaDto(id));
}

/** POST …/close: власник чи ADMIN (з причиною), версія журналу; `dryRun` — лише чек-лист. */
function closeFinals(id: Uuid, body: FinalsCloseRequest): Response {
  const input = mockFinalsInput(id);
  if (!isEditor(input)) return forbidden('Відомість закриває власник журналу.');
  const reason = requireReason(input, body.reason);
  const finals = finalsOf(id);
  if (typeof body.version !== 'number') throw badRequest('Перевірте запит.', [{ field: 'version', message: 'Вкажіть версію.' }]);
  if (body.version !== finals.version) return staleData();
  if (finals.closed) return problem({ status: 409, slug: 'conflict', code: 'GRADEBOOK_ALREADY_CLOSED', detail: 'Відомість уже закрито.' });
  const formula = formulaDto(id);
  const list = finalsList(input, formula);
  const checklist = checklistOf(input, list, formula.control ?? LOAD_CONTROL);
  const debts = checklist.find((item) => item.code === 'DEBTS')?.count ?? 0;
  const result = (closed: boolean): FinalsCloseResultDto => ({
    closed,
    checklist,
    debtsOpened: debts,
    debtsWithdrawn: 0,
    closedAt: finals.closed?.at ?? null,
    closedBy: finals.closed?.by ?? null,
    revision: mockFinalsInput(id).revision,
    version: finals.version,
  });
  if (body.dryRun) return HttpResponse.json(result(false));
  if (checklist.some((item) => item.severity === 'BLOCKER')) {
    return problem({
      status: 422,
      slug: 'business-rule',
      code: 'FINALS_CLOSE_BLOCKED',
      detail: 'Відомість не закрити: не в усіх студентів є підсумкова.',
      extensions: { checklist },
    });
  }
  if (checklist.length > 0 && !body.confirmWarnings) {
    return problem({
      status: 422,
      slug: 'business-rule',
      code: 'FINALS_CLOSE_NEEDS_CONFIRMATION',
      detail: 'Перевірте попередження й підтвердіть закриття відомості.',
      extensions: { checklist },
    });
  }
  const at = mockNow().toISOString();
  finals.closed = { at, by: input.actor };
  finals.version += 1;
  finals.log.push({ action: 'CLOSE', at, actor: input.actor, reason, debtsOpened: debts, debtsWithdrawn: 0 });
  mockFinalsChanged(id, { statement: 'OPEN' }, { statement: 'CLOSED', debts }, reason);
  return HttpResponse.json(result(true));
}

/** Версія з `If-Match` (`3`, `"3"` чи `W/"3"`); без заголовка — 428, як `FinalsProblems.version` у core. */
function versionFrom(request: Request): number | Response {
  const raw = request.headers.get('If-Match')?.trim();
  if (!raw) {
    return problem({
      status: 428,
      slug: 'bad-request',
      code: 'IF_MATCH_REQUIRED',
      title: 'Потрібна версія запису',
      detail: 'Не вказано версію запису (заголовок If-Match). Оновіть сторінку та повторіть дію.',
    });
  }
  const tag = raw.replace(/^W\//, '').replace(/^"(.*)"$/, '$1');
  const version = Number(tag);
  if (!Number.isInteger(version)) throw badRequest('Перевірте запит.', [{ field: 'If-Match', message: 'Заголовок If-Match має містити версію запису.' }]);
  return version;
}

/** POST /admin/journal/gradebooks/{id}/reopen: лише ADMIN, причина обовʼязкова, версія з `If-Match` (DEC-23). */
function reopenFinals(id: Uuid, request: Request, body: FinalsReopenRequest | null): Response {
  const input = mockFinalsInput(id);
  if (input.role !== 'ADMIN') return forbidden('Відомість відкриває лише адміністратор.');
  const reason = body?.reason?.trim() || null;
  if (!reason) throw badRequest('Перевірте запит.', [{ field: 'reason', message: 'Вкажіть причину, з якої відомість відкривають.' }]);
  const version = versionFrom(request);
  if (version instanceof Response) return version;
  const finals = finalsOf(id);
  if (version !== finals.version) return staleData();
  if (!finals.closed) return problem({ status: 409, slug: 'conflict', code: 'GRADEBOOK_NOT_CLOSED', detail: 'Відомість не закрита.' });
  finals.closed = null;
  finals.version += 1;
  finals.log.push({ action: 'REOPEN', at: mockNow().toISOString(), actor: input.actor, reason, debtsOpened: 0, debtsWithdrawn: 0 });
  const revision = mockFinalsChanged(id, { statement: 'CLOSED' }, { statement: 'OPEN' }, reason);
  return HttpResponse.json({ closed: false, revision, version: finals.version });
}

/**
 * Лише мок: відомість закриває «інша вкладка» (власник з іншого пристрою), щоб e2e побачив відмову запису.
 * `quiet` — без `journal.changed`: подія ще не дійшла, і наступний запис наштовхується на замок (409).
 */
function closeFromElsewhere(id: Uuid, quiet: boolean): Response {
  const input = mockFinalsInput(id);
  const finals = finalsOf(id);
  if (!finals.closed) {
    finals.closed = { at: mockNow().toISOString(), by: input.actor };
    finals.version += 1;
    if (!quiet) mockFinalsChanged(id, { statement: 'OPEN' }, { statement: 'CLOSED' }, null);
  }
  return HttpResponse.json({ closed: true, version: finals.version });
}

export const handlers = [
  http.get(apiPath('/me/journal/gradebooks/:id/finals'), ({ params }) => HttpResponse.json(finalsDto(String(params.id)))),

  http.get(apiPath('/me/journal/gradebooks/:id/final-formula'), ({ params }) => {
    mockFinalsInput(String(params.id));
    return HttpResponse.json(formulaDto(String(params.id)));
  }),

  http.put(apiPath('/me/journal/gradebooks/:id/final-formula'), async ({ params, request }) =>
    saveFormula(String(params.id), await readJson<FinalFormulaRequest>(request)),
  ),

  http.post(apiPath('/me/journal/gradebooks/:id/close'), async ({ params, request }) => closeFinals(String(params.id), await readJson<FinalsCloseRequest>(request))),

  http.post(apiPath('/admin/journal/gradebooks/:id/reopen'), async ({ params, request }) =>
    reopenFinals(String(params.id), request, await readJson<FinalsReopenRequest | null>(request)),
  ),

  http.post(apiPath('/__mock/journal/gradebooks/:id/close-finals'), ({ params, request }) =>
    closeFromElsewhere(String(params.id), new URL(request.url).searchParams.has('quiet')),
  ),
];
