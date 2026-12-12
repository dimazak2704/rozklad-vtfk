/**
 * «Мій табель» у словах: місяць, підсумок одним реченням, підписи рядків і днів. Рахує сервер (облік годин,
 * DOMAIN §9); тут лише подання.
 */
import type { TeacherTimesheetDto, TimesheetDayDto, TimesheetProgressDto, TimesheetRowDto } from '@/api/timesheet';
import { statusLabel } from '@/components/accounting/model';
import { countLabel, MONTHS_GENITIVE, MONTHS_NOMINATIVE } from '@/lib/labels';

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** `2026-11` — коректний місяць (у межах, які приймає сервер). */
export function isMonth(value: string | null | undefined): value is string {
  const match = value ? MONTH_RE.exec(value) : null;
  if (!match) return false;
  const year = Number(match[1]);
  return year >= 2000 && year <= 2100;
}

/** Місяць дати `2026-11-20` → `2026-11`. */
export function monthOf(date: string): string {
  return date.slice(0, 7);
}

/** `2026-11` + 1 → `2026-12`. */
export function shiftMonth(month: string, delta: number): string {
  const [year = 0, mon = 1] = month.split('-').map(Number);
  const index = year * 12 + (mon - 1) + delta;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}

/** «листопад 2026». */
export function monthLabel(month: string): string {
  const [year, mon = 1] = month.split('-').map(Number);
  return `${MONTHS_NOMINATIVE[mon - 1] ?? ''} ${year}`;
}

const MONTHS_LOCATIVE = [
  'січні',
  'лютому',
  'березні',
  'квітні',
  'травні',
  'червні',
  'липні',
  'серпні',
  'вересні',
  'жовтні',
  'листопаді',
  'грудні',
] as const;

/** «у листопаді». */
export function inMonth(month: string): string {
  const mon = Number(month.slice(5, 7));
  return `у ${MONTHS_LOCATIVE[mon - 1] ?? ''}`;
}

/** «2 листопада». */
export function dayOfMonth(month: string, day: number): string {
  const mon = Number(month.slice(5, 7));
  return `${day} ${MONTHS_GENITIVE[mon - 1] ?? ''}`;
}

export const hours = (count: number) => `${count}\u00a0год`;

/** Чи місяць уже минув / поточний / ще попереду відносно `today`. */
export function monthTense(month: string, today: string): 'past' | 'current' | 'future' {
  const current = monthOf(today);
  return month < current ? 'past' : month > current ? 'future' : 'current';
}

/**
 * Головне речення сторінки: «Проведено 46 год», а нижче — що ще попереду. Порожній місяць — словами, без нулів.
 */
export function summary(sheet: Pick<TeacherTimesheetDto, 'month' | 'today' | 'totals'>): { title: string; detail: string | null } {
  const { heldHours, plannedHours } = sheet.totals;
  const tense = monthTense(sheet.month, sheet.today);
  if (heldHours === 0 && plannedHours === 0) {
    return { title: `${capitalize(inMonth(sheet.month))} пар у розкладі немає`, detail: null };
  }
  if (heldHours === 0) {
    return { title: `За розкладом — ${hours(plannedHours)}`, detail: tense === 'future' ? 'Місяць ще не почався.' : 'Жодна пара місяця ще не минула.' };
  }
  const title = `Проведено ${hours(heldHours)}`;
  if (plannedHours === 0) return { title, detail: tense === 'past' ? 'Місяць закрито: усі пари минули.' : null };
  return { title, detail: `Ще ${hours(plannedHours)} за розкладом до кінця місяця` };
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** «4КІ1» або «4КІ1, підгрупа 2». */
export function rowGroup(row: Pick<TimesheetRowDto, 'group' | 'subgroup'>): string {
  return row.subgroup > 0 ? `${row.group.code}, підгрупа ${row.subgroup}` : row.group.code;
}

/** Семестр з обліку: «Семестр: 40 з 60 год · За планом». Без навантаження — «Поза навантаженням групи». */
export function semesterLine(progress: TimesheetProgressDto | null): string {
  if (!progress) return 'Поза навантаженням групи';
  return `Семестр: ${progress.fact} з ${hours(progress.plan)} · ${statusLabel(progress)}`;
}

/** Підпис рядка на телефоні: «Проведено 12 год, ще 4 год». */
export function rowHours(row: Pick<TimesheetRowDto, 'heldHours' | 'plannedHours'>): string {
  if (row.heldHours === 0) return `Ще ${hours(row.plannedHours)} за розкладом`;
  if (row.plannedHours === 0) return `Проведено ${hours(row.heldHours)}`;
  return `Проведено ${hours(row.heldHours)}, ще ${hours(row.plannedHours)}`;
}

/** Окремі позначки рядка, лише ненульові: «1 за розпорядженням», «потокові пари». */
export function rowNotes(row: Pick<TimesheetRowDto, 'changeLessons' | 'additionalLessons' | 'stream'>): string[] {
  const notes: string[] = [];
  if (row.changeLessons > 0) notes.push(`${row.changeLessons} за розпорядженням`);
  if (row.additionalLessons > 0) notes.push(countLabel(row.additionalLessons, ['додаткова', 'додаткові', 'додаткових']));
  if (row.stream) notes.push('потокові пари');
  return notes;
}

/** «2 листопада: проведено 4 год, 1 і 2 пара» — для підказки й читача екрана. */
export function daySentence(month: string, day: TimesheetDayDto): string {
  const parts: string[] = [];
  if (day.heldHours > 0) parts.push(`проведено ${hours(day.heldHours)}`);
  if (day.plannedHours > 0) parts.push(`за розкладом ${hours(day.plannedHours)}`);
  return `${dayOfMonth(month, day.day)}: ${parts.join(', ')}, ${pairsLabel(day.pairs)}`;
}

/** «1 пара», «1 і 2 пара», «1, 3 і 4 пара». */
export function pairsLabel(pairs: readonly number[]): string {
  if (pairs.length <= 1) return `${pairs[0] ?? ''} пара`;
  return `${pairs.slice(0, -1).join(', ')} і ${pairs[pairs.length - 1]} пара`;
}

/** Дні рядка одним реченням для читача екрана: «Пари 2, 9 і 16 листопада». */
export function daysSentence(month: string, days: readonly TimesheetDayDto[]): string {
  if (days.length === 0) return '';
  const numbers = days.map((d) => d.day);
  const list = numbers.length === 1 ? `${numbers[0]}` : `${numbers.slice(0, -1).join(', ')} і ${numbers[numbers.length - 1]}`;
  return `Пари ${list} ${MONTHS_GENITIVE[Number(month.slice(5, 7)) - 1] ?? ''}`;
}
