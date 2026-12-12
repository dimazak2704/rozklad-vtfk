import { describe, expect, it } from 'vitest';
import type { GradebookColumnDto, GradebookEntryDto, GradebookMarkDto, GradebookStudentDto } from '@/api/types';
import { GRADE_SCALES } from '../grid-model';
import {
  centredScrollLeft,
  columnChip,
  gradeButtons,
  gradePatch,
  gradesText,
  markPatch,
  OTHER_SUBGROUP_TEXT,
  pairsText,
  parsePhoneView,
  parseTypedGrade,
  phoneBlocker,
  pickerMarks,
  pickStudent,
  studentAbsences,
  studentTimeline,
  swipeDirection,
  typedGradeComplete,
  writeLabel,
} from './phone-model';

const mark = (code: string, extra: Partial<GradebookMarkDto> = {}): GradebookMarkDto => ({
  id: `mark-${code}`,
  scope: 'COLLEGE',
  code,
  meaning: code,
  absence: false,
  absenceHours: null,
  averageMode: 'IGNORE',
  numericValue: null,
  colorToken: null,
  builtin: true,
  active: true,
  position: 1,
  version: 0,
  ...extra,
});

const MARKS = [mark('доп', { position: 1 }), mark('н', { absence: true, position: 2 }), mark('пз', { absence: true, absenceHours: 1, position: 3 })];

const column = (extra: Partial<GradebookColumnDto> = {}): GradebookColumnDto => ({
  id: 'c1',
  kind: 'LESSON',
  state: 'ACTIVE',
  subgroupNumber: 0,
  date: '2026-11-19',
  pair: 3,
  startsAt: '11:00',
  endsAt: '12:20',
  title: null,
  shortTitle: null,
  position: 3,
  lesson: null,
  movedFrom: null,
  labelId: null,
  countsInAverage: true,
  writable: true,
  readOnlyReason: null,
  entryCount: 0,
  ...extra,
} as GradebookColumnDto);

const student = (id: string, subgroup: number | null = null): GradebookStudentDto =>
  ({
    student: { id, firstName: 'Ім', lastName: `Студент${id}`, fullName: `Студент${id} Ім`, shortName: `Студент${id} І.` },
    position: 1,
    memberFrom: '2026-09-01',
    memberTo: null,
    memberships: [{ from: '2026-09-01', to: null }],
    status: 'STUDYING',
    subgroups: subgroup === null ? [] : [{ number: subgroup, validFrom: '2026-09-01', validTo: null }],
  }) as unknown as GradebookStudentDto;

const entry = (columnId: string, studentId: string, extra: Partial<GradebookEntryDto> = {}): GradebookEntryDto => ({
  id: `${columnId}:${studentId}`,
  columnId,
  studentId,
  grade: null,
  markId: null,
  comment: null,
  labelId: null,
  overrideReason: null,
  version: 0,
  updatedAt: '2026-11-19T08:00:00Z',
  updatedBy: null,
  ...extra,
});

const CLOCK = { date: '2026-11-19', minutes: 10 * 60 };

describe('phone-model: подання', () => {
  it('view: лише «student» перемикає, решта — стовпець', () => {
    expect(parsePhoneView('student')).toBe('student');
    expect(parsePhoneView('col')).toBe('col');
    expect(parsePhoneView(null)).toBe('col');
    expect(parsePhoneView('grid')).toBe('col');
  });

  it('студент з адреси, а невідомий — перший у списку', () => {
    const rows = [student('a'), student('b')];
    expect(pickStudent(rows, 'b')?.student.id).toBe('b');
    expect(pickStudent(rows, 'zzz')?.student.id).toBe('a');
    expect(pickStudent([], 'a')).toBeUndefined();
  });
});

describe('phone-model: оцінки кнопками', () => {
  it('5- і 12-бальна — кнопки від найвищої, 100-бальна й невідома — числом', () => {
    expect(gradeButtons(GRADE_SCALES.FIVE)).toEqual([5, 4, 3, 2, 1]);
    expect(gradeButtons(GRADE_SCALES.TWELVE)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
    expect(gradeButtons(GRADE_SCALES.HUNDRED)).toBeNull();
    expect(gradeButtons(null)).toBeNull();
  });

  it('позначки: пропуски першими, вимкнені й чужі не пропонуються', () => {
    const marks = [...MARKS, mark('стара', { active: false }), mark('чужа', { foreign: true })];
    expect(pickerMarks(marks).map((m) => m.code)).toEqual(['н', 'пз', 'доп']);
  });

  it('оцінка прибирає пропуск, але лишає іншу позначку; повторний дотик знімає', () => {
    expect(gradePatch(null, 5, MARKS)).toEqual({ grade: 5, markCode: null });
    expect(gradePatch({ grade: null, markCode: 'н', comment: null, labelId: null }, 4, MARKS)).toEqual({ grade: 4, markCode: null });
    expect(gradePatch({ grade: null, markCode: 'доп', comment: 'x', labelId: null }, 4, MARKS)).toEqual({ grade: 4, markCode: 'доп' });
    expect(gradePatch({ grade: 4, markCode: null, comment: null, labelId: null }, 4, MARKS)).toEqual({ grade: null });
  });

  it('пропуск прибирає оцінку, інша позначка стає поруч; повторний дотик знімає', () => {
    expect(markPatch({ grade: 5, markCode: null, comment: null, labelId: null }, 'н', MARKS)).toEqual({ grade: null, markCode: 'н' });
    expect(markPatch({ grade: 5, markCode: null, comment: null, labelId: null }, 'доп', MARKS)).toEqual({ markCode: 'доп' });
    expect(markPatch({ grade: null, markCode: 'н', comment: null, labelId: null }, 'н', MARKS)).toEqual({ markCode: null });
  });

  it('набране число: ціле в межах шкали, інакше пояснення', () => {
    expect(parseTypedGrade(' 87 ', GRADE_SCALES.HUNDRED)).toEqual({ ok: true, grade: 87 });
    expect(parseTypedGrade('0', GRADE_SCALES.HUNDRED)).toEqual({ ok: true, grade: 0 });
    expect(parseTypedGrade('101', GRADE_SCALES.HUNDRED)).toEqual({ ok: false, error: 'Оцінка в цьому журналі — від 0 до 100.' });
    expect(parseTypedGrade('4,5', GRADE_SCALES.FIVE)).toEqual({ ok: false, error: 'Напишіть оцінку числом.' });
    expect(parseTypedGrade('', null)).toEqual({ ok: false, error: 'Напишіть оцінку числом.' });
    expect(parseTypedGrade('250', null)).toEqual({ ok: true, grade: 250 });
  });

  it('з клавіатури: «5» з 1–5 і «12» з 1–12 — одразу, «1» з 1–12 чекає другу цифру', () => {
    expect(typedGradeComplete('5', GRADE_SCALES.FIVE)).toBe(true);
    expect(typedGradeComplete('1', GRADE_SCALES.TWELVE)).toBe(false);
    expect(typedGradeComplete('12', GRADE_SCALES.TWELVE)).toBe(true);
    expect(typedGradeComplete('2', GRADE_SCALES.TWELVE)).toBe(true);
    expect(typedGradeComplete('9', GRADE_SCALES.HUNDRED)).toBe(false);
    expect(typedGradeComplete('5', null)).toBe(false);
  });

  it('підпис кроку: значення або «порожньо»', () => {
    expect(writeLabel('Студент01 І.', { grade: 5, markCode: 'доп', comment: null, labelId: null })).toBe('Студент01 І.: 5 доп');
    expect(writeLabel('Студент01 І.', null)).toBe('Студент01 І.: порожньо');
  });
});

describe('phone-model: чи можна писати', () => {
  it('як у сітці: КП, стовпець лише для перегляду, студент не в групі', () => {
    expect(phoneBlocker(student('a'), column({ kind: 'CONTROL_PERIOD' }), undefined)).toMatch(/^КП рахується сам/);
    expect(phoneBlocker(student('a'), column({ writable: false, readOnlyReason: 'PAIR_NOT_STARTED' }), undefined)).toMatch(/Пара ще не почалася/);
    expect(phoneBlocker(student('a'), column(), undefined)).toBeNull();
  });

  it('D-F2, англійська підгрупи 2: студента підгрупи 1 у стовпці всієї групи не відкрити', () => {
    const whole = column({ subgroupNumber: 0 });
    expect(phoneBlocker(student('a', 1), whole, [2])).toBe(OTHER_SUBGROUP_TEXT);
    expect(phoneBlocker(student('b', 2), whole, [2])).toBeNull();
    expect(phoneBlocker(student('c', null), whole, [2])).toBe(OTHER_SUBGROUP_TEXT);
    // без обмеження (веду всю групу) — можна всім
    expect(phoneBlocker(student('a', 1), whole, [])).toBeNull();
    expect(phoneBlocker(student('a', 1), whole, undefined)).toBeNull();
  });
});

describe('phone-model: карусель і свайп', () => {
  it('чип пари: дата, номер пари, сьогодні; власний стовпець і КП — своєю назвою', () => {
    const today = columnChip(column(), undefined, CLOCK);
    expect(today).toMatchObject({ title: '19.11', caption: '3 пара', today: true, future: true });
    expect(today.label).toBe('19.11, 3 пара, Чт, сьогодні, попереду');
    const past = columnChip(column({ date: '2026-11-12', subgroupNumber: 2 }), undefined, CLOCK);
    expect(past).toMatchObject({ title: '12.11', caption: '3 пара · 2 пг', today: false, future: false });
    expect(columnChip(column({ kind: 'MODULE', title: 'Модуль 1', shortTitle: 'М1', pair: null }), undefined, CLOCK)).toMatchObject({ title: 'М1', caption: '19.11' });
    expect(columnChip(column({ state: 'ORPHANED', date: '2026-10-13' }), undefined, CLOCK).label).toMatch(/пари немає$/);
  });

  it('чип посередині смуги, але не за її краями', () => {
    expect(centredScrollLeft(500, 60, 300, 2000)).toBe(380);
    expect(centredScrollLeft(20, 60, 300, 2000)).toBe(0);
    expect(centredScrollLeft(1950, 50, 300, 2000)).toBe(1700);
    expect(centredScrollLeft(10, 60, 300, 200)).toBe(0);
  });

  it('свайп: лише виразно горизонтальний і довший за поріг', () => {
    expect(swipeDirection(-80, 10)).toBe(1);
    expect(swipeDirection(90, -20)).toBe(-1);
    expect(swipeDirection(-40, 0)).toBe(0);
    expect(swipeDirection(-80, 60)).toBe(0);
  });
});

describe('phone-model: студент', () => {
  const a = student('a');
  const columns = [
    column({ id: 'p1', date: '2026-11-10', pair: 1, position: 1 }),
    column({ id: 'p2', date: '2026-11-12', pair: 2, position: 2 }),
    column({ id: 'm1', kind: 'MODULE', date: '2026-11-12', pair: null, title: 'Модуль 1', position: 101 }),
    column({ id: 'p3', date: '2026-11-19', pair: 3, startsAt: '11:00', position: 3 }),
  ];
  const gradebook = {
    hoursPerPair: 2,
    marks: MARKS,
    entries: [
      entry('p1', 'a', { markId: 'mark-н' }),
      entry('p2', 'a', { markId: 'mark-пз' }),
      entry('m1', 'a', { grade: 4, markId: 'mark-н' }),
      entry('p1', 'b', { markId: 'mark-н' }),
    ],
  };

  it('пропуски лише в парах: години пари або години позначки', () => {
    expect(studentAbsences(gradebook, columns, 'a')).toEqual({ pairs: 2, hours: 3 });
    expect(studentAbsences(gradebook, columns, 'b')).toEqual({ pairs: 1, hours: 2 });
    expect(studentAbsences(gradebook, columns, 'nobody')).toEqual({ pairs: 0, hours: 0 });
  });

  it('хронологія: новіші зверху, без пар попереду', () => {
    const items = studentTimeline(gradebook, columns, a, CLOCK);
    expect(items.map((item) => item.column.id)).toEqual(['m1', 'p2', 'p1']);
    expect(items[0]?.value).toEqual({ grade: 4, markCode: 'н', comment: null, commentPublic: false, labelId: null });
  });

  it('відмінки: пара/пари/пар, оцінка/оцінки/оцінок', () => {
    expect([1, 2, 5, 11, 21, 22, 25].map(pairsText)).toEqual(['1 пара', '2 пари', '5 пар', '11 пар', '21 пара', '22 пари', '25 пар']);
    expect([1, 3, 12, 14].map(gradesText)).toEqual(['1 оцінка', '3 оцінки', '12 оцінок', '14 оцінок']);
  });
});
