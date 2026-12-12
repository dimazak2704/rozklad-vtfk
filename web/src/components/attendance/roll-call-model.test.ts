import { describe, expect, it } from 'vitest';
import type { NowLessonDto, NowPairDto, NowStudentDto, TodayPairDto } from '@/api/attendance';
import type { GradebookMarkDto } from '@/api/types';
import type { QueuedOp } from '@/lib/offline';
import {
  absentRows,
  buildRows,
  groupsLine,
  isWritableNow,
  nextTapValue,
  opsOfPair,
  pairTimeSentence,
  pairToMark,
  pluralMarks,
  serverNowOf,
  syncHint,
  syncSentence,
  syncStatus,
  tapCycle,
} from './roll-call-model';

const mark = (code: string, extra: Partial<GradebookMarkDto> = {}): GradebookMarkDto => ({
  id: `mark-${code}`,
  scope: 'COLLEGE',
  code,
  meaning: code,
  absence: code === 'н',
  absenceHours: null,
  averageMode: 'IGNORE',
  numericValue: null,
  colorToken: 'danger',
  builtin: true,
  active: true,
  position: 0,
  version: 0,
  ...extra,
});
const MARKS = [mark('н'), mark('в', { absence: false, colorToken: 'change' }), mark('зв', { absence: true })];

const target = (columnId: string, extra: Partial<NowLessonDto> = {}): NowLessonDto => ({
  gradebookId: `gb-${columnId}`,
  columnId,
  group: { id: 'g1', code: '4КІ1' } as NowLessonDto['group'],
  discipline: { id: 'd1', name: 'Сучасні технології проєктування', shortName: 'СТП' } as NowLessonDto['discipline'],
  subgroupNumber: 0,
  role: 'OWNER',
  lessonKind: null,
  online: false,
  topic: null,
  revision: 3,
  columnVersion: 0,
  entryCount: 0,
  writable: true,
  readOnlyReason: null,
  ...extra,
});

const student = (id: string, columnId: string, markCode: string | null = null, position = 1): NowStudentDto => ({
  student: { id, lastName: 'Студент', firstName: id, middleName: null, fullName: `Студент ${id}`, shortName: `Студент ${id[0]}.` },
  gradebookId: `gb-${columnId}`,
  columnId,
  group: { id: 'g1', code: '4КІ1', course: 4 },
  subgroupNumber: null,
  position,
  entry: markCode
    ? {
        id: `e-${id}`,
        columnId,
        studentId: id,
        grade: null,
        markId: `mark-${markCode}`,
        comment: null,
        labelId: null,
        overrideReason: null,
        version: 2,
        updatedAt: '2026-11-30T07:45:00Z',
        updatedBy: 'Кренцін М. Д.',
      }
    : null,
});

const pair = (extra: Partial<NowPairDto> = {}): NowPairDto => ({
  date: '2026-11-30',
  number: 2,
  startsAt: '09:40',
  endsAt: '10:40',
  state: 'CURRENT',
  discipline: target('c1').discipline,
  lessonKind: null,
  lessons: [target('c1')],
  students: [student('s1', 'c1'), student('s2', 'c1', 'н', 2), student('s3', 'c1', 'зв', 3)],
  marks: MARKS,
  ...extra,
});

const op = (studentId: string, extra: Partial<QueuedOp> = {}): QueuedOp => ({
  key: `c1:${studentId}`,
  owner: 'u1',
  gradebookId: 'gb-c1',
  columnId: 'c1',
  studentId,
  opId: `op-${studentId}`,
  baseVersion: null,
  baseMarkCode: null,
  markCode: 'н',
  sent: false,
  attempts: 0,
  nextAttemptAt: 0,
  createdAt: 0,
  updatedAt: 0,
  offline: false,
  state: 'queued',
  followUp: null,
  ...extra,
});

/** 30.11.2026, Київ (UTC+2). */
const kyiv = (time: string, date = '2026-11-30') => new Date(`${date}T${time}:00+02:00`);

describe('цикл дотику', () => {
  it('присутній → «н» → «в» → присутній', () => {
    const cycle = tapCycle(MARKS);
    expect(cycle).toEqual([null, 'н', 'в']);
    expect(nextTapValue(null, cycle)).toBe('н');
    expect(nextTapValue('н', cycle)).toBe('в');
    expect(nextTapValue('в', cycle)).toBeNull();
  });

  it('позначка поза циклом («зв») — дотик повертає «присутній»', () => {
    expect(nextTapValue('зв', tapCycle(MARKS))).toBeNull();
  });

  it('вимкнена чи чужа позначка випадає з циклу', () => {
    const cycle = tapCycle([mark('н'), mark('в', { active: false })]);
    expect(cycle).toEqual([null, 'н']);
    expect(tapCycle([mark('н', { foreign: true })])).toEqual([null]);
    expect(nextTapValue(null, [null])).toBeNull();
  });
});

describe('рядки списку', () => {
  it('значення з черги важливіше за серверне; конфлікт і відмова позначені', () => {
    const rows = buildRows(
      pair(),
      [op('s1', { markCode: 'в' }), op('s2', { state: 'conflict', markCode: 'в' }), op('s3', { state: 'rejected', markCode: null })],
      kyiv('10:00'),
    );
    expect(rows.map((row) => [row.markCode, row.pending, row.issue])).toEqual([
      ['в', true, null],
      ['в', false, 'conflict'],
      [null, false, 'rejected'],
    ]);
  });

  it('надіслана дія з новим дотиком показує новий вибір', () => {
    const [row] = buildRows(pair(), [op('s1', { sent: true, markCode: 'н', followUp: { markCode: 'в' } })], kyiv('10:00'));
    expect(row?.markCode).toBe('в');
  });

  it('без черги — що на сервері (код за довідником пари; невідома позначка — без коду)', () => {
    expect(buildRows(pair(), [], kyiv('10:00')).map((row) => row.markCode)).toEqual([null, 'н', 'зв']);
    expect(buildRows(pair({ marks: [mark('н')] }), [], kyiv('10:00')).map((row) => row.markCode)).toEqual([null, 'н', null]);
  });

  it('дії інших пар не належать цій', () => {
    const other = op('s9', { columnId: 'c9', key: 'c9:s9' });
    expect(opsOfPair(pair(), [op('s1'), other])).toHaveLength(1);
    expect(opsOfPair(null, [op('s1')])).toEqual([]);
  });

  it('«Усі присутні» прибирає лише пропуски у відкритих для запису рядках', () => {
    const rows = buildRows(pair({ students: [...pair().students, student('s4', 'c1', 'в', 4)] }), [], kyiv('10:00'));
    expect(absentRows(rows, MARKS).map((row) => row.student.student.id)).toEqual(['s2', 's3']);
    const closed = buildRows(pair({ lessons: [target('c1', { writable: false, readOnlyReason: 'SUBSTITUTE_EXPIRED' })] }), [], kyiv('10:00'));
    expect(absentRows(closed, MARKS)).toEqual([]);
  });
});

describe('чи можна писати', () => {
  const notStarted = target('c1', { writable: false, readOnlyReason: 'PAIR_NOT_STARTED' });
  const slot = { date: '2026-11-30', startsAt: '09:40' };

  it('«ще не почалася» зі знімка відкривається, щойно настав час пари', () => {
    expect(isWritableNow(notStarted, slot, kyiv('09:39'))).toBe(false);
    expect(isWritableNow(notStarted, slot, kyiv('09:40'))).toBe(true);
    expect(isWritableNow(notStarted, slot, kyiv('08:00', '2026-12-01'))).toBe(true);
  });

  it('інша причина закриття за годинником не відкривається; без стовпця — ні', () => {
    expect(isWritableNow(target('c1', { writable: false, readOnlyReason: 'SUBSTITUTE_EXPIRED' }), slot, kyiv('10:00'))).toBe(false);
    expect(isWritableNow(null, slot, kyiv('10:00'))).toBe(false);
    expect(isWritableNow(notStarted, { date: '2026-11-30', startsAt: null }, kyiv('10:00'))).toBe(false);
  });
});

describe('значок синхронізації', () => {
  const online = { online: true, flushing: false, savedOnce: false };

  it('без звʼязку: «3 не синхронізовано» і чому', () => {
    const status = syncStatus([op('s1'), op('s2'), op('s3')], { ...online, online: false });
    expect(status).toEqual({ state: 'offline', pending: 3, decide: 0 });
    expect(syncSentence(status)).toBe('3 не синхронізовано');
    expect(syncHint(status)).toBe('Немає звʼязку — надішлемо, щойно зʼявиться');
  });

  it('до першої спроби й під час надсилання — «Зберігаємо…»; після збою — «спробуємо ще раз»', () => {
    expect(syncStatus([op('s1')], online).state).toBe('saving');
    expect(syncStatus([op('s1', { attempts: 1 })], { ...online, flushing: true }).state).toBe('saving');
    const waiting = syncStatus([op('s1', { attempts: 2 })], online);
    expect(waiting.state).toBe('waiting');
    expect(syncSentence(waiting)).toBe('1 не синхронізовано');
    expect(syncHint(waiting)).toBe('Сервер не відповів — спробуємо ще раз');
  });

  it('рішення викладача, «Усе збережено» і спокійний стан', () => {
    const decide = syncStatus([op('s1', { state: 'conflict' }), op('s2', { state: 'rejected' })], online);
    expect(decide).toEqual({ state: 'decide', pending: 0, decide: 2 });
    expect(syncSentence(decide)).toBe('2 відмітки потребують рішення');
    expect(syncSentence(syncStatus([op('s1', { state: 'conflict' })], online))).toBe('1 відмітка потребує рішення');
    expect(syncSentence(syncStatus([], { ...online, savedOnce: true }))).toBe('Усе збережено');
    expect(syncSentence(syncStatus([], online))).toBe('Відмітки зберігаються одразу');
    expect(syncHint(syncStatus([], online))).toBeNull();
  });

  it('множина відміток', () => {
    expect([1, 2, 5, 11, 12, 21, 22, 25, 111].map(pluralMarks)).toEqual([
      '1 відмітка',
      '2 відмітки',
      '5 відміток',
      '11 відміток',
      '12 відміток',
      '21 відмітка',
      '22 відмітки',
      '25 відміток',
      '111 відміток',
    ]);
  });
});

describe('час пари', () => {
  const slot = { date: '2026-11-30', startsAt: '09:40', endsAt: '10:40' };

  it('іде: відлік до дзвінка (акцент)', () => {
    expect(pairTimeSentence(slot, kyiv('10:02'))).toEqual({ text: 'до дзвінка 38 хв', live: true });
    expect(pairTimeSentence(slot, kyiv('10:39'))).toEqual({ text: 'до дзвінка 1 хв', live: true });
  });

  it('попереду сьогодні: «через N хв» до години, далі — час', () => {
    expect(pairTimeSentence(slot, kyiv('09:28'))).toEqual({ text: 'почнеться через 12 хв', live: false });
    expect(pairTimeSentence(slot, kyiv('08:00'))).toEqual({ text: 'почнеться о 09:40', live: false });
  });

  it('минула й інший день', () => {
    expect(pairTimeSentence(slot, kyiv('11:00')).text).toBe('Закінчилась о 10:40');
    expect(pairTimeSentence(slot, kyiv('09:00', '2026-12-02')).text).toBe('30 листопада, минула');
    expect(pairTimeSentence(slot, kyiv('09:00', '2026-11-27')).text).toMatch(/30\.11$/);
    expect(pairTimeSentence({ date: '2026-11-30', startsAt: null, endsAt: null }, kyiv('12:00')).text).toBe('Сьогодні, без дзвінків');
  });

  it('годинник сервера: зсув із відповіді переноситься на годинник браузера', () => {
    const view = { now: { serverTime: '2026-11-30T08:00:00Z' } as never, receivedAt: Date.parse('2026-12-12T12:00:00Z') };
    expect(serverNowOf(view, Date.parse('2026-12-12T12:05:00Z')).toISOString()).toBe('2026-11-30T08:05:00.000Z');
  });
});

describe('інше', () => {
  it('хто на парі: групи й підгрупи без повторів', () => {
    expect(groupsLine([target('a'), target('b', { subgroupNumber: 2 }), target('c')])).toBe('4КІ1; 4КІ1, підгрупа 2');
  });

  it('яку пару пропонувати відмітити в «Мій розклад»', () => {
    const today = (number: number, state: TodayPairDto['state'], attendanceTaken = false): TodayPairDto => ({
      date: '2026-11-30',
      number,
      startsAt: null,
      endsAt: null,
      state,
      discipline: target('c1').discipline,
      lessonKind: null,
      lessons: [],
      studentCount: 0,
      absentCount: 0,
      attendanceTaken,
    });
    expect(pairToMark([today(1, 'PAST'), today(2, 'CURRENT'), today(3, 'NEXT')])?.number).toBe(2);
    expect(pairToMark([today(1, 'PAST', true), today(3, 'NEXT')])?.number).toBe(3);
    expect(pairToMark([today(1, 'PAST'), today(2, 'PAST', true)])?.number).toBe(1);
    expect(pairToMark([today(1, 'PAST', true)])).toBeNull();
    expect(pairToMark([])).toBeNull();
  });
});
