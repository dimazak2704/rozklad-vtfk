// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { AffectedLesson, ChangeOption } from '@/api/admin-daily';
import type { AbsenceDto, ChangeDto, OrderSummaryDto, TeacherRef } from '@/api/types';
import { pairsText } from './format';
import {
  actionLabel,
  availabilityLabel,
  bandHeading,
  answerToast,
  buildFeed,
  distinctLessons,
  changeHref,
  defaultReason,
  effectiveOptionKey,
  filterFromParam,
  isObjection,
  isOpen,
  LESSON_STATE,
  lessonApprovalMode,
  lessonIsOver,
  lessonState,
  matchesFilter,
  manualTeacherRequest,
  noticeAnswer,
  optionKey,
  optionsHeading,
  optionFacts,
  optionLabel,
  optionReasons,
  optionTitle,
  orderHref,
  overdueOutside,
  pendingInfo,
  pendingNeedsAttention,
  planActionLabel,
  poolIsEmpty,
  reasonForOption,
  refusalSettledBy,
  refusedChanges,
  requestForOption,
  rowChips,
  strandedChanges,
  strandedOf,
  tallyEntries,
  tallyWith,
  teacherAnswered,
  toEntries,
} from './model';

const NB = '\u00a0';

const lesson: AffectedLesson['lesson'] = {
  id: 'lesson-1',
  pair: 3,
  startsAt: '11:00',
  endsAt: '12:00',
  discipline: { id: 'd-1', shortName: 'Ін.мова', name: 'Іноземна мова', color: null },
  teacher: { id: 't-absent', shortName: 'Крисак Л.В.', displayName: 'Крисак Л.' },
  room: { id: 'r-110', name: '110', type: 'CLASSROOM' },
  group: { id: 'g-1m', code: '1М', course: 1 },
  subgroup: 1,
  kind: 'REGULAR',
  online: false,
  original: null,
  reasonText: null,
  changeId: null,
};

const option = (patch: Partial<ChangeOption>): ChangeOption => ({
  kind: 'REPLACE_DISCIPLINE',
  score: 60,
  title: 'Прокопчук',
  reasons: [],
  warnings: [],
  teacher: { id: 't-new', shortName: 'Прокопчук', displayName: 'Прокопчук' },
  discipline: lesson.discipline,
  room: lesson.room,
  swapLesson: null,
  date: null,
  pair: null,
  band: 'CLEAN',
  recommended: false,
  suggestedRoom: null,
  ...patch,
});

const ctx = { date: '2026-11-09', lesson, absenceId: 'a-1', reasonCode: 'ABSENT' as const, reasonText: null };

describe('пари, що чекають відповіді', () => {
  it('рахуються окремо від вирішених і від тих, що потребують дії', () => {
    expect(tallyEntries([{ state: 'confirmed' }, { state: 'pending' }, { state: 'uncovered' }, { state: 'applied' }])).toEqual({
      done: 2,
      waiting: 1,
      open: 1,
      total: 4,
    });
  });

  it('потребують уваги, коли до строку відповіді година чи менше або строк минув, але не після пари', () => {
    const now = new Date('2026-11-20T08:00:00Z'); // 10:00 за Києвом
    const waiting = (deadline: string, endsAt = '12:50') => ({
      state: 'pending' as const,
      change: { confirmDeadline: deadline },
      item: { date: '2026-11-20', lesson: { endsAt } },
    });
    expect(pendingNeedsAttention(waiting('2026-11-20T08:50:00Z'), now)).toBe(true);
    expect(pendingNeedsAttention(waiting('2026-11-20T07:50:00Z'), now)).toBe(true);
    expect(pendingNeedsAttention(waiting('2026-11-20T10:00:00Z'), now)).toBe(false);
    // пара вже минула — просити запізно, підганяти нічого
    expect(pendingNeedsAttention(waiting('2026-11-20T07:50:00Z', '09:30'), now)).toBe(false);
    expect(pendingNeedsAttention({ ...waiting('2026-11-20T08:50:00Z'), state: 'confirmed' as const }, now)).toBe(false);
  });
});

describe('стан пари', () => {
  it('скасоване рішення — знову без рішення, відмова — потрібен інший варіант', () => {
    expect(lessonState(null)).toBe('uncovered');
    expect(lessonState({ status: 'CANCELLED', kind: 'REPLACE_TEACHER' })).toBe('uncovered');
    expect(lessonState({ status: 'DECLINED', kind: 'REPLACE_TEACHER' })).toBe('declined');
    expect(lessonState({ status: 'PENDING_CONFIRMATION', kind: 'REPLACE_TEACHER' })).toBe('pending');
    expect(lessonState({ status: 'CONFIRMED', kind: 'CANCEL' })).toBe('cancelled');
    expect(lessonState({ status: 'CONFIRMED', kind: 'SWAP' })).toBe('confirmed');
    expect(lessonState({ status: 'APPLIED', kind: 'REPLACE_TEACHER' })).toBe('applied');
    expect(isOpen('declined')).toBe(true);
    expect(isOpen('pending')).toBe(false);
  });

  it('відсутній замінник: неопублікована зміна потребує нового рішення, опублікована — ні', () => {
    expect(lessonState({ status: 'CONFIRMED', kind: 'REPLACE_TEACHER' }, true)).toBe('substituteAbsent');
    expect(lessonState({ status: 'PENDING_CONFIRMATION', kind: 'REPLACE_TEACHER' }, true)).toBe('substituteAbsent');
    expect(lessonState({ status: 'APPLIED', kind: 'REPLACE_TEACHER' }, true)).toBe('applied');
    expect(LESSON_STATE.substituteAbsent.needsAction).toBe(true);
    expect(matchesFilter('substituteAbsent', 'action')).toBe(true);
    expect(isOpen('substituteAbsent')).toBe(false);
  });

  it('фільтри з адреси панелі', () => {
    expect(filterFromParam('uncovered')).toBe('action');
    expect(filterFromParam('declined')).toBe('declined');
    expect(filterFromParam('щось')).toBe('all');
    expect(matchesFilter('declined', 'action')).toBe(true);
    expect(matchesFilter('applied', 'done')).toBe(true);
    expect(matchesFilter('pending', 'done')).toBe(false);
  });

  it('строк відповіді: скільки лишилося або наскільки прострочено', () => {
    const deadline = '2026-11-09T06:00:00.000Z';
    expect(pendingInfo(deadline, Date.parse('2026-11-09T05:49:00Z'))).toMatchObject({ overdue: false, minutes: 11, label: 'ще 11 хв' });
    expect(pendingInfo(deadline, Date.parse('2026-11-09T06:07:00Z'))).toMatchObject({ overdue: true, minutes: 7 });
    // запит, створений тиждень тому: строк у днях, а не «150 год 53 хв»
    expect(pendingInfo(deadline, Date.parse('2026-11-15T12:53:00Z'))?.label).toBe('прострочено 6\u00a0дн 6\u00a0год');
    expect(pendingInfo(null, 0)).toBeNull();
  });

  it('пара минула — як lessonOver у core: давніший день або сьогодні з кінця пари за Києвом', () => {
    // 09.11.2026 у Києві UTC+2: пара 11:00–12:00 закінчується о 10:00Z
    expect(lessonIsOver('2026-11-09', '12:00', new Date('2026-11-09T09:59:59Z'))).toBe(false);
    expect(lessonIsOver('2026-11-09', '12:00', new Date('2026-11-09T10:00:00Z'))).toBe(true);
    expect(lessonIsOver('2026-11-06', '12:00', new Date('2026-11-09T05:00:00Z'))).toBe(true);
    // 22:30Z — уже 10.11 за Києвом, хоч за UTC ще 9-те
    expect(lessonIsOver('2026-11-09', '23:50', new Date('2026-11-09T22:30:00Z'))).toBe(true);
    expect(lessonIsOver('2026-11-10', '08:00', new Date('2026-11-09T22:30:00Z'))).toBe(false);
    expect(lessonIsOver('2026-11-10', '12:00', new Date('2026-11-09T12:00:00Z'))).toBe(false);
    // без дзвінків сьогоднішня пара не вважається минулою (core теж вирішує лише датою)
    expect(lessonIsOver('2026-11-09', null, new Date('2026-11-09T20:00:00Z'))).toBe(false);
  });

  it('причина за замовчуванням: відрядження — «Відр.», решта — «Відп.»', () => {
    expect(defaultReason('BUSINESS_TRIP')).toBe('BUSINESS_TRIP');
    expect(defaultReason('SICK_LEAVE')).toBe('ABSENT');
    expect(defaultReason(undefined)).toBe('ABSENT');
  });
});

describe('варіант → запит на сервер', () => {
  const other = { id: 'd-2', shortName: 'ІКТ', name: 'ІКТ', color: null };
  const room309 = { id: 'r-309', name: '309', type: 'COMPUTER_LAB' as const };

  it('інша дисципліна групи: викладач, дисципліна й запропонована аудиторія', () => {
    const request = requestForOption(option({ discipline: other, suggestedRoom: room309 }), ctx);
    expect(request).toMatchObject({
      kind: 'REPLACE_DISCIPLINE',
      originalLessonId: 'lesson-1',
      newTeacherId: 't-new',
      newDisciplineId: 'd-2',
      newRoomId: 'r-309',
      pairFrom: 3,
      subgroup: 1,
      absenceId: 'a-1',
      reasonText: null,
    });
    // без запропонованої аудиторії поле не надсилаємо: core лишає аудиторію пари
    expect(requestForOption(option({ discipline: other }), ctx)).not.toHaveProperty('newRoomId');
  });

  it('обʼєднання підгруп: пара іншої підгрупи й її аудиторія, без викладача й дисципліни', () => {
    const partner = { ...lesson, id: 'lesson-sg2', subgroup: 2, room: room309 };
    const request = requestForOption(option({ kind: 'MERGE_SUBGROUPS', swapLesson: partner, suggestedRoom: room309 }), ctx);
    expect(request).toMatchObject({ kind: 'MERGE_SUBGROUPS', originalLessonId: 'lesson-1', swapLessonId: 'lesson-sg2', newRoomId: 'r-309' });
    expect(request).not.toHaveProperty('newTeacherId');
    expect(request).not.toHaveProperty('newDisciplineId');
  });

  it('перестановка передає переставлену пару, скасування — лише пару', () => {
    const swap = requestForOption(option({ kind: 'SWAP', swapLesson: { ...lesson, id: 'lesson-5', pair: 5 } }), ctx);
    expect(swap).toMatchObject({ kind: 'SWAP', swapLessonId: 'lesson-5' });
    expect(requestForOption(option({ kind: 'CANCEL', teacher: null }), ctx)).toMatchObject({ kind: 'CANCEL', originalLessonId: 'lesson-1' });
  });

  it('неповний варіант і відпрацювання не стають запитом', () => {
    expect(requestForOption(option({ teacher: null }), ctx)).toBeNull();
    expect(requestForOption(option({ kind: 'MERGE_SUBGROUPS' }), ctx)).toBeNull();
    expect(requestForOption(option({ kind: 'SWAP' }), ctx)).toBeNull();
    expect(requestForOption(option({ kind: 'ADDITIONAL', date: '2026-11-13', pair: 4 }), ctx)).toBeNull();
  });

  it('ручний «Інший викладач…» — заміна викладача тієї самої дисципліни', () => {
    expect(manualTeacherRequest('t-manual', ctx)).toMatchObject({ kind: 'REPLACE_TEACHER', newTeacherId: 't-manual', originalLessonId: 'lesson-1' });
  });

  it('текст причини йде лише з «Інше»', () => {
    expect(requestForOption(option({}), { ...ctx, reasonCode: 'MUTUAL', reasonText: 'щось' })?.reasonText).toBeNull();
    expect(requestForOption(option({}), { ...ctx, reasonCode: 'OTHER', reasonText: 'Конф.' })?.reasonText).toBe('Конф.');
  });

  it('причина за видом варіанта: інша дисципліна — «Зв.зам.», скасування — «Відп.»', () => {
    expect(reasonForOption('REPLACE_DISCIPLINE', 'SICK_LEAVE')).toBe('MUTUAL');
    expect(reasonForOption('CANCEL', 'BUSINESS_TRIP')).toBe('ABSENT');
    expect(reasonForOption('MERGE_SUBGROUPS', 'BUSINESS_TRIP')).toBe('BUSINESS_TRIP');
    expect(reasonForOption(null, 'SICK_LEAVE')).toBe('ABSENT');
  });
});

describe('подання варіантів', () => {
  it('чипи: перша причина, перше «⚠», ще один — не більше трьох', () => {
    const chips = rowChips(option({ reasons: ['р1', 'р2', 'р3'], warnings: ['у1', 'у2'] }));
    expect(chips).toEqual([
      { text: 'р1', warning: false },
      { text: 'у1', warning: true },
      { text: 'р2', warning: false },
    ]);
    expect(rowChips(option({ reasons: [], warnings: ['у1', 'у2'] })).map((c) => c.text)).toEqual(['у1', 'у2']);
    expect(rowChips(option({}))).toEqual([]);
  });

  it('напис дії: прохання лише в режимі CONFIRM, скасування — «Застосувати»', () => {
    expect(actionLabel(option({}), 'CONFIRM')).toBe('Надіслати прохання');
    expect(actionLabel(option({}), 'AUTO')).toBe('Призначити');
    // режим NOTIFY (трек A) і ще не завантажені налаштування — теж «Призначити»
    expect(actionLabel(option({}), 'NOTIFY')).toBe('Призначити');
    expect(actionLabel(option({}), null)).toBe('Призначити');
    expect(actionLabel(option({ kind: 'CANCEL', teacher: null }), 'CONFIRM')).toBe('Застосувати');
    // прохання до викладача не дійде: диспетчер лише пропонує, а домовляється сам
    expect(actionLabel(option({}), 'CONFIRM', true)).toBe('Запропонувати');
    expect(actionLabel(option({}), 'NOTIFY', true)).toBe('Призначити');
    expect(planActionLabel(3, 'CONFIRM')).toBe('Запропонувати всі (3)');
    expect(planActionLabel(2, 'AUTO')).toBe('Призначити всі (2)');
  });

  it('напис дії на минулу пару: core підтверджує одразу, тож «Призначити», а не «Надіслати прохання»', () => {
    expect(actionLabel(option({}), lessonApprovalMode('CONFIRM', true))).toBe('Призначити');
    expect(actionLabel(option({}), lessonApprovalMode('CONFIRM', false))).toBe('Надіслати прохання');
    expect(lessonApprovalMode('NOTIFY', true)).toBe('NOTIFY');
    expect(lessonApprovalMode(null, true)).toBeNull();
  });

  it('заголовок: минула пара, рівноцінні варіанти або нічого, коли є рекомендація', () => {
    const recommended = [option({ recommended: true }), option({ title: 'Б' })];
    expect(optionsHeading(recommended, false)).toBeNull();
    expect(optionsHeading([option({}), option({ title: 'Б' })], false)).toBe('Рівноцінні варіанти — оберіть самі');
    expect(optionsHeading([option({})], false)).toBeNull();
    expect(optionsHeading(recommended, true)).toBe('Заняття вже минуло — позначте, що було насправді.');
  });

  it('порожній пул групи — коли немає ні іншої дисципліни, ні обʼєднання', () => {
    expect(poolIsEmpty([option({ kind: 'SWAP' }), option({ kind: 'CANCEL', teacher: null })])).toBe(true);
    expect(poolIsEmpty([option({ kind: 'MERGE_SUBGROUPS' })])).toBe(false);
    expect(poolIsEmpty([option({})])).toBe(false);
  });

  it('назва обʼєднання — лише дія, решта — назва сервера', () => {
    const mozharovska = { id: 't', shortName: 'Можаровська', displayName: 'Можаровська' };
    expect(optionTitle(option({ kind: 'MERGE_SUBGROUPS', title: "Об'єднати підгрупи: Ін.мова — Можаровська", teacher: mozharovska }))).toBe('Обʼєднати підгрупи');
    expect(optionTitle(option({ title: 'ІКТ — Прокопчук' }))).toBe('ІКТ — Прокопчук');
    // без викладача (сервер не передав) — назва сервера як є, нічого не вигадуємо
    expect(optionTitle(option({ kind: 'MERGE_SUBGROUPS', title: "Об'єднати підгрупи: Ін.мова — ?", teacher: null }))).toBe("Об'єднати підгрупи: Ін.мова — ?");
  });

  it('хто й де — зі структурних полів: викладач і аудиторія обʼєднання, аудиторія іншої дисципліни, без аудиторії — що відомо', () => {
    const kharchenko = { id: 't-h', shortName: 'Харченко О.А.', displayName: 'Харченко О.А.' };
    const room16 = { id: 'r-16', name: '16', type: 'CLASSROOM' as const };
    const merge = option({ kind: 'MERGE_SUBGROUPS', title: 'x', teacher: kharchenko, suggestedRoom: room16 });
    expect(optionFacts(merge)).toEqual([
      { kind: 'teacher', text: `Харченко О.${NB}А.` },
      { kind: 'room', text: 'ауд. 16' },
    ]);
    expect(optionFacts({ ...merge, suggestedRoom: null })).toEqual([{ kind: 'teacher', text: `Харченко О.${NB}А.` }]);
    expect(optionFacts(option({ suggestedRoom: room16 }))).toEqual([{ kind: 'room', text: 'ауд. 16' }]);
    expect(optionFacts(option({ suggestedRoom: null }))).toEqual([]);
    // скасування: ні викладача, ні аудиторії
    expect(optionFacts(option({ kind: 'CANCEL', teacher: null }))).toEqual([]);
    // однаковий короткий підпис різних людей розводить довідник імен, а не модель
    const byId = (teacher: { id?: string; shortName: string }) => (teacher.id === 't-h' ? 'Харченко О. А.' : teacher.shortName);
    expect(optionLabel(merge, byId)).toBe('Обʼєднати підгрупи — Харченко О. А.');
    expect(optionLabel(option({ title: 'ІКТ — Прокопчук' }), byId)).toBe('ІКТ — Прокопчук');
  });

  it('перестановка називає викладача пари, яку переставляють: прохання піде йому; аудиторії сервер не пропонує', () => {
    const kharchenko = { id: 't-h', shortName: 'Харченко О.А.', displayName: 'Харченко О.А.' };
    const swap = option({
      kind: 'SWAP',
      title: 'Переставити 5 пару (Матем.) на 2',
      swapLesson: { ...lesson, id: 'lesson-5', pair: 5, teacher: kharchenko },
      suggestedRoom: { id: 'r-16', name: '16', type: 'CLASSROOM' },
    });
    expect(optionFacts(swap)).toEqual([{ kind: 'teacher', text: `Харченко О.${NB}А.` }]);
    expect(optionLabel(swap)).toMatch(/ — Харченко О\.\sА\.$/);
  });

  it('причини: дві в рядку, решта — «Чому цей варіант»; причина обʼєднання лише там', () => {
    expect(optionReasons(option({ reasons: ['р1', 'р2', 'р3'] }))).toEqual({ inline: ['р1', 'р2'], why: ['р3'] });
    expect(optionReasons(option({ reasons: ['р1'] }))).toEqual({ inline: ['р1'], why: [] });
    const merge = option({
      kind: 'MERGE_SUBGROUPS',
      title: 'x',
      teacher: { id: 't', shortName: 'Можаровська', displayName: 'Можаровська' },
      reasons: ['Можаровська уже веде Ін.мова для 2 підгрупи — візьме обидві'],
    });
    expect(optionReasons(merge)).toEqual({ inline: [], why: ['Можаровська уже веде Ін.мова для 2 підгрупи — візьме обидві'] });
  });

  it('ключ варіанта стабільний і не залежить від позиції', () => {
    expect(optionKey(option({ score: 100 }))).toBe(optionKey(option({ score: 50 })));
    expect(optionKey(option({}))).not.toBe(optionKey(option({ kind: 'CANCEL', teacher: null })));
  });
});

describe('стрічка подій', () => {
  const change: ChangeDto = {
    id: 'c-1',
    kind: 'REPLACE_TEACHER',
    status: 'CONFIRMED',
    date: '2026-11-09',
    pairFrom: 2,
    pairTo: 2,
    group: { id: 'g', code: '1КІ2', course: 1 },
    subgroup: 1,
    original: { discipline: lesson.discipline, teacher: lesson.teacher, room: lesson.room },
    new: { discipline: lesson.discipline, teacher: { id: 't', shortName: 'Михальчук', displayName: 'Михальчук' }, room: lesson.room },
    reasonCode: 'ABSENT',
    reasonText: null,
    absenceId: null,
    confirmDeadline: null,
    respondedAt: '2026-11-09T05:15:00Z',
    orderId: null,
    approvalMode: 'CONFIRM',
    originalLessonId: lesson.id,
    swapLessonId: null,
    swapFromPair: null,
    printedReason: 'Відп.',
    responseComment: null,
    remindedAt: null,
    createdBy: 'admin',
    createdAt: '2026-11-09T05:00:00Z',
    version: 2,
    history: [
      { at: '2026-11-09T05:00:00Z', actor: 'admin', from: null, to: 'PENDING_CONFIRMATION', comment: null },
      { at: '2026-11-09T05:15:00Z', actor: 'Михальчук', from: 'PENDING_CONFIRMATION', to: 'CONFIRMED', comment: null },
    ],
  };
  const absence: AbsenceDto = {
    id: 'a-1',
    teacher: lesson.teacher as AbsenceDto['teacher'],
    dateFrom: '2026-11-09',
    dateTo: '2026-11-11',
    pairs: null,
    reasonCategory: 'SICK_LEAVE',
    comment: null,
    source: 'BOT',
    status: 'ACTIVE',
    createdBy: 'telegram-bot',
    createdAt: '2026-11-09T04:30:00Z',
    version: 0,
  };
  const order: OrderSummaryDto = { id: 'o-36', number: 36, date: '2026-11-09', kind: 'ORDER', status: 'PUBLISHED', itemCount: 3, publishedAt: '2026-11-09T05:30:00Z', imported: false, correctedAt: null };

  it('NOTIFY: призначення, підтвердження викладача і заперечення після розпорядження', () => {
    const notice: ChangeDto = {
      ...change,
      id: 'c-2',
      status: 'APPLIED',
      approvalMode: 'NOTIFY',
      teacherAnswer: 'DECLINE',
      history: [
        { at: '2026-11-09T05:00:00Z', actor: 'admin', from: null, to: 'CONFIRMED', comment: null },
        { at: '2026-11-09T05:10:00Z', actor: 'Михальчук', from: 'CONFIRMED', to: 'CONFIRMED', comment: null },
        { at: '2026-11-09T05:20:00Z', actor: 'admin', from: 'CONFIRMED', to: 'APPLIED', comment: null },
        { at: '2026-11-09T05:40:00Z', actor: 'Михальчук', from: 'APPLIED', to: 'APPLIED', comment: null },
      ],
    };
    expect(buildFeed([notice], [], [], '2026-11-09').map((f) => [f.kind, f.text.replaceAll(NB, ' ')])).toEqual([
      ['declined', 'Не може, потрібне виправлення: Михальчук — 1КІ2 (1 п/г), 2 пара (Ін.мова)'],
      ['confirmed', 'Підтверджено викладачем: Михальчук — 1КІ2 (1 п/г), 2 пара (Ін.мова)'],
      ['confirmed', 'Призначено: Михальчук — 1КІ2 (1 п/г), 2 пара (Ін.мова)'],
    ]);
    // відповів уже після розпорядження: статус той самий, але це згода, а не заперечення
    const agreed: ChangeDto = { ...notice, teacherAnswer: 'CONFIRM', history: notice.history.slice(3) };
    expect(buildFeed([agreed], [], [], '2026-11-09').map((f) => f.kind)).toEqual(['confirmed']);
  });

  it('поруч із новим викладачем — його дисципліна, а без викладача — та, що стояла в розкладі', () => {
    const own = { id: 'd-new', name: 'Фінансовий аналіз', shortName: 'ФіА', color: null } as unknown as ChangeDto['new']['discipline'];
    const other = (patch: Partial<ChangeDto>): ChangeDto => ({ ...change, kind: 'REPLACE_DISCIPLINE', new: { ...change.new, discipline: own }, ...patch });
    const texts = (item: ChangeDto) => buildFeed([item], [], [], '2026-11-09').map((f) => f.text.replaceAll(NB, ' '));
    expect(texts(other({}))).toEqual([
      'Підтверджено викладачем: Михальчук — 1КІ2 (1 п/г), 2 пара (ФіА)',
      'Прохання підтвердити: Михальчук — 1КІ2 (1 п/г), 2 пара (ФіА)',
    ]);
    const at = '2026-11-09T06:00:00Z';
    expect(texts(other({ approvalMode: 'NOTIFY', history: [{ at, actor: 'admin', from: null, to: 'CONFIRMED' }] }))).toEqual([
      'Призначено: Михальчук — 1КІ2 (1 п/г), 2 пара (ФіА)',
    ]);
    expect(texts(other({ history: [{ at, actor: 'admin', from: 'CONFIRMED', to: 'CANCELLED' }] }))).toEqual(['Рішення скасовано: 1КІ2 (1 п/г), 2 пара (Ін.мова)']);
  });

  it('вичитана пара — своїми словами, а не просто «Підтверджено»', () => {
    const finished: ChangeDto = {
      ...change,
      kind: 'DISCIPLINE_FINISHED',
      subgroup: 0,
      original: { ...change.original, teacher: { id: 't-own', shortName: 'Місецький', displayName: 'Місецький' } },
      new: { discipline: null, teacher: null, room: null },
      history: [{ at: '2026-11-09T05:00:00Z', actor: 'admin', from: null, to: 'CONFIRMED', comment: null }],
    };
    expect(buildFeed([finished], [], [], '2026-11-09').map((f) => f.text.replaceAll(NB, ' '))).toEqual(['Вичитано: Місецький — 1КІ2, 2 пара (Ін.мова)']);
  });

  it('рішення для обох підгруп: підгрупи обраної пари не називаємо', () => {
    const merged = buildFeed([{ ...change, kind: 'MERGE_SUBGROUPS' }], [], [], '2026-11-09');
    for (const { text } of merged) expect(text).toContain(`1КІ2, 2${NB}пара`);
  });

  it('скасоване рішення і закрита відмова — різні події: друга не читається як скасування чинної заміни', () => {
    const ended = (from: ChangeDto['status']): ChangeDto => ({
      ...change,
      status: 'CANCELLED',
      history: [{ at: '2026-11-09T06:00:00Z', actor: 'admin', from, to: 'CANCELLED', comment: null }],
    });
    const text = (from: ChangeDto['status']) => buildFeed([ended(from)], [], [], '2026-11-09').map((f) => f.text);
    expect(text('CONFIRMED')).toEqual([`Рішення скасовано: 1КІ2 (1 п/г), 2${NB}пара${NB}(Ін.мова)`]);
    expect(text('DECLINED')).toEqual([`Відмову закрито: Михальчук — 1КІ2 (1 п/г), 2${NB}пара${NB}(Ін.мова)`]);
  });

  it('NOTIFY: стан пари, відповідь викладача і живий тост', () => {
    const absenceRef = { id: 'a', teacher: lesson.teacher } as AbsenceDto;
    const item = (status: ChangeDto['status']): AffectedLesson =>
      ({ date: '2026-11-09', lesson, decision: { changeId: 'c-3', status, kind: 'REPLACE_TEACHER' }, asSubstitute: false });
    const notice = (patch: Partial<ChangeDto>): ChangeDto => ({ ...change, id: 'c-3', approvalMode: 'NOTIFY', teacherAnswer: null, ...patch });

    const objected = notice({ status: 'APPLIED', teacherAnswer: 'DECLINE' });
    expect(toEntries(absenceRef, [item('APPLIED')], new Map([['c-3', objected]]))[0]?.state).toBe('objected');
    expect(toEntries(absenceRef, [item('APPLIED')], new Map([['c-3', notice({ status: 'APPLIED' })]]))[0]?.state).toBe('applied');
    expect(isObjection(objected)).toBe(true);
    expect(LESSON_STATE.objected.needsAction).toBe(true);
    expect(matchesFilter('objected', 'action')).toBe(true);
    expect(matchesFilter('objected', 'declined')).toBe(true);
    expect(matchesFilter('objected', 'done')).toBe(false);

    expect(noticeAnswer(notice({ status: 'CONFIRMED' }))).toBe('waiting');
    expect(noticeAnswer(notice({ status: 'CONFIRMED', teacherAnswer: 'CONFIRM' }))).toBe('ok');
    expect(noticeAnswer(notice({ status: 'DECLINED', teacherAnswer: 'DECLINE' }))).toBe('cannot');
    expect(noticeAnswer({ ...change, approvalMode: 'CONFIRM' })).toBeNull();

    expect(teacherAnswered('PENDING_CONFIRMATION', 'CONFIRMED', 'CONFIRM')).toBe(true);
    expect(teacherAnswered('CONFIRMED', 'CONFIRMED', 'CONFIRM')).toBe(false);
    expect(teacherAnswered('CONFIRMED', 'DECLINED', 'NOTIFY')).toBe(true);
    expect(teacherAnswered('APPLIED', 'APPLIED', 'NOTIFY')).toBe(true);
    expect(teacherAnswered(null, 'CONFIRMED', 'NOTIFY')).toBe(false);
  });

  it('кілька пар однієї зміни — проміжком і в стрічці, і в тості', () => {
    const block: ChangeDto = { ...change, id: 'c-block', kind: 'ADDITIONAL', pairFrom: 3, pairTo: 4 };
    for (const { text } of buildFeed([block], [], [], '2026-11-09')) expect(text).toContain('1КІ2 (1 п/г), 3–4\u00a0пари');
    // згоду на прохання і на призначену заміну названо однаково
    expect(answerToast({ ...block, approvalMode: 'NOTIFY', teacherAnswer: 'CONFIRM' }, 'Михальчук О.').text).toMatch(/^Заміну підтверджено: Михальчук О\./);
    expect(answerToast({ ...block, teacherAnswer: 'CONFIRM' }, 'Михальчук О.').text).toContain('1КІ2 (1 п/г), 3–4\u00a0пари');
  });

  it('зміна без нового викладача (аудиторія) називає того, хто веде пару, а не «викладач»', () => {
    const roomChange: ChangeDto = {
      ...change,
      id: 'c-room',
      kind: 'ROOM_CHANGE',
      status: 'CONFIRMED',
      original: { ...change.original, teacher: { id: 't-own', shortName: 'Кренцін', displayName: 'Кренцін' } },
      new: { ...change.new, teacher: null },
      history: [{ at: '2026-11-09T05:00:00Z', actor: 'admin', from: null, to: 'CONFIRMED', comment: null }],
    };
    expect(buildFeed([roomChange], [], [], '2026-11-09').map((f) => f.text)).toEqual(['Інша аудиторія: Кренцін — 1КІ2 (1 п/г), 2 пара (Ін.мова)']);
    const nobody: ChangeDto = {
      ...roomChange,
      original: { ...roomChange.original, teacher: null },
    };
    expect(buildFeed([nobody], [], [], '2026-11-09').map((f) => f.text)).toEqual(['Інша аудиторія: 1КІ2 (1 п/г), 2 пара (Ін.мова)']);
  });

  it('кожна подія веде саме до свого запису: пара зміни з її датою, відсутність, документ', () => {
    // зміна на іншу дату (подія вчора ввечері про завтрашню пару) — дата заняття, а не дата панелі
    const tomorrow: ChangeDto = { ...change, id: 'c-tomorrow', date: '2026-11-10', originalLessonId: 'lesson-7' };
    const feed = buildFeed([change, tomorrow], [absence], [order], '2026-11-09');
    const hrefOf = (id: string) => feed.find((f) => f.id === id)?.href;
    expect(hrefOf('change:c-1:0')).toBe('/admin/changes?date=2026-11-09&lesson=lesson-1&change=c-1');
    // усі події однієї зміни (прохання, відповідь) — до тієї самої пари
    expect(hrefOf('change:c-1:1')).toBe(hrefOf('change:c-1:0'));
    expect(hrefOf('change:c-tomorrow:0')).toBe('/admin/changes?date=2026-11-10&lesson=lesson-7&change=c-tomorrow');
    expect(hrefOf('absence:a-1')).toBe('/admin/changes?date=2026-11-09&absence=a-1');
    expect(hrefOf('order:o-36')).toBe('/admin/orders?date=2026-11-09&order=o-36');
  });

  it('зміна без вихідної пари (додаткова пара) веде за id зміни, без вигаданої пари', () => {
    expect(changeHref({ id: 'c-add', date: '2026-11-09', originalLessonId: null })).toBe('/admin/changes?date=2026-11-09&change=c-add');
    expect(orderHref({ id: 'o 1', date: '2026-11-09' })).toBe('/admin/orders?date=2026-11-09&order=o+1');
  });

  it('виправлене розпорядження — ще й подія виправлення; не виправлене чи старіший сервер — лише публікація', () => {
    const texts = (patch: Partial<OrderSummaryDto>) => buildFeed([], [], [{ ...order, ...patch }], '2026-11-09').map((f) => [f.at, f.text]);
    const published = ['2026-11-09T05:30:00Z', 'Розпорядження №36 опубліковано'];
    expect(texts({ correctedAt: '2026-11-09T07:25:00Z' })).toEqual([['2026-11-09T07:25:00Z', 'Виправлення розпорядження №36 опубліковано'], published]);
    expect(texts({ correctedAt: null })).toEqual([published]);
    expect(texts({ correctedAt: undefined })).toEqual([published]);
    expect(texts({ kind: 'AMENDMENT', correctedAt: '2026-11-09T07:25:00Z' })[0]?.[1]).toBe('Виправлення доповнення №36 опубліковано');
    const [corrected] = buildFeed([], [], [{ ...order, correctedAt: '2026-11-09T07:25:00Z' }], '2026-11-09');
    expect(corrected).toMatchObject({ kind: 'order', sourceId: 'o-36', href: '/admin/orders?date=2026-11-09&order=o-36' });
  });

  it('найновіші події першими, відповідь самого викладача названо прямо', () => {
    const feed = buildFeed([change], [absence], [order], '2026-11-09');
    expect(feed.map((f) => f.kind)).toEqual(['order', 'confirmed', 'request', 'absence']);
    expect(feed[1]?.text).toBe('Підтверджено викладачем: Михальчук — 1КІ2 (1 п/г), 2 пара (Ін.мова)');
    expect(feed[3]?.text).toBe('Відсутність: Крисак Л. В. (через Telegram-бота)');
    expect(feed[0]).toMatchObject({
      sourceId: 'o-36',
      text: 'Розпорядження №36 опубліковано',
    });
  });
});

describe('рішення, з яким пари нікому провести', () => {
  const own = lesson.teacher as TeacherRef;
  const other: TeacherRef = { ...own, id: 't-other' };
  const absent = { id: 'a-own', teacher: own } as AbsenceDto;
  const decided = (kind: ChangeDto['kind'], patch: Partial<ChangeDto> = {}, asSubstitute = false) => {
    const status = patch.status ?? 'CONFIRMED';
    const item: AffectedLesson = { date: '2026-11-09', lesson, decision: { changeId: 'c-9', status, kind }, asSubstitute };
    const made = { id: 'c-9', kind, status, originalLessonId: lesson.id, new: { teacher: other }, secondSubgroup: null, ...patch } as ChangeDto;
    return toEntries(absent, [item], new Map([[made.id, made]]))[0]!;
  };

  it('змінено лише аудиторію: пара й далі без викладача й потребує рішення', () => {
    for (const status of ['DRAFT', 'PENDING_CONFIRMATION', 'CONFIRMED'] as const) {
      expect(decided('ROOM_CHANGE', { status, new: { teacher: null } as ChangeDto['new'] }).state).toBe('teacherKept');
    }
    expect(LESSON_STATE.teacherKept.needsAction).toBe(true);
    expect(matchesFilter('teacherKept', 'action')).toBe(true);
    // іншого рішення core не прийме, доки це відкрите
    expect(isOpen('teacherKept')).toBe(false);
    // відхилене чи скасоване — звичний шлях; для замінника це все одно «замінник відсутній»
    expect(decided('ROOM_CHANGE', { status: 'CANCELLED' }).state).toBe('uncovered');
    expect(decided('ROOM_CHANGE', { status: 'DECLINED' }).state).toBe('declined');
  });

  it('іншу дисципліну чи підгрупу поділу призначено самому відсутньому — теж', () => {
    expect(decided('REPLACE_DISCIPLINE', { new: { teacher: own } as ChangeDto['new'] }).state).toBe('teacherKept');
    expect(decided('REPLACE_DISCIPLINE', { secondSubgroup: { teacher: own } as ChangeDto['secondSubgroup'] }).state).toBe('teacherKept');
    expect(decided('REPLACE_TEACHER').state).toBe('confirmed');
    expect(decided('CANCEL', { new: { teacher: null } as ChangeDto['new'] }).state).toBe('cancelled');
  });

  it('assignedTeacherAbsent: замінник відсутній і в списку свого викладача; без прапорця — як було', () => {
    expect(decided('REPLACE_TEACHER', { assignedTeacherAbsent: true }).state).toBe('substituteAbsent');
    expect(decided('REPLACE_TEACHER', { assignedTeacherAbsent: true, status: 'PENDING_CONFIRMATION' }).state).toBe('substituteAbsent');
    expect(decided('REPLACE_TEACHER', { assignedTeacherAbsent: false }).state).toBe('confirmed');
    expect(decided('REPLACE_TEACHER').state).toBe('confirmed');
  });

  it('пара у двох відсутніх рахується раз, рядком замінника, за будь-якого порядку', () => {
    const mine = decided('REPLACE_TEACHER', { assignedTeacherAbsent: true });
    const theirs = { ...decided('REPLACE_TEACHER', {}, true), absence: { id: 'a-sub', teacher: other } as AbsenceDto };
    expect(distinctLessons([mine, theirs])).toEqual([theirs]);
    expect(distinctLessons([theirs, mine])).toEqual([theirs]);
    // та сама щотижнева пара в інший день — інша пара
    const nextWeek = { ...mine, item: { ...mine.item, date: '2026-11-16' } };
    expect(distinctLessons([mine, nextWeek])).toHaveLength(2);
  });
});

describe('зміни без викладача поза списком пар', () => {
  const teacher = { ...(lesson.teacher as TeacherRef), id: 't-extra' };
  const extra = (patch: Partial<ChangeDto> = {}) =>
    ({ id: 'c-extra', date: '2026-11-09', pairFrom: 6, pairTo: 7, originalLessonId: null, new: { teacher }, assignedTeacherAbsent: true, ...patch }) as ChangeDto;
  const absent = (patch: Partial<AbsenceDto> = {}) => ({ id: 'a-x', teacher, dateFrom: '2026-11-09', dateTo: '2026-11-09', pairs: null, ...patch }) as AbsenceDto;

  it('лише ті, про які каже сервер і яких немає серед пар: одну проблему двічі не рахуємо', () => {
    const [entry] = toEntries(absent(), [{ date: '2026-11-09', lesson, decision: { changeId: 'c-listed', status: 'CONFIRMED', kind: 'REPLACE_TEACHER' }, asSubstitute: true }], new Map());
    const all = [extra(), extra({ id: 'c-listed' }), extra({ id: 'c-fine', assignedTeacherAbsent: false }), extra({ id: 'c-old', assignedTeacherAbsent: undefined })];
    expect(strandedChanges([entry!], all).map((c) => c.id)).toEqual(['c-extra']);
  });

  it('кожна пара такої зміни — ще одна невирішена', () => {
    expect(tallyWith([], [extra()])).toEqual({ done: 0, waiting: 0, open: 2, total: 2 });
  });

  it('належить відсутності, що зачіпає хоч одну її пару', () => {
    const is = (absence: AbsenceDto, change = extra()) => strandedOf(absence, [change]).length === 1;
    expect(is(absent())).toBe(true);
    expect(is(absent({ pairs: [7] }))).toBe(true);
    expect(is(absent({ pairs: [5] }))).toBe(false);
    expect(is(absent({ dateFrom: '2026-11-10', dateTo: '2026-11-10' }))).toBe(false);
    expect(is(absent({ teacher: { ...teacher, id: 't-other' } }))).toBe(false);
    expect(is(absent(), extra({ new: { teacher: null } as ChangeDto['new'], secondSubgroup: { teacher } as ChangeDto['secondSubgroup'] }))).toBe(true);
  });
});

describe('відмови поза парами відсутніх', () => {
  const at = (minute: number) => `2026-11-09T08:${String(minute).padStart(2, '0')}:00Z`;
  const refusal = (patch: Partial<ChangeDto> = {}): ChangeDto =>
    ({
      id: 'c-refused',
      kind: 'ADDITIONAL',
      status: 'DECLINED',
      date: '2026-11-09',
      pairFrom: 6,
      pairTo: 7,
      group: { id: 'g-1m', code: '1М', course: 1 },
      subgroup: 0,
      originalLessonId: null,
      createdAt: at(10),
      ...patch,
    }) as ChangeDto;

  it('додаткова пара з відмовою — невирішена, доки її не прибрали чи не поставили нову на те саме місце', () => {
    const refused = refusal();
    expect(refusedChanges([], [refused], []).map((c) => c.id)).toEqual(['c-refused']);
    expect(tallyWith([], refusedChanges([], [refused], []))).toEqual({ done: 0, waiting: 0, open: 2, total: 2 });
    const other = (patch: Partial<ChangeDto>) => refusal({ id: 'c-next', status: 'CONFIRMED', createdAt: at(20), ...patch });
    expect(refusedChanges([], [refused, other({})], [])).toEqual([]);
    // інша група, інша пара, скасована чи раніша зміна місця не займає
    for (const patch of [{ group: { id: 'g-2', code: '2М', course: 2 } }, { pairFrom: 5 }, { status: 'CANCELLED' }, { createdAt: at(5) }] as const) {
      expect(refusedChanges([], [refused, other(patch as Partial<ChangeDto>)], []).map((c) => c.id)).toEqual(['c-refused']);
    }
  });

  it('пара розкладу: чинне рішення закриває відмову незалежно від віку, а з двох відмов чекає лише новіша', () => {
    const first = refusal({ id: 'c-1', kind: 'REPLACE_TEACHER', originalLessonId: 'l-1' });
    const second = refusal({ id: 'c-2', kind: 'REPLACE_TEACHER', originalLessonId: 'l-1', createdAt: at(20) });
    expect(refusedChanges([], [first, second], []).map((c) => c.id)).toEqual(['c-2']);
    // першого попросили ще раз: рішення пари — він, хоч його зміна й старіша
    expect(refusalSettledBy(second, { ...first, status: 'PENDING_CONFIRMATION' })).toBe(true);
    expect(refusalSettledBy(second, refusal({ id: 'c-3', status: 'CONFIRMED', originalLessonId: 'l-2' }))).toBe(false);
  });

  it('відмову, яку вже видно серед пар відсутнього, вдруге не рахуємо', () => {
    const absence = { id: 'a-x', teacher: lesson.teacher, dateFrom: '2026-11-09', dateTo: '2026-11-09', pairs: null } as AbsenceDto;
    const [entry] = toEntries(absence, [{ date: '2026-11-09', lesson, decision: { changeId: 'c-listed', status: 'DECLINED', kind: 'REPLACE_DISCIPLINE' }, asSubstitute: false }], new Map());
    expect(refusedChanges([entry!], [refusal({ id: 'c-listed', originalLessonId: 'lesson-1' })], [])).toEqual([]);
  });
});

describe('обраний варіант і смуги', () => {
  const opt = (patch: Partial<ChangeOption>): ChangeOption =>
    ({ kind: 'REPLACE_DISCIPLINE', score: 0, title: 't', reasons: [], warnings: [], teacher: null, discipline: null, room: null, swapLesson: null, date: null, pair: null, band: 'CLEAN', recommended: false, suggestedRoom: null, ...patch });

  it('без явного вибору обрано рекомендований перший; без рекомендації — нічого', () => {
    const best = opt({ title: 'a', teacher: { id: 't1', shortName: 'А' } as never, recommended: true });
    const other = opt({ kind: 'CANCEL', title: 'b' });
    expect(effectiveOptionKey([best, other], null)).toBe(optionKey(best));
    expect(effectiveOptionKey([best, other], optionKey(other))).toBe(optionKey(other));
    expect(effectiveOptionKey([{ ...best, recommended: false }, other], null)).toBeNull();
    // обраного вже немає в списку — іншим варіантом його не підміняємо, навіть рекомендованим
    expect(effectiveOptionKey([other], 'зник')).toBeNull();
    expect(effectiveOptionKey([best, other], 'зник')).toBeNull();
  });

  it('смуги сервера — реченнями, без номерів', () => {
    expect(bandHeading('CLEAN')).toBe('Теж підходить');
    expect(bandHeading('EASY_CANCEL')).toBe('Теж підходить');
    expect(bandHeading('CAUTION')).toBe('З нюансами');
    expect(bandHeading('LAST')).toBe('Крайній випадок');
  });
});

describe('підписи', () => {
  it('пари: увесь день, одна, проміжок, кілька', () => {
    expect(pairsText(null)).toBe('увесь день');
    expect(pairsText([5])).toBe('5 пара');
    expect(pairsText([8, 7])).toBe('7–8 пари');
    expect(pairsText([1, 3, 4])).toBe('1, 3–4 пари');
  });
});

describe('стан викладача в ручному виборі', () => {
  it('вільний — з його іншими парами цього дня, якщо core їх надіслав; старіший core — просто «Вільний(а)»', () => {
    expect(availabilityLabel({ status: 'FREE', detail: 'Цього дня має 2-гу пару' })).toBe('Вільний(а). Цього дня має 2-гу пару');
    expect(availabilityLabel({ status: 'FREE', detail: null })).toBe('Вільний(а)');
    expect(availabilityLabel({ status: 'BUSY', detail: '3 пара, 4КІ2' })).toBe('Зайнятий(а): 3 пара, 4КІ2');
  });
});

describe('прострочені прохання поза рядками панелі', () => {
  const NOW_10_05 = new Date('2026-11-09T08:05:00Z');
  const pending = (id: string, deadline: string | null, patch: Partial<ChangeDto> = {}) =>
    ({ id, date: '2026-11-09', status: 'PENDING_CONFIRMATION', confirmDeadline: deadline, ...patch }) as ChangeDto;

  it('рахує лише прострочені прохання цієї дати й ті з них, яких немає серед показаних рядків', () => {
    const changes = [
      pending('shown', '2026-11-09T07:45:00Z'),
      pending('standalone', '2026-11-09T08:00:00Z'),
      pending('not-yet', '2026-11-09T09:00:00Z'),
      pending('no-deadline', null),
      pending('other-day', '2026-11-08T08:00:00Z', { date: '2026-11-08' }),
      pending('confirmed', '2026-11-09T07:00:00Z', { status: 'CONFIRMED' }),
    ];
    expect(overdueOutside(changes, '2026-11-09', new Set(['shown']), NOW_10_05)).toEqual({ overdue: 2, outside: 1 });
    expect(overdueOutside(changes, '2026-11-09', new Set(['shown', 'standalone']), NOW_10_05)).toEqual({ overdue: 2, outside: 0 });
    expect(overdueOutside([], '2026-11-09', new Set(), NOW_10_05)).toEqual({ overdue: 0, outside: 0 });
  });
});
