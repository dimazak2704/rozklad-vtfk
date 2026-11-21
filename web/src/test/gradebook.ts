/**
 * Синтетичний журнал для тестів сітки: N студентів × M стовпців без мок-сервера. Імена ЗГЕНЕРОВАНІ
 * («Студент01 Іван»), справжніх списків тут немає й не буде (PHASE-1-JOURNAL §11.10).
 */
import type {
  GradebookColumnDto,
  GradebookDto,
  GradebookEntryDto,
  GradebookMarkDto,
  GradebookStudentDto,
  IsoDate,
} from '@/api/types';
import { addDays } from '@/lib/date';

export const TEST_MARK_ABSENT: GradebookMarkDto = {
  id: 'mark-absent',
  scope: 'COLLEGE',
  code: 'н',
  meaning: 'Відсутній на парі',
  absence: true,
  absenceHours: null,
  averageMode: 'IGNORE',
  numericValue: null,
  colorToken: 'danger',
  builtin: true,
  active: true,
  position: 1,
  version: 0,
};

export const TEST_MARK_LATE: GradebookMarkDto = { ...TEST_MARK_ABSENT, id: 'mark-late', code: 'в', meaning: 'Запізнився', absence: false, colorToken: 'change', position: 2 };

/** Перший день стовпців: стовпець i — `FIRST_DATE + i` днів, 1 пара 08:30–09:50. */
export const FIRST_DATE: IsoDate = '2026-09-01';

export function testColumn(index: number, overrides: Partial<GradebookColumnDto> = {}): GradebookColumnDto {
  return {
    id: `col-${index}`,
    kind: 'LESSON',
    state: 'ACTIVE',
    subgroupNumber: 0,
    date: addDays(FIRST_DATE, index),
    pair: 1,
    startsAt: '08:30',
    endsAt: '09:50',
    title: null,
    shortTitle: null,
    position: 1,
    lesson: {
      lessonId: `lesson-${index}`,
      origin: 'TEMPLATE',
      lessonKind: 'MIXED',
      teacher: { id: 'teacher-1', shortName: 'Викладач В.В.', displayName: 'Викладач' },
      online: false,
      changeId: null,
      changeKind: null,
    },
    movedFrom: null,
    labelId: null,
    countsInAverage: true,
    writable: true,
    readOnlyReason: null,
    entryCount: 0,
    version: 0,
    ...overrides,
  };
}

export function testStudent(index: number, overrides: Partial<GradebookStudentDto> = {}): GradebookStudentDto {
  const number = String(index + 1).padStart(2, '0');
  const memberFrom = overrides.memberFrom ?? '2026-09-01';
  const memberTo = overrides.memberTo ?? null;
  return {
    student: {
      id: `student-${index}`,
      lastName: `Студент${number}`,
      firstName: 'Іван',
      middleName: 'Петрович',
      fullName: `Студент${number} Іван Петрович`,
      shortName: `Студент${number} І. П.`,
    },
    position: index + 1,
    memberFrom,
    memberTo,
    memberships: [{ from: memberFrom, to: memberTo }],
    status: 'STUDYING',
    subgroups: [],
    ...overrides,
  };
}

export function testEntry(columnIndex: number, studentIndex: number, overrides: Partial<GradebookEntryDto> = {}): GradebookEntryDto {
  return {
    id: `entry-${columnIndex}-${studentIndex}`,
    columnId: `col-${columnIndex}`,
    studentId: `student-${studentIndex}`,
    grade: null,
    markId: null,
    comment: null,
    labelId: null,
    overrideReason: null,
    version: 0,
    updatedAt: '2026-09-01T10:00:00Z',
    updatedBy: 'Викладач В. В.',
    ...overrides,
  };
}

export interface TestGradebookOptions {
  students?: number;
  columns?: number;
  entries?: GradebookEntryDto[];
  split?: boolean;
}

export function testGradebook({ students = 3, columns = 5, entries = [], split = false }: TestGradebookOptions = {}): GradebookDto {
  return {
    gradebook: {
      id: 'gradebook-1',
      semesterId: 'semester-1',
      group: { id: 'group-1', code: '4КІ1', course: 4 },
      discipline: { id: 'discipline-1', shortName: 'СТП', name: 'Сучасні технології проєктування', color: null },
      teachers: [{ id: 'teacher-1', shortName: 'Викладач В.В.', displayName: 'Викладач' }],
      role: 'OWNER',
      split,
      subgroups: split ? [1, 2] : [],
      studentCount: students,
      columnCount: columns,
      orphanedCount: 0,
      lastEntryAt: null,
      revision: 1,
    },
    students: Array.from({ length: students }, (_, i) => testStudent(i)),
    columns: Array.from({ length: columns }, (_, i) => testColumn(i)),
    entries,
    log: [],
    marks: [TEST_MARK_ABSENT, TEST_MARK_LATE],
    labels: [],
    studentLabels: [],
    writeNeedsReason: false,
    revision: 1,
    hoursPerPair: 2,
  };
}
