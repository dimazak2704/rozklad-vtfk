import type {
  ExplainCounting,
  ExplainSourceNote,
  StudentAbsenceDto,
  StudentColumnDto,
  StudentDayDto,
  StudentHoursDto,
  StudentMarkDto,
  StudentScaleDto,
  StudentSummaryDto,
} from '@/api/student';
import type { DayDto, IsoDate, LessonView } from '@/api/types';
import { plural } from '@/lib/labels';

export const GRADE_FORMS = ['оцінка', 'оцінки', 'оцінок'] as const;
export const HOUR_FORMS = ['година', 'години', 'годин'] as const;

/** «4,25»: averages keep two decimals, whole grades none; null → «—». */
export function formatNumber(value: number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined) return '—';
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(decimals).replace('.', ',');
}

export const hoursText = (hours: number) => `${hours}\u00a0${plural(hours, HOUR_FORMS)}`;

/** Whether a grade is unsatisfactory on its scale (2 and below on the five-point one). */
export function isUnsatisfactory(grade: number | null | undefined, scale: StudentScaleDto): boolean {
  return grade !== null && grade !== undefined && grade <= scale.unsatisfactoryMax;
}

/** The summary in one sentence: «Середній 4,25 з 12 оцінок» / «Оцінок ще немає». */
export function summarySentence(summary: StudentSummaryDto): string {
  if (summary.gradedCount === 0 || summary.average === null) return 'Оцінок ще немає';
  return `Середній ${formatNumber(summary.average)} з ${summary.gradedCount} ${plural(summary.gradedCount, GRADE_FORMS)}`;
}

/** The list caption next to the big average: «10 оцінок» / «Оцінок ще немає». */
export function countSentence(summary: StudentSummaryDto): string {
  if (summary.gradedCount === 0) return 'Оцінок ще немає';
  return `${summary.gradedCount} ${plural(summary.gradedCount, GRADE_FORMS)}`;
}

/** What a cell shows: a grade, a mark code or nothing. */
export function cellText(column: StudentColumnDto, marks: readonly StudentMarkDto[]): string | null {
  if (column.kind === 'CONTROL_PERIOD') {
    const value = column.controlPeriod?.value ?? column.cell?.grade ?? null;
    return value === null ? null : formatNumber(value, 0);
  }
  if (!column.cell) return null;
  if (column.cell.grade !== null) return String(column.cell.grade);
  const mark = column.cell.markId ? marks.find((m) => m.id === column.cell?.markId) : undefined;
  return mark?.code ?? null;
}

/** Entries the student sees in the list: filled cells and КП, newest first (КП after the lessons of its day). */
export function visibleEntries(columns: readonly StudentColumnDto[]): StudentColumnDto[] {
  return columns
    .filter((c) => c.kind === 'CONTROL_PERIOD' || (c.cell && (c.cell.grade !== null || c.cell.markId !== null || c.cell.comment)))
    .filter((c) => c.kind !== 'CONTROL_PERIOD' || (c.controlPeriod?.value ?? c.cell?.grade ?? null) !== null)
    .sort((a, b) => {
      const byDate = (b.date ?? '9999').localeCompare(a.date ?? '9999');
      if (byDate !== 0) return byDate;
      if (a.kind === 'CONTROL_PERIOD' && b.kind !== 'CONTROL_PERIOD') return -1;
      if (b.kind === 'CONTROL_PERIOD' && a.kind !== 'CONTROL_PERIOD') return 1;
      return (b.pair ?? 0) - (a.pair ?? 0);
    });
}

/** Why a cell does (not) enter the semester average, in plain words. */
export function countingSentence(counting: ExplainCounting, value: number | null, mark: StudentMarkDto | null): string {
  switch (counting) {
    case 'COUNTED':
      return mark ? `Позначка «${mark.code}» рахується в середній бал як ${formatNumber(value)}.` : `Оцінка ${formatNumber(value)} рахується в середній бал.`;
    case 'MARK_IGNORED':
      return mark ? `Позначка «${mark.code}» (${mark.meaning.toLowerCase()}) не впливає на середній бал.` : 'Позначка не впливає на середній бал.';
    case 'NO_VALUE':
      return 'Тут лише коментар викладача: на середній бал не впливає.';
    case 'EMPTY':
      return 'Клітинка порожня.';
    case 'COLUMN_NOT_COUNTED':
      return 'Викладач не рахує цей стовпець у середній бал.';
    case 'CONTROL_PERIOD':
      return 'Оцінка за контрольний період у семестровий середній не входить.';
  }
}

export const SOURCE_NOTE: Readonly<Record<ExplainSourceNote, string>> = {
  MARK_IGNORED: 'позначка не рахується',
  NO_VALUE: 'лише коментар',
  OUTSIDE_PERIOD: 'поза періодом',
  KIND_EXCLUDED: 'цей вид не входить',
  NOT_COUNTED: 'стовпець не рахується',
  UNTICKED: 'викладач зняв позначку',
  NOT_TICKED: 'не вибрано викладачем',
};

export const EXCUSED_BY: Readonly<Record<'MARK' | 'EXCUSE', string>> = {
  MARK: 'поважна, позначка в журналі',
  EXCUSE: 'поважна, довідка',
};

/** «12 годин, з них 4 поважні» / «Пропусків немає». */
export function hoursSentence(hours: StudentHoursDto): string {
  if (hours.hours === 0) return 'Пропусків немає';
  if (hours.excusedHours === 0) return `${hoursText(hours.hours)}, усі без поважної причини`;
  if (hours.unexcusedHours === 0) return `${hoursText(hours.hours)}, усі поважні`;
  return `${hoursText(hours.hours)}, з них ${hours.excusedHours} поважн${hours.excusedHours === 1 ? 'а' : 'і'}`;
}

/** Absences grouped by day, keeping the server's newest-first order. */
export function absencesByDay(items: readonly StudentAbsenceDto[]): Array<{ date: IsoDate; items: StudentAbsenceDto[] }> {
  const days: Array<{ date: IsoDate; items: StudentAbsenceDto[] }> = [];
  for (const item of items) {
    const last = days.at(-1);
    if (last && last.date === item.date) last.items.push(item);
    else days.push({ date: item.date, items: [item] });
  }
  return days;
}

/** A cabinet day as the shared `DayList` reads it (the group sits on the day, not on each lesson). */
export function toDayDto(day: StudentDayDto): DayDto {
  return {
    date: day.date,
    weekday: day.weekday,
    weekdayLabel: day.weekdayLabel,
    parity: day.parity,
    studyDay: day.studyDay,
    note: day.note,
    practices: day.practices,
    lessons: day.lessons.map(
      (lesson): LessonView => ({
        id: lesson.id,
        pair: lesson.pair,
        startsAt: lesson.startsAt,
        endsAt: lesson.endsAt,
        discipline: lesson.discipline,
        teacher: lesson.teacher,
        room: lesson.room,
        group: { id: day.group.id, code: day.group.code, course: Number.parseInt(day.group.code, 10) || 0 },
        subgroup: lesson.subgroup,
        kind: lesson.kind,
        online: lesson.online,
        original: lesson.original,
        reasonText: lesson.reasonText,
        changeId: lesson.changeId,
        parity: lesson.parity,
      }),
    ),
  };
}

/** One sentence about today's changes: «Сьогодні 1 заміна» / null without changes. */
export function changesSentence(day: StudentDayDto): string | null {
  const changed = day.lessons.filter((l) => l.changed).length;
  if (changed === 0) return null;
  return `${changed} ${plural(changed, ['зміна', 'зміни', 'змін'])} у розкладі цього дня`;
}
