/**
 * Підсумок дня одним реченням (ROADMAP 3-6b, P-07): правила, без ШІ. Частини речення — окремі шматки, щоб ті, з
 * якими є що робити («2 пари без відмітки»), стали посиланнями, а решта лишилась текстом. Нулі не пишемо
 * (DESIGN §7): «замін немає» просто не згадується.
 */
import type { CuratedGroupHomeDto, JournalOverviewDto, StudentHomeDto, TeacherHomeDto } from '@/api/home';
import type { IsoDate } from '@/api/types';
import { addDays, isoWeekday, relativeDayLabel } from '@/lib/date';
import { countLabel, PAIR_FORMS, WEEKDAY_ACCUSATIVE } from '@/lib/labels';

export interface SummaryPart {
  text: string;
  /** Куди веде ця частина; без `to` — просто текст. */
  to?: string;
  /** Тон частини: `danger` — справді погане (поріг пропусків перейдено, журнал не заповнено). */
  tone?: 'danger';
}

export const CHANGE_FORMS = ['заміна', 'заміни', 'замін'] as const;
export const STUDENT_FORMS = ['студент', 'студенти', 'студентів'] as const;
/** Родовий після «з»: «1 з 1 пари», «2 з 4 пар». */
const PAIR_FORMS_GEN_OF = ['пари', 'пар', 'пар'] as const;

/** «за вчора» для вчорашнього дня, інакше «за пʼятницю». */
export function dayPhrase(date: IsoDate, today: IsoDate): string {
  if (addDays(today, -1) === date) return 'за вчора';
  return `за ${WEEKDAY_ACCUSATIVE[isoWeekday(date)] ?? date}`;
}

/** «Сьогодні 3 пари, 1 заміна, журнал за вчора заповнено». */
export function teacherSummary(teacher: TeacherHomeDto, today: IsoDate): SummaryPart[] {
  const parts: SummaryPart[] = [];
  parts.push({
    text: teacher.pairs > 0 ? `Сьогодні ${countLabel(teacher.pairs, PAIR_FORMS)}` : 'Сьогодні пар немає',
  });
  if (teacher.changes > 0) parts.push({ text: countLabel(teacher.changes, CHANGE_FORMS) });
  if (teacher.unmarked > 0) {
    parts.push({
      text: `${countLabel(teacher.unmarked, PAIR_FORMS)} без відмітки`,
      to: '/me/journal',
      tone: 'danger',
    });
  }
  const last = teacher.lastDay;
  if (last && last.pairs > 0) {
    const when = dayPhrase(last.date, today);
    if (last.filledPairs >= last.pairs) {
      parts.push({ text: `журнал ${when} заповнено` });
    } else {
      const missing = last.pairs - last.filledPairs;
      parts.push({
        text: `${missing} з ${countLabel(last.pairs, PAIR_FORMS_GEN_OF)} ${when} без відміток`,
        to: '/me/journal',
        tone: 'danger',
      });
    }
  }
  return parts;
}

/** «4КІ1: сьогодні відсутні 2 студенти, 1 без поважної причини». */
export function curatorSummary(group: CuratedGroupHomeDto): SummaryPart[] {
  const to = `/me/curator/${group.groupId}`;
  if (group.absentStudents === 0) return [{ text: `${group.code}: пропусків сьогодні ще немає`, to }];
  const absent = group.absentStudents === 1 ? 'відсутній' : 'відсутні';
  const parts: SummaryPart[] = [
    {
      text: `${group.code}: сьогодні ${absent} ${countLabel(group.absentStudents, STUDENT_FORMS)}`,
      to,
    },
  ];
  if (group.unexcusedStudents > 0) {
    parts.push({
      text: group.unexcusedStudents === group.absentStudents ? 'усі без поважної причини' : `${group.unexcusedStudents} без поважної причини`,
    });
  } else {
    parts.push({ text: 'усі з поважною причиною' });
  }
  return parts;
}

/**
 * «Сьогодні 2 пари, з 08:30 до 12:00, без поважної причини пропущено 22 год — це понад поріг 20 год». Заміни дня
 * сторінка вже каже окремим реченням над парами, тож тут їх немає.
 */
export function studentSummary(home: StudentHomeDto): SummaryPart[] {
  const parts: SummaryPart[] = [];
  if (home.studyDay && home.pairs > 0) {
    parts.push({ text: `Сьогодні ${countLabel(home.pairs, PAIR_FORMS)}` });
    if (home.firstStartsAt && home.lastEndsAt)
      parts.push({
        text: `з ${home.firstStartsAt.slice(0, 5)} до ${home.lastEndsAt.slice(0, 5)}`,
      });
  }
  const absences = home.absences;
  if (absences) {
    const lead = parts.length === 0;
    if (absences.unexcusedHours === 0) {
      parts.push({
        text: lead ? 'Пропусків без поважної причини в семестрі немає' : 'пропусків без поважної причини в семестрі немає',
      });
    } else {
      const hours = `${absences.unexcusedHours}\u00a0год`;
      // the DTO counts from the semester's first day (from…to): say so in both branches
      const base = `${lead ? 'За' : 'за'} семестр без поважної причини пропущено ${hours}`;
      if (absences.level === 'NONE') {
        parts.push({ text: base, to: '/s/absences' });
      } else {
        const threshold = absences.level === 'CRITICAL' ? absences.criticalHours : absences.warnHours;
        parts.push({
          text: `${base} — це понад поріг ${threshold}\u00a0год`,
          to: '/s/absences',
          tone: 'danger',
        });
      }
    }
  }
  return parts;
}

/** Текст речення без посилань (для `aria-label`, тестів і копіювання). */
export function summaryText(parts: readonly SummaryPart[]): string {
  return parts.length === 0 ? '' : `${parts.map((p) => p.text).join(', ')}.`;
}

/** Відсоток без округлення вгору: 99,6 % — ще не «100 %». */
export function percent(done: number, total: number): number {
  if (total <= 0) return 0;
  return Math.floor((done / total) * 100);
}

/** Скільки пар без відмітки показати рядками; решта — «і ще N». */
export const UNMARKED_ROWS = 5;

/** «Сьогодні відмічено 31 з 206 пар» / «Вчора заповнено 46 з 48 пар (95 %)» — головне речення віджета. */
export function fillSentence(overview: JournalOverviewDto, today: IsoDate): string {
  const { day } = overview;
  const isToday = overview.date === today;
  const relative = relativeDayLabel(overview.date, today);
  if (day.pairs === 0) return relative ? `${relative} пар у журналах немає` : 'Цього дня пар у журналах немає';
  const of = `${day.filledPairs} з ${countLabel(day.pairs, PAIR_FORMS_GEN_OF)}`;
  // сьогодні частина пар ще попереду: це хід дня, а не «заповнено на 15 %»
  if (isToday) return `Сьогодні відмічено ${of}`;
  const done = `заповнено ${of} (${percent(day.filledPairs, day.pairs)}\u00a0%)`;
  return relative ? `${relative} ${done}` : `${done[0]?.toUpperCase() ?? ''}${done.slice(1)}`;
}
