import { describe, expect, it } from 'vitest';
import type { StudentAbsenceDto, StudentColumnDto, StudentDayDto, StudentMarkDto } from '@/api/student';
import {
  absencesByDay,
  cellText,
  changesSentence,
  countSentence,
  countingSentence,
  formatNumber,
  hoursSentence,
  isUnsatisfactory,
  summarySentence,
  toDayDto,
  visibleEntries,
} from './grades-model';

const ABSENT: StudentMarkDto = { id: 'm-n', code: 'н', meaning: 'Відсутній на парі', absence: true, excused: false, averageMode: 'IGNORE', numericValue: null, colorToken: null };
const SCALE = { name: 'FIVE' as const, min: 1, max: 5, unsatisfactoryMax: 2 };

function column(id: string, date: string | null, cell: Partial<NonNullable<StudentColumnDto['cell']>> | null, extra: Partial<StudentColumnDto> = {}): StudentColumnDto {
  return {
    id,
    kind: 'LESSON',
    date,
    pair: 1,
    subgroupNumber: 0,
    lessonKind: 'PRACTICE',
    title: null,
    shortTitle: null,
    countsInAverage: true,
    labelId: null,
    topic: null,
    cell: cell ? { grade: null, markId: null, comment: null, labelId: null, updatedAt: null, ...cell } : null,
    controlPeriod: null,
    ...extra,
  };
}

describe('числа й речення', () => {
  it('середній — дві цифри після коми, ціле без коми, порожнє — тире', () => {
    expect(formatNumber(4.25)).toBe('4,25');
    expect(formatNumber(4.5, 0)).toBe('5');
    expect(formatNumber(4)).toBe('4');
    expect(formatNumber(null)).toBe('—');
  });

  it('незадовільна оцінка — за межею шкали', () => {
    expect(isUnsatisfactory(2, SCALE)).toBe(true);
    expect(isUnsatisfactory(3, SCALE)).toBe(false);
    expect(isUnsatisfactory(null, SCALE)).toBe(false);
  });

  it('підсумок реченням, без оцінок — «ще немає»', () => {
    expect(summarySentence({ average: 4.25, gradedCount: 12, twos: 0, notCertified: 0, lastControlPeriod: null })).toBe('Середній 4,25 з 12 оцінок');
    expect(summarySentence({ average: 5, gradedCount: 1, twos: 0, notCertified: 0, lastControlPeriod: null })).toBe('Середній 5 з 1 оцінка');
    expect(summarySentence({ average: null, gradedCount: 0, twos: 0, notCertified: 0, lastControlPeriod: null })).toBe('Оцінок ще немає');
  });

  it('години пропусків: усі поважні, жодної, частина', () => {
    expect(hoursSentence({ hours: 0, excusedHours: 0, unexcusedHours: 0, pairs: 0 })).toBe('Пропусків немає');
    expect(hoursSentence({ hours: 6, excusedHours: 6, unexcusedHours: 0, pairs: 3 })).toBe('6 годин, усі поважні');
    expect(hoursSentence({ hours: 4, excusedHours: 0, unexcusedHours: 4, pairs: 2 })).toBe('4 години, усі без поважної причини');
    expect(hoursSentence({ hours: 12, excusedHours: 4, unexcusedHours: 8, pairs: 6 })).toBe('12 годин, з них 4 поважні');
  });

  it('як клітинка входить у середній бал', () => {
    expect(countingSentence('COUNTED', 4, null)).toBe('Оцінка 4 рахується в середній бал.');
    expect(countingSentence('MARK_IGNORED', null, ABSENT)).toContain('«н»');
    expect(countingSentence('COLUMN_NOT_COUNTED', null, null)).toContain('не рахує');
    expect(countingSentence('EMPTY', null, null)).toBe('Клітинка порожня.');
  });
});

describe('записи дисципліни', () => {
  it('показує оцінку, код позначки, КП зі значенням; порожню клітинку — ні', () => {
    expect(cellText(column('a', '2026-10-01', { grade: 5 }), [ABSENT])).toBe('5');
    expect(cellText(column('b', '2026-10-01', { markId: 'm-n' }), [ABSENT])).toBe('н');
    expect(cellText(column('c', '2026-10-01', null), [ABSENT])).toBeNull();
    const kp = column('kp', '2026-10-31', null, {
      kind: 'CONTROL_PERIOD',
      controlPeriod: { columnId: 'kp', number: 1, title: 'КП1', startsOn: null, endsOn: null, value: 4, status: 'COMPUTED', overridden: false, detached: false },
    });
    expect(cellText(kp, [])).toBe('4');
  });

  it('новіші вгорі, КП перед парами свого дня; порожні й КП без значення відкинуто', () => {
    const kpEmpty = column('kp2', null, null, {
      kind: 'CONTROL_PERIOD',
      controlPeriod: { columnId: 'kp2', number: 2, title: 'КП2', startsOn: null, endsOn: null, value: null, status: 'NO_GRADES', overridden: false, detached: false },
    });
    const kp = column('kp1', '2026-10-31', null, {
      kind: 'CONTROL_PERIOD',
      controlPeriod: { columnId: 'kp1', number: 1, title: 'КП1', startsOn: null, endsOn: null, value: 4, status: 'COMPUTED', overridden: false, detached: false },
    });
    const list = visibleEntries([
      column('old', '2026-10-01', { grade: 3 }),
      column('empty', '2026-10-02', null),
      column('same-day', '2026-10-31', { grade: 5 }),
      column('comment', '2026-10-15', { comment: 'Принести звіт' }),
      kp,
      kpEmpty,
    ]);
    expect(list.map((c) => c.id)).toEqual(['kp1', 'same-day', 'comment', 'old']);
  });
});

describe('пропуски по днях', () => {
  it('групує сусідні записи одного дня, порядок сервера зберігає', () => {
    const item = (date: string, pair: number): StudentAbsenceDto => ({ date, pair, disciplineId: null, hours: 2, excused: false, excusedBy: null });
    const days = absencesByDay([item('2026-11-10', 3), item('2026-11-10', 1), item('2026-11-03', 2)]);
    expect(days.map((d) => [d.date, d.items.length])).toEqual([
      ['2026-11-10', 2],
      ['2026-11-03', 1],
    ]);
  });
});

describe('день кабінету', () => {
  const day: StudentDayDto = {
    date: '2026-11-10',
    weekday: 2,
    weekdayLabel: 'ВІВТОРОК',
    parity: 'NUMERATOR',
    studyDay: true,
    note: null,
    group: { id: 'g', code: '4КІ1' },
    practices: [],
    lessons: [
      {
        id: 'l1',
        pair: 1,
        startsAt: '08:30',
        endsAt: '09:50',
        discipline: { id: 'd', shortName: 'ОС', name: 'Операційні системи', color: null },
        teacher: null,
        room: null,
        subgroup: 1,
        subgroupUnknown: false,
        parity: null,
        kind: 'SUBSTITUTED',
        online: false,
        original: null,
        reasonText: null,
        changeId: 'c1',
        changed: true,
        unseen: true,
      },
    ],
  };

  it('для DayList група стає на кожну пару, курс — з коду', () => {
    const converted = toDayDto(day);
    expect(converted.lessons[0]!.group).toEqual({ id: 'g', code: '4КІ1', course: 4 });
    expect(converted.lessons[0]!.kind).toBe('SUBSTITUTED');
  });

  it('речення про зміни дня; без змін — нічого', () => {
    expect(changesSentence(day)).toBe('1 зміна у розкладі цього дня');
    expect(changesSentence({ ...day, lessons: [] })).toBeNull();
  });
});

describe('підпис рядка дисципліни', () => {
  it('кількість оцінок без повтору середнього', () => {
    expect(countSentence({ average: 4, gradedCount: 10, twos: 0, notCertified: 0, lastControlPeriod: null })).toBe('10 оцінок');
    expect(countSentence({ average: null, gradedCount: 0, twos: 0, notCertified: 0, lastControlPeriod: null })).toBe('Оцінок ще немає');
  });
});
