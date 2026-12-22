import { describe, expect, it } from 'vitest';
import { DEFAULT_WEIGHTS } from '@/api/generation';
import type { GenerationJobDto, MetricsDto, TimetableVersionDto } from '@/api/types';
import { completionNotice, generationToastId, stoppedManually } from './completion';
import {
  AUTO_STOP_SENTENCE,
  baselineSentence,
  comparisonRows,
  conflictsBefore,
  ignoredWeights,
  formFromJob,
  initialForm,
  groupComparison,
  hardAfter,
  hardBefore,
  jobScopeText,
  jobPrioritiesText,
  jobStatusTitle,
  liveElapsedSeconds,
  outcomeDraftSentence,
  outcomeSentence,
  scorePoints,
  solverHardOfVersion,
  splitAnalysis,
  stopReasonLabel,
  stopReasonSentence,
  timeTicks,
  toJobRequest,
  usableMetrics,
  validateForm,
} from './model';

const metrics = (values: Partial<MetricsDto>): MetricsDto => ({
  groupWindows: 0,
  teacherWindows: 0,
  brokenDays: 0,
  latePairs: 0,
  maxPairsPerDay: 0,
  perGroup: [],
  ...values,
});

/** Задача в старому форматі: без scope, groups, weights, hardScore, outcome (genfix §5: має читатись). */
const job = (patch: Partial<GenerationJobDto>): GenerationJobDto => ({
  id: 'j',
  semesterId: 's',
  status: 'SOLVED',
  createdAt: '2026-11-11T10:00:00Z',
  startedAt: '2026-11-11T10:00:00Z',
  finishedAt: '2026-11-11T10:00:15Z',
  bestScore: '0hard/-18soft',
  progress: [
    { t: 0, hard: -3, soft: -40 },
    { t: 2, hard: 0, soft: -18 },
  ],
  resultVersionId: 'v2',
  baseVersionId: 'v1',
  timeLimitSeconds: 45,
  analysis: null,
  metricsBefore: null,
  metricsAfter: metrics({
    teacherWindows: 20,
    latePairs: 18,
    maxPairsPerDay: 4,
  }),
  error: null,
  requestedBy: null,
  ...patch,
});

describe('графік «Хід розвʼязання»', () => {
  it('завершена задача: остання точка — підсумок, а не остання записана оцінка', () => {
    const done = job({ bestScore: '0hard/-15soft', hardScore: 0 });
    expect(scorePoints(done, 15).at(-1)).toEqual({ t: 15, hard: 0, soft: 15 });
    // тривалість невідома — підсумок усе одно в кінці
    expect(scorePoints(done).at(-1)).toEqual({ t: 2, hard: 0, soft: 15 });
    expect(scorePoints(done, 15)).toHaveLength(3);
  });

  it('під час розвʼязання остання оцінка просто тримається до «зараз»; збіг не дублює точку', () => {
    expect(scorePoints(job({ status: 'RUNNING', bestScore: '0hard/-15soft' }), 9).at(-1)).toEqual({ t: 9, hard: 0, soft: 18 });
    expect(scorePoints(job({}))).toHaveLength(2);
    expect(scorePoints(job({ progress: [] }), 9)).toEqual([]);
  });
});

describe('генератор: «Було / Стало»', () => {
  it('два рядки жорсткого рахують різне, і кожен це каже', () => {
    const rows = comparisonRows(job({ metricsBefore: metrics({ hardConflicts: 75, teacherWindows: 3 }), metricsAfter: metrics({ hardConflicts: 0, maxPairsPerDay: 4 }) }));
    expect(rows.find((row) => row.key === 'hard')?.note).toBe('за правилами генератора');
    expect(rows.find((row) => row.key === 'conflicts')?.note).toBe('не дають опублікувати');
  });

  it('нульові метрики — це «не пораховано», а не ідеальний розклад', () => {
    expect(usableMetrics(metrics({}))).toBeNull();
    expect(usableMetrics(null)).toBeNull();
    expect(usableMetrics(metrics({ latePairs: 3 }))?.latePairs).toBe(3);
  });

  it('порожнє «Було» з задачі береться з базової версії', () => {
    const rows = comparisonRows(job({ metricsBefore: metrics({}) }), {
      metrics: metrics({ teacherWindows: 180, latePairs: 106, maxPairsPerDay: 4 }),
      hardConflicts: 0,
    });
    expect(rows.find((row) => row.key === 'latePairs')).toMatchObject({ label: '4-та пара зміни', before: 106, after: 18 });
    // B2: «Було» не з першої точки прогресу (-3)
    expect(rows.find((row) => row.key === 'hard')).toMatchObject({ before: null, after: 0 });
  });

  it('«Було» конфліктів редактора — з metricsBefore.hardConflicts, потім з бази; перша точка прогресу — ніколи', () => {
    expect(conflictsBefore(job({ metricsBefore: metrics({ hardConflicts: 75, teacherWindows: 3 }) }), { metrics: null, hardConflicts: 2 })).toBe(75);
    expect(conflictsBefore(job({}), { metrics: null, hardConflicts: 2 })).toBe(2);
    expect(conflictsBefore(job({}), null)).toBeNull();
    // без базової версії (з навантаження) «Було» з чужої версії не підставляємо
    expect(conflictsBefore(job({ baseVersionId: null }), { metrics: null, hardConflicts: 2 })).toBeNull();
    const rows = comparisonRows(job({ metricsBefore: metrics({ hardConflicts: 75, teacherWindows: 3 }), metricsAfter: metrics({ hardConflicts: 0, maxPairsPerDay: 4 }) }));
    expect(rows.find((row) => row.key === 'conflicts')).toMatchObject({ label: 'Конфлікти в редакторі', before: 75, after: 0 });
  });

  it('«Стало» жорстких — з оцінки розвʼязувача, а не з перевірки конфліктів редактора', () => {
    expect(hardAfter(job({ hardScore: -4 }))).toBe(4);
    expect(hardAfter(job({ bestScore: '-2hard/-90soft', metricsAfter: metrics({ hardConflicts: 0, maxPairsPerDay: 4 }) }))).toBe(2);
    expect(hardAfter(job({ bestScore: null }))).toBeNull();
  });

  it('опублікована база з пʼятницею понад межу: не «0 → 0», коли графік починає з 2 жорстких (регресія)', () => {
    // core рахує базу своєю перевіркою конфліктів (0: пʼятниці й вікон груп вона не знає),
    // а розвʼязувач — своїми жорсткими правилами (графік: -2 → 0)
    const stand = job({
      bestScore: '0hard/-1264soft',
      progress: [
        { t: 2, hard: -2, soft: -3000 },
        { t: 12, hard: 0, soft: -1264 },
      ],
      metricsBefore: metrics({ hardConflicts: 0, teacherWindows: 117, maxPairsPerDay: 4 }),
      metricsAfter: metrics({ hardConflicts: 0, teacherWindows: 7, maxPairsPerDay: 4 }),
    });
    const rows = comparisonRows(stand, { metrics: null, hardConflicts: 0 });
    const hard = rows.find((row) => row.key === 'hard');
    expect(hard).toMatchObject({ label: 'Жорсткі порушення', after: 0 });
    // «Було» за правилами розвʼязувача невідоме — не нуль з іншого набору правил
    expect(hard?.before).toBeNull();
    expect(rows.find((row) => row.key === 'conflicts')).toMatchObject({ before: 0, after: 0 });
    expect(rows.find((row) => row.key === 'teacherWindows')).toMatchObject({ before: 117, after: 7 });
  });

  it('«Було» жорстких — з оцінки бази розвʼязувачем: 2 → 0, а конфлікти редактора окремо 0 → 0', () => {
    const stand = job({
      bestScore: '0hard/-1264soft',
      baseHardScore: -2,
      baseSoftScore: -3100,
      metricsBefore: metrics({ hardConflicts: 0, teacherWindows: 117, maxPairsPerDay: 4 }),
      metricsAfter: metrics({ hardConflicts: 0, teacherWindows: 7, maxPairsPerDay: 4 }),
    });
    const rows = comparisonRows(stand, { metrics: null, hardConflicts: 0 });
    expect(rows.find((row) => row.key === 'hard')).toMatchObject({ label: 'Жорсткі порушення', before: 2, after: 0 });
    expect(rows.find((row) => row.key === 'conflicts')).toMatchObject({ before: 0, after: 0 });
  });

  it('«Було» жорстких невідоме без оцінки бази: з нуля, стара задача, старий планувальник', () => {
    expect(hardBefore(job({ baseHardScore: -3 }))).toBe(3);
    expect(hardBefore(job({ baseHardScore: 0 }))).toBe(0);
    expect(hardBefore(job({ baseHardScore: null }))).toBeNull();
    expect(hardBefore(job({}))).toBeNull();
  });

  it('жорсткі порушення розвʼязувача в результаті не стають нулем через перевірку редактора', () => {
    const rows = comparisonRows(job({ bestScore: '-2hard/-90soft', metricsAfter: metrics({ hardConflicts: 0, maxPairsPerDay: 4 }) }));
    expect(rows.find((row) => row.key === 'hard')?.after).toBe(2);
    expect(rows.find((row) => row.key === 'conflicts')?.after).toBe(0);
  });

  it('без жодного «Було» показує лише «Стало», а не 0 → 18', () => {
    const rows = comparisonRows(job({ metricsBefore: metrics({}) }), null);
    expect(rows.every((row) => row.before === null)).toBe(true);
    expect(rows.find((row) => row.key === 'latePairs')?.after).toBe(18);
  });

  it('нові показники зʼявляються, лише коли сервер їх порахував', () => {
    expect(comparisonRows(job({})).map((row) => row.key)).not.toContain('teacherShiftWaits');
    const rows = comparisonRows(job({ metricsAfter: metrics({ maxPairsPerDay: 4, teacherShiftWaits: 12, studentOnePairDays: 0 }) }));
    expect(rows.find((row) => row.key === 'teacherShiftWaits')).toMatchObject({ label: 'Очікування між змінами', after: 12 });
    expect(rows.find((row) => row.key === 'studentOnePairDays')?.after).toBe(0);
  });

  it('вісь часу без повторів після округлення', () => {
    expect(timeTicks(15)).toEqual([0, 5, 10, 15]);
    expect(timeTicks(2)).toEqual([0, 1, 2]);
    const long = timeTicks(600);
    expect(new Set(long).size).toBe(long.length);
    expect(long.at(-1)).toBeLessThanOrEqual(600);
  });
});

describe('стан задачі (B6)', () => {
  it('SOLVED з жорсткими порушеннями — «Готово з конфліктами», а не «Готово»', () => {
    expect(jobStatusTitle(job({}))).toBe('Готово');
    expect(jobStatusTitle(job({ bestScore: '-1hard/-2089soft' }))).toBe('Готово з конфліктами');
    expect(jobStatusTitle(job({ hardScore: -1 }))).toBe('Готово з конфліктами');
    expect(jobStatusTitle(job({ status: 'RUNNING', bestScore: '-3hard/-40soft' }))).toBe('Розвʼязується');
  });

  it('зупинена вручну — «Зупинено», а не «Готово»; дійшла до кінця сама — «Готово»', () => {
    expect(jobStatusTitle(job({ stopReason: 'STOPPED' }))).toBe('Зупинено');
    expect(jobStatusTitle(job({ stopReason: 'STOPPED', hardScore: -2 }))).toBe('Зупинено з конфліктами');
    expect(jobStatusTitle(job({ stopReason: 'NO_IMPROVEMENT' }))).toBe('Готово');
    expect(jobStatusTitle(job({ status: 'CANCELLED', stopReason: null }))).toBe('Скасовано');
    expect(stoppedManually(job({ stopReason: 'STOPPED' }))).toBe(true);
    expect(stoppedManually(job({ stopReason: 'SAFETY_CAP' }))).toBe(false);
    expect(stoppedManually(job({ status: 'RUNNING', stopReason: 'STOPPED' }))).toBe(false);
  });

  it('сповіщення про завершення: з конфліктами — попередження з кількістю, а не зелене «завершено»', () => {
    expect(completionNotice(job({}))).toMatchObject({ level: 'success', title: 'Генерацію завершено' });
    expect(completionNotice(job({ hardScore: -21 }))).toEqual({
      id: 'generation-job-j',
      level: 'warning',
      title: 'Генерацію завершено з конфліктами',
      description: 'Чернетку збережено, але в ній 21 жорсткий конфлікт: виправте їх перед публікацією.',
    });
    // стара задача без hardScore: бал береться з рядка bestScore
    expect(completionNotice(job({ bestScore: '-3hard/-40soft' }))?.description).toContain('3 жорсткі конфлікти');
    expect(completionNotice(job({ status: 'FAILED' }))).toBeNull();
    expect(completionNotice(job({ status: 'CANCELLED' }))).toBeNull();
  });
});

describe('аналіз обмежень (B7)', () => {
  it('бонус — у «Що вдалося»; порушення поза вибором — окремим числом', () => {
    const split = splitAnalysis([
      { constraint: 'Рвані дні', matchCount: 10, score: '0hard/-100soft', bonus: false, scopeMatchCount: 3 },
      { constraint: 'Вікна груп', matchCount: 4, score: '0hard/-40soft', scopeMatchCount: 0 },
      { constraint: 'Половинки', matchCount: 12, score: '0hard/120soft', bonus: true, scopeMatchCount: 2 },
      { constraint: 'Аудиторія зайнята', matchCount: 1, score: '-1hard/0soft' },
    ]);
    expect(split.remaining).toEqual([
      { key: 'Рвані дні', constraint: 'Рвані дні', count: 3, hard: false },
      { key: 'Аудиторія зайнята', constraint: 'Аудиторія зайнята', count: 1, hard: true },
    ]);
    expect(split.achieved.map((row) => row.constraint)).toEqual(['Половинки']);
    expect(split.clean).toEqual(['Вікна груп']);
    expect(split.outsideScope).toBe(7 + 4);
  });

  it('правило «Не враховувати» — не «Що лишилось», а довідка; без ваг (стара задача) — як раніше', () => {
    const items = [
      { constraint: '4-та пара зміни', constraintId: 'Late pair', matchCount: 59, score: '0hard/0soft', scopeMatchCount: 59 },
      { constraint: 'Вікна груп', constraintId: 'Group windows', matchCount: 2, score: '0hard/-20soft', scopeMatchCount: 2 },
    ];
    const ignored = ignoredWeights(job({ weights: { ...DEFAULT_WEIGHTS, latePairs: 0 } }));
    const split = splitAnalysis(items, ignored);
    expect(split.remaining.map((row) => row.constraint)).toEqual(['Вікна груп']);
    expect(split.ignored).toEqual([{ key: 'Late pair', constraint: '4-та пара зміни', count: 59, hard: false }]);
    expect(splitAnalysis(items, ignoredWeights(job({}))).remaining).toHaveLength(2);
  });

  it('«Було і стало»: показник правила, яке не враховувалось, позначено', () => {
    const rows = comparisonRows(
      job({ weights: { ...DEFAULT_WEIGHTS, latePairs: 0 }, metricsBefore: metrics({ latePairs: 291, groupWindows: 3, maxPairsPerDay: 4 }), metricsAfter: metrics({ latePairs: 300, groupWindows: 1, maxPairsPerDay: 4 }) }),
    );
    expect(rows.find((row) => row.key === 'latePairs')).toMatchObject({ before: 291, after: 300, ignored: true });
    expect(rows.find((row) => row.key === 'groupWindows')?.ignored).toBe(false);
  });

  it('стара задача без bonus: бонус упізнається за додатним балом', () => {
    const split = splitAnalysis([{ constraint: 'Чисельник і знаменник в одному слоті (бонус)', matchCount: 5, score: '0hard/50soft' }]);
    expect(split.remaining).toEqual([]);
    expect(split.achieved).toHaveLength(1);
  });
});

describe('параметри і наслідки задачі (B8)', () => {
  const g = (code: string, course = 4) => ({ id: code, code, course });

  it('«Переставлено N з M пар» і аудиторії окремо', () => {
    expect(outcomeSentence({ moved: 34, roomChanged: 0, total: 53, perGroup: [] })).toBe('Переставлено 34 з 53\u00a0пар.');
    expect(outcomeSentence({ moved: 1, roomChanged: 5, total: 21, perGroup: [] })).toBe('Переставлено 1 з 21\u00a0пари, ще 5 — в іншій аудиторії.');
    expect(outcomeSentence(null)).toBeNull();
    expect(outcomeSentence({ moved: 0, roomChanged: 0, total: 0, perGroup: [] })).toBeNull();
  });

  it('аудиторію, якої не було, рахує окремо від іншої аудиторії — як порівняння версій', () => {
    expect(outcomeSentence({ moved: 2, roomChanged: 0, roomAssigned: 1, total: 35, perGroup: [] })).toBe(
      'Переставлено 2 з 35 пар, ще 1 отримала аудиторію, якої не було.',
    );
    expect(outcomeSentence({ moved: 5, roomChanged: 3, roomAssigned: 44, total: 400, perGroup: [] })).toBe(
      'Переставлено 5 з 400 пар, ще 3 — в іншій аудиторії, 44 отримали аудиторію, якої не було.',
    );
  });

  it('пояснює, чому в чернетці пар більше, ніж «з M»', () => {
    expect(outcomeDraftSentence({ moved: 128, roomChanged: 30, total: 1074, perGroup: [], kept: 2, added: 1 })).toBe(
      'Ще 3 пари чернетки: 2 — закріплені чи поза вибором, стоять, як у базовій; 1 нова пара з навантаження — у базовій її не було.',
    );
    expect(outcomeDraftSentence({ moved: 2, roomChanged: 0, total: 35, perGroup: [], kept: 1042, added: 0 })).toBe(
      'Ще 1042 пари чернетки: 1042 — закріплені чи поза вибором, стоять, як у базовій.',
    );
    // стара задача без нових полів — нічого не вигадуємо
    expect(outcomeDraftSentence({ moved: 2, roomChanged: 0, total: 35, perGroup: [] })).toBeNull();
    // «без базової»: базової нема, групи поза вибором стоять, як в опублікованій
    expect(outcomeDraftSentence({ moved: 0, roomChanged: 0, total: 0, perGroup: [], kept: 900, added: 168 }, false)).toBe(
      'Ще 1068 пар чернетки: 900 — поза вибором, стоять, як в опублікованій; 168 нових пар з навантаження.',
    );
  });

  it('область задачі словами', () => {
    expect(jobScopeText({ scope: { groupIds: [], courses: [] }, groups: [] })).toBe('Усі групи');
    expect(jobScopeText({ scope: { groupIds: [], courses: [4] }, groups: [g('4КІ1'), g('4КІ2')] })).toBe('4 курс · 2\u00a0групи');
    expect(jobScopeText({ scope: { groupIds: ['4КІ1', '4КІ3'], courses: [] }, groups: [g('4КІ1'), g('4КІ3')] })).toBe('4КІ1, 4КІ3');
    expect(jobScopeText({})).toBeNull();
  });

  it('форма з задачі: область, база і ваги; старі пʼять ваг доповнюються як у core, ліміт старої задачі не переноситься', () => {
    const form = formFromJob(
      job({ scope: { groupIds: ['a'], courses: [] }, weights: { windows: 20, brokenDays: 10, latePairs: 3, preferences: 5, homeRoom: 1 } }),
    );
    expect(form).toEqual({ scope: 'groups', courses: [], groupIds: ['a'], baseVersionId: 'v1', weights: expect.any(Object) as unknown });
    // вікна викладачів беруть стару спільну вагу (як core), а вікна груп тепер правило коледжу — типова вага
    expect(form.weights).toEqual({ ...DEFAULT_WEIGHTS, latePairs: 3, teacherWindows: 20 });
    // правила «Діє завжди» не вибирають: «Взяти ці параметри» повертає їм типові ваги, а не приховану стару
    const old = formFromJob(job({ scope: { groupIds: [], courses: [] }, weights: { ...DEFAULT_WEIGHTS, subgroupsTogether: 10, specialRooms: 0 } }));
    expect(old.weights).toEqual(DEFAULT_WEIGHTS);
  });

  it('таблиця по групах: було → стало і переставлені пари', () => {
    const row = (code: string, latePairs: number, onePairDays?: number) => ({
      group: g(code),
      windows: 0,
      brokenDays: 1,
      latePairs,
      maxPairsPerDay: 4,
      ...(onePairDays === undefined ? {} : { onePairDays }),
    });
    const rows = groupComparison(
      job({
        groups: [g('4КІ1')],
        metricsBefore: metrics({ maxPairsPerDay: 4, perGroup: [row('4КІ1', 4), row('4КІ2', 5)] }),
        metricsAfter: metrics({ maxPairsPerDay: 4, perGroup: [row('4КІ1', 2, 0), row('4КІ2', 5, 0)] }),
        outcome: { moved: 3, roomChanged: 0, total: 9, perGroup: [{ group: g('4КІ1'), moved: 3, total: 9 }] },
      }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.cells.find((cell) => cell.key === 'latePairs')).toEqual({ key: 'latePairs', before: 4, after: 2, ignored: false });
    // старі метрики без onePairDays: «Було» невідоме, а не 0
    expect(rows[0]?.cells.find((cell) => cell.key === 'onePairDays')).toEqual({ key: 'onePairDays', before: null, after: 0, ignored: false });
    expect(rows[0]?.moved).toEqual({ moved: 3, total: 9 });
  });

  it('таблиця по групах: колонка правила з «Не враховувати» позначена — її зміну не фарбують', () => {
    const row = (code: string, latePairs: number) => ({ group: g(code), windows: 0, brokenDays: 1, latePairs, onePairDays: 0, maxPairsPerDay: 4 });
    const rows = groupComparison(
      job({
        groups: [g('4КІ2')],
        weights: { ...DEFAULT_WEIGHTS, latePairs: 0, studentOnePairDay: 0 },
        metricsBefore: metrics({ maxPairsPerDay: 4, perGroup: [row('4КІ2', 4)] }),
        metricsAfter: metrics({ maxPairsPerDay: 4, perGroup: [row('4КІ2', 10)] }),
      }),
    );
    expect(rows[0]?.cells.map((cell) => [cell.key, cell.ignored])).toEqual([
      ['latePairs', true],
      ['windows', false],
      ['brokenDays', false],
      ['onePairDays', true],
    ]);
  });
});

describe('«Без базової — з навантаження»', () => {
  it('надсилає явний fromScratch: без нього core взяв би за базову опубліковану версію', () => {
    const request = toJobRequest({ ...initialForm(null), scope: 'courses', courses: [4] }, 's');
    expect(request).toEqual({ semesterId: 's', scope: { courses: [4] }, baseVersionId: null, fromScratch: true, weights: { ...DEFAULT_WEIGHTS } });
  });
});

describe('генерація без ліміту часу', () => {
  it('запит не несе ліміту: генерація зупиняється сама; перевіряється лише область', () => {
    const form = formFromJob(job({ scope: { groupIds: [], courses: [4] }, weights: { ...DEFAULT_WEIGHTS } }));
    const request = toJobRequest(form, 's');
    expect(request).toEqual({ semesterId: 's', scope: { courses: [4] }, baseVersionId: 'v1', weights: { ...DEFAULT_WEIGHTS } });
    expect('timeLimitSeconds' in request).toBe(false);
    expect('fromScratch' in request).toBe(false);
    expect(validateForm(form)).toEqual({});
    expect(validateForm({ ...form, courses: [] })).toEqual({ scope: 'Оберіть хоча б один курс' });
  });

  it('«Минуло» тикає між точками прогресу — від першої точки, а не стоїть на останньому покращенні', () => {
    const running = job({ status: 'RUNNING', startedAt: '2026-11-11T10:00:00Z', finishedAt: null, progress: [{ t: 1.5, hard: 0, soft: -40 }] });
    expect(liveElapsedSeconds(running, Date.parse('2026-11-11T10:01:00Z'))).toBe(61.5);
    // годинник браузера трохи позаду — не менше за останню точку
    expect(liveElapsedSeconds({ ...running, progress: [{ t: 1.5, hard: 0, soft: -40 }, { t: 80, hard: 0, soft: -30 }] }, Date.parse('2026-11-11T10:01:00Z'))).toBe(80);
    expect(liveElapsedSeconds({ ...running, startedAt: null, progress: [] }, Date.now())).toBe(0);
  });

  it('чому зупинилась: сама, вручну, межа сервера, старий ліміт; у стару задачу причину не вигадуємо', () => {
    const auto = { timeLimitSeconds: null };
    expect(stopReasonSentence(job({ ...auto, stopReason: 'NO_IMPROVEMENT' }))).toBe('Зупинилась сама: розклад перестав покращуватися.');
    expect(stopReasonSentence(job({ ...auto, stopReason: 'STOPPED' }))).toBe('Зупинено вручну — збережено найкращий варіант на той момент.');
    expect(stopReasonSentence(job({ ...auto, stopReason: 'STOPPED', resultVersionId: null }))).toBe('Зупинено вручну.');
    expect(stopReasonSentence(job({ ...auto, stopReason: 'SAFETY_CAP' }))).toMatch(/^Зупинилась на найдовшому часі, який дозволяє сервер/);
    expect(stopReasonSentence(job({ timeLimitSeconds: 300, stopReason: 'TIME_LIMIT' }))).toBe(
      'Зупинилась на ліміті часу 5\u00a0хв (старий режим із фіксованим лімітом).',
    );
    expect(stopReasonSentence(job({ timeLimitSeconds: 300, stopReason: 'NO_IMPROVEMENT' }))).toBe(
      'Зупинилась раніше ліміту 5\u00a0хв: розклад перестав покращуватися.',
    );
    expect(stopReasonSentence(job({ timeLimitSeconds: 45 }))).toBe('Запуск зі старим фіксованим лімітом 45\u00a0с.');
    expect(stopReasonSentence(job({ ...auto }))).toBeNull();
    expect(stopReasonSentence(job({ status: 'CANCELLED', stopReason: null }))).toBeNull();
  });

  it('у рядку історії — коротко; та, що зупиняється, так і позначена', () => {
    expect(stopReasonLabel(job({ timeLimitSeconds: null, stopReason: 'NO_IMPROVEMENT' }))).toBe('зупинилась сама');
    expect(stopReasonLabel(job({ timeLimitSeconds: null, stopReason: 'STOPPED' }))).toBe('зупинено вручну');
    expect(stopReasonLabel(job({ timeLimitSeconds: null, stopReason: 'SAFETY_CAP' }))).toBe('межа часу сервера');
    expect(stopReasonLabel(job({ timeLimitSeconds: 600 }))).toBe('ліміт 10\u00a0хв');
    expect(stopReasonLabel(job({ status: 'RUNNING', stopRequested: true }))).toBe('зупиняється');
    expect(stopReasonLabel(job({ status: 'RUNNING' }))).toBeNull();
    expect(stopReasonLabel(job({ status: 'FAILED' }))).toBeNull();
  });

  it('речення для диспетчера — як просив власник', () => {
    expect(AUTO_STOP_SENTENCE).toBe(
      'Генерація зупиниться сама, коли розклад перестане покращуватися. Можна зупинити раніше — збережеться найкращий варіант.',
    );
  });

  it('сповіщення про зупинену задачу каже, що найкращий варіант збережено', () => {
    expect(completionNotice(job({ stopReason: 'STOPPED' }))).toMatchObject({ level: 'success', title: 'Генерацію зупинено' });
    expect(completionNotice(job({ stopReason: 'NO_IMPROVEMENT' }))).toMatchObject({ title: 'Генерацію завершено' });
    expect(completionNotice(job({ stopReason: 'STOPPED', hardScore: -2 }))).toMatchObject({ level: 'warning', title: 'Генерацію зупинено з конфліктами' });
    expect(completionNotice(job({ hardScore: -2 }))).toMatchObject({ title: 'Генерацію завершено з конфліктами' });
  });

  it('сповіщення задачі мають один id: «зупинено» заміняє «зупиняємо», а не стає в стос', () => {
    const id = generationToastId('j');
    expect(id).toBe('generation-job-j');
    expect(generationToastId('k')).not.toBe(id);
    expect(completionNotice(job({ stopReason: 'STOPPED' }))?.id).toBe(id);
    expect(completionNotice(job({ hardScore: -1 }))?.id).toBe(id);
    expect(completionNotice(job({}))?.id).toBe(id);
  });
});

describe('пріоритети задачі (genfix repair)', () => {
  it('стара задача з пʼятьма вагами — її власні ваги, а не «типові» правила, яких тоді не було', () => {
    const weights = { ...DEFAULT_WEIGHTS, windows: 10, latePairs: 3, teacherWindows: 10 };
    expect(jobPrioritiesText(job({ weights, legacyWeights: true }), [])).toBe(
      'стара версія генератора, лише 5 правил: вікна 10, рвані дні 10, пізні пари 3, побажання 5, аудиторія 1',
    );
    expect(jobPrioritiesText(job({ weights: { ...DEFAULT_WEIGHTS }, legacyWeights: false }), [])).toBe('типові');
    expect(jobPrioritiesText(job({ weights }), [{ rule: { label: 'Вікна груп' }, text: 'Важливо' }])).toBe('Вікна груп — важливо');
  });
});

describe('стан базової версії', () => {
  const version = (hardConflicts: number, values: Partial<MetricsDto>) => ({ hardConflicts, metrics: metrics(values) }) as unknown as TimetableVersionDto;

  it('одне число, що вирішує, — конфлікти; решта метрик не перелічується', () => {
    expect(baselineSentence(version(75, { teacherWindows: 180, brokenDays: 34 }))).toBe('75\u00a0жорстких конфліктів.');
    expect(baselineSentence(version(0, { teacherWindows: 3 }), 0)).toBe('Конфліктів немає, лишились вікна чи рвані дні.');
    expect(baselineSentence(version(0, {}), 0)).toBe('Конфліктів і вікон немає.');
    // 4-та пара зміни — не вада
    expect(baselineSentence(version(0, { latePairs: 291 }), 0)).toBe('Конфліктів і вікон немає.');
  });

  it('до першого запуску (оцінки генератора немає) не обіцяє «конфліктів немає»: графік почався б не з нуля', () => {
    const rules = 'Ліміт пар у пʼятницю, вікна груп і підгрупи генератор перевірить під час запуску.';
    expect(baselineSentence(version(0, {}))).toBe(`Редактор конфліктів і вікон не бачить. ${rules}`);
    expect(baselineSentence(version(0, { teacherWindows: 3 }), null)).toBe(`Редактор конфліктів не бачить, лишились вікна чи рвані дні. ${rules}`);
    expect(baselineSentence(version(0, {}))).not.toMatch(/Конфліктів .*немає/);
  });

  it('база з жорсткими порушеннями генератора — не «Конфліктів і вікон немає» (регресія: пʼятниця понад межу)', () => {
    expect(baselineSentence(version(0, {}), 2)).toBe('Редактор конфліктів не бачить, але за правилами генератора тут 2 жорсткі порушення.');
    expect(baselineSentence(version(0, { teacherWindows: 3 }), 1)).toBe('Редактор конфліктів не бачить, але за правилами генератора тут 1 жорстке порушення.');
    // конфлікти редактора важливіші: їх видно в редакторі й виправляють там
    expect(baselineSentence(version(3, {}), 2)).toBe('3 жорсткі конфлікти.');
    // оцінка 0 — порушень справді немає
    expect(baselineSentence(version(0, {}), 0)).toBe('Конфліктів і вікон немає.');
  });

  it('жорсткі порушення версії — з оцінки бази в найновішій задачі, що з неї стартувала', () => {
    const run = (createdAt: string, baseVersionId: string | null, baseHardScore: number | null | undefined) => ({ createdAt, baseVersionId, baseHardScore });
    const jobs = [
      run('2026-11-15T10:00:00Z', 'v1', -5),
      run('2026-11-16T10:00:00Z', 'v1', -2),
      run('2026-11-16T11:00:00Z', 'v1', null),
      run('2026-11-16T12:00:00Z', 'v2', -9),
      run('2026-11-16T13:00:00Z', null, undefined),
    ];
    expect(solverHardOfVersion(jobs, 'v1')).toBe(2);
    expect(solverHardOfVersion(jobs, 'v2')).toBe(9);
    expect(solverHardOfVersion(jobs, 'v3')).toBeNull();
    expect(solverHardOfVersion([], 'v1')).toBeNull();
  });
});
