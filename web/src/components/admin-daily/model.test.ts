// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { AffectedLesson, ChangeOption } from '@/api/admin-daily';
import type { AbsenceDto, ChangeDto, OrderSummaryDto } from '@/api/types';
import { pairsText } from './format';
import {
  actionLabel,
  availabilityLabel,
  bandHeading,
  buildFeed,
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
  optionTitle,
  pendingInfo,
  pendingNeedsAttention,
  planActionLabel,
  poolIsEmpty,
  reasonForOption,
  requestForOption,
  rowChips,
  tallyEntries,
  teacherAnswered,
  toEntries,
} from './model';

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
    expect(planActionLabel(3, 'CONFIRM')).toBe('Надіслати всі (3)');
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

  it('назва обʼєднання — дія викладача, решта — назва сервера', () => {
    expect(optionTitle(option({ kind: 'MERGE_SUBGROUPS', title: "Об'єднати підгрупи: Ін.мова — Можаровська", teacher: { id: 't', shortName: 'Можаровська', displayName: 'Можаровська' } }))).toBe(
      'Обʼєднати підгрупи — Можаровська веде обидві',
    );
    expect(optionTitle(option({ title: 'ІКТ — Прокопчук' }))).toBe('ІКТ — Прокопчук');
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
  const order: OrderSummaryDto = { id: 'o-36', number: 36, date: '2026-11-09', kind: 'ORDER', status: 'PUBLISHED', itemCount: 3, publishedAt: '2026-11-09T05:30:00Z', imported: false };

  it('NOTIFY: призначення, «Добре» і заперечення після розпорядження', () => {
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
    expect(buildFeed([notice], [], [], '2026-11-09').map((f) => [f.kind, f.text])).toEqual([
      ['declined', 'Не може, потрібне доповнення: Михальчук — 1КІ2, 2 пара (Ін.мова)'],
      ['confirmed', '«Добре»: Михальчук — 1КІ2, 2 пара (Ін.мова)'],
      ['confirmed', 'Призначено: Михальчук — 1КІ2, 2 пара (Ін.мова)'],
    ]);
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
    expect(buildFeed([roomChange], [], [], '2026-11-09').map((f) => f.text)).toEqual(['Підтверджено: Кренцін — 1КІ2, 2 пара (Ін.мова)']);
    const nobody: ChangeDto = {
      ...roomChange,
      original: { ...roomChange.original, teacher: null },
    };
    expect(buildFeed([nobody], [], [], '2026-11-09').map((f) => f.text)).toEqual(['Підтверджено: 1КІ2, 2 пара (Ін.мова)']);
  });

  it('найновіші події першими, відповідь самого викладача названо прямо', () => {
    const feed = buildFeed([change], [absence], [order], '2026-11-09');
    expect(feed.map((f) => f.kind)).toEqual(['order', 'confirmed', 'request', 'absence']);
    expect(feed[1]?.text).toBe('Підтверджено викладачем: Михальчук — 1КІ2, 2 пара (Ін.мова)');
    expect(feed[3]?.text).toBe('Відсутність: Крисак Л. В. (через Telegram-бота)');
    expect(feed[0]).toMatchObject({
      sourceId: 'o-36',
      text: 'Розпорядження №36 опубліковано',
    });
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
    // вибір від іншої пари (ключа немає в списку) не діє
    expect(effectiveOptionKey([other], 'зник')).toBeNull();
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
