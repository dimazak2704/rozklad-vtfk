/**
 * Чисті правила сторінки відмітки (ROADMAP 1-2b): цикл дотику, що показати в рядку (значення з черги важливіше
 * за серверне), чи можна писати зараз, стан значка синхронізації й речення про час пари.
 */
import { entryMarkCode, type JournalNowView, type NowLessonDto, type NowPairDto, type NowStudentDto, type TodayPairDto } from '@/api/attendance';
import type { GradebookColorToken, GradebookMarkDto } from '@/api/types';
import { formatDayMonth, formatShortWeekdayDate, formatWeekdayDate, timeToMinutes } from '@/lib/date';
import { intendedMarkCode, opKey, type QueuedOp } from '@/lib/offline';

/** Дотик по рядку: присутній → «н» → «в» → присутній (null — присутній, без позначки). */
export const TAP_CYCLE: readonly (string | null)[] = [null, 'н', 'в'];

/** Позначки, які можна поставити: активні й не чужі (чужу лише показуємо). */
export function usableMarks(marks: readonly GradebookMarkDto[]): GradebookMarkDto[] {
  return marks.filter((mark) => mark.active && !mark.foreign);
}

/** Цикл цього викладача: коди, яких немає серед доступних позначок, пропускаємо. */
export function tapCycle(marks: readonly GradebookMarkDto[]): (string | null)[] {
  const codes = new Set(usableMarks(marks).map((mark) => mark.code));
  return TAP_CYCLE.filter((code) => code === null || codes.has(code));
}

/** Наступне значення дотику. Позначка поза циклом («зв», оцінка-позначка) — дотик повертає «присутній». */
export function nextTapValue(current: string | null, cycle: readonly (string | null)[]): string | null {
  const index = cycle.indexOf(current);
  if (index < 0) return null;
  return cycle[(index + 1) % cycle.length] ?? null;
}

export type RowIssue = 'conflict' | 'rejected';

export interface RollCallRow {
  student: NowStudentDto;
  lesson: NowLessonDto | null;
  /** Що бачить викладач: його останній вибір із черги або те, що на сервері. */
  markCode: string | null;
  /** Чекає надсилання (або відповіді сервера). */
  pending: boolean;
  /** Потребує рішення: конфлікт або відмова сервера. */
  issue: RowIssue | null;
  writable: boolean;
}

/** Чи можна писати в стовпець зараз. «Пара ще не почалася» зі знімка перевіряємо за годинником: вона могла вже початися. */
export function isWritableNow(lesson: NowLessonDto | null, pair: Pick<NowPairDto, 'date' | 'startsAt'>, serverNow: Date): boolean {
  if (!lesson) return false;
  if (lesson.writable) return true;
  if (lesson.readOnlyReason !== 'PAIR_NOT_STARTED' || !pair.startsAt) return false;
  const moment = kyivParts(serverNow);
  return moment.date > pair.date || (moment.date === pair.date && moment.minutes >= timeToMinutes(pair.startsAt));
}

/** Дата й хвилина дня за Києвом без залежності від годинника застосунку (для тестів і зсуву сервера). */
export function kyivParts(moment: Date): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Kyiv',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(moment);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '00';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, minutes: Number(get('hour')) * 60 + Number(get('minute')) };
}

/** Рядки списку: значення з черги цього облікового запису накладаються на серверні клітинки. */
export function buildRows(pair: NowPairDto, ops: readonly QueuedOp[], serverNow: Date): RollCallRow[] {
  const byKey = new Map(ops.map((op) => [op.key, op]));
  const lessons = new Map(pair.lessons.map((lesson) => [lesson.columnId, lesson]));
  return pair.students.map((student) => {
    const op = byKey.get(opKey(student.columnId, student.student.id));
    const lesson = lessons.get(student.columnId) ?? null;
    return {
      student,
      lesson,
      markCode: op ? intendedMarkCode(op) : entryMarkCode(student.entry, pair.marks),
      pending: op?.state === 'queued',
      issue: op?.state === 'conflict' ? 'conflict' : op?.state === 'rejected' ? 'rejected' : null,
      writable: isWritableNow(lesson, pair, serverNow),
    };
  });
}

/** Дії черги, що належать саме цій парі (інші пари можуть чекати свого надсилання окремо). */
export function opsOfPair(pair: NowPairDto | null, ops: readonly QueuedOp[]): QueuedOp[] {
  if (!pair) return [];
  const columns = new Set(pair.lessons.map((lesson) => lesson.columnId));
  return ops.filter((op) => columns.has(op.columnId));
}

// ───────────────────────── Значок синхронізації ─────────────────────────

export type SyncState = 'idle' | 'offline' | 'saving' | 'waiting' | 'decide' | 'saved';

export interface SyncStatus {
  state: SyncState;
  /** Скільки відміток ще не на сервері. */
  pending: number;
  /** Скільки потребують рішення (конфлікт, відмова). */
  decide: number;
}

export function syncStatus(ops: readonly QueuedOp[], options: { online: boolean; flushing: boolean; savedOnce: boolean }): SyncStatus {
  const queued = ops.filter((op) => op.state === 'queued');
  const pending = queued.length;
  const decide = ops.length - pending;
  // «чекає повтору» — лише коли спроба вже була невдалою; до першої спроби (пауза між дотиками) — «зберігаємо»
  const failed = queued.some((op) => op.attempts > 0);
  let state: SyncState;
  if (pending > 0 && !options.online) state = 'offline';
  else if (pending > 0 && (options.flushing || !failed)) state = 'saving';
  else if (pending > 0) state = 'waiting';
  else if (decide > 0) state = 'decide';
  else if (options.savedOnce) state = 'saved';
  else state = 'idle';
  return { state, pending, decide };
}

/** «1 відмітка», «3 відмітки», «5 відміток». */
export function pluralMarks(count: number): string {
  const tens = count % 100;
  const ones = count % 10;
  if (ones === 1 && tens !== 11) return `${count} відмітка`;
  if (ones >= 2 && ones <= 4 && (tens < 12 || tens > 14)) return `${count} відмітки`;
  return `${count} відміток`;
}

/** Головне речення значка (озвучується ввічливо). */
export function syncSentence(status: SyncStatus): string {
  switch (status.state) {
    case 'offline':
    case 'waiting':
      return `${status.pending} не синхронізовано`;
    case 'saving':
      return 'Зберігаємо…';
    case 'decide':
      return status.decide === 1 ? '1 відмітка потребує рішення' : `${pluralMarks(status.decide)} потребують рішення`;
    case 'saved':
      return 'Усе збережено';
    case 'idle':
      return 'Відмітки зберігаються одразу';
  }
}

/** Друге речення: чому чекає і що буде далі. */
export function syncHint(status: SyncStatus): string | null {
  if (status.state === 'offline') return 'Немає звʼязку — надішлемо, щойно зʼявиться';
  if (status.state === 'waiting') return 'Сервер не відповів — спробуємо ще раз';
  return null;
}

// ───────────────────────── Час пари ─────────────────────────

/** Момент сервера зараз: годинник браузера плюс зсув, виміряний у відповіді (стенд з переведеним часом теж). */
export function serverNowOf(view: Pick<JournalNowView, 'now' | 'receivedAt'>, realNow: number): Date {
  const offset = Date.parse(view.now.serverTime) - view.receivedAt;
  return new Date(realNow + (Number.isFinite(offset) ? offset : 0));
}

const minutesWord = (minutes: number) => `${minutes} хв`;

/** Одним реченням, де ми в часі щодо пари: «до дзвінка 38 хв», «почнеться через 12 хв», «Понеділок, 30 листопада, о 09:40». */
export function pairTimeSentence(pair: Pick<NowPairDto, 'date' | 'startsAt' | 'endsAt'>, serverNow: Date): { text: string; live: boolean } {
  const moment = kyivParts(serverNow);
  if (!pair.startsAt || !pair.endsAt) return { text: pair.date === moment.date ? 'Сьогодні, без дзвінків' : formatWeekdayDate(pair.date), live: false };
  const start = timeToMinutes(pair.startsAt);
  const end = timeToMinutes(pair.endsAt);
  if (pair.date < moment.date || (pair.date === moment.date && moment.minutes >= end)) {
    // час пари вже стоїть у шапці поруч, тут лише день
    return { text: pair.date === moment.date ? `Закінчилась о ${pair.endsAt}` : `${formatDayMonth(pair.date)}, минула`, live: false };
  }
  if (pair.date > moment.date) return { text: formatShortWeekdayDate(pair.date), live: false };
  if (moment.minutes >= start) return { text: `до дзвінка ${minutesWord(Math.max(1, end - moment.minutes))}`, live: true };
  const wait = start - moment.minutes;
  return { text: wait <= 60 ? `почнеться через ${minutesWord(wait)}` : `почнеться о ${pair.startsAt}`, live: false };
}

/** «4КІ1», «4КІ1, підгрупа 2», «4КІ1, 4КІ2» — хто на парі. */
export function groupsLine(lessons: readonly NowLessonDto[]): string {
  const parts = lessons.map((lesson) => (lesson.subgroupNumber > 0 ? `${lesson.group.code}, підгрупа ${lesson.subgroupNumber}` : lesson.group.code));
  return [...new Set(parts)].join('; ');
}

/** Колір позначки → клас тексту (той самий набір токенів, що в журналі). */
export const MARK_TONE: Record<GradebookColorToken, string> = {
  neutral: 'text-secondary',
  accent: 'text-accent',
  change: 'text-change',
  cancel: 'text-cancel',
  add: 'text-add',
  room: 'text-room',
  danger: 'text-danger',
};

export function markTone(marks: readonly GradebookMarkDto[], code: string | null): string {
  if (code === null) return 'text-muted';
  return MARK_TONE[marks.find((mark) => mark.code === code)?.colorToken ?? 'neutral'];
}

/** Студенти пари з позначкою пропуску (з урахуванням черги) — для «Усі присутні». */
export function absentRows(rows: readonly RollCallRow[], marks: readonly GradebookMarkDto[]): RollCallRow[] {
  const absence = new Set(marks.filter((mark) => mark.absence).map((mark) => mark.code));
  return rows.filter((row) => row.writable && row.markCode !== null && absence.has(row.markCode));
}

/** Причини «лише перегляд» для рядка/пари. */
export const READ_ONLY_TEXT: Readonly<Record<string, string>> = {
  PAIR_NOT_STARTED: 'Відмітити можна з початку пари.',
  SUBSTITUTE_EXPIRED: 'Строк, коли заміна може вносити відмітки, минув.',
  READ_ONLY_ROLE: 'Цю пару ви можете лише переглядати.',
  COLUMN_HIDDEN: 'Стовпець цієї пари приховано.',
  COLUMN_ORPHANED: 'Пари вже немає в розкладі.',
  OTHER_SUBGROUP: 'Це пара іншої підгрупи.',
};

export function readOnlyText(reason: string | null): string {
  return (reason && READ_ONLY_TEXT[reason]) || 'Цю пару зараз не можна відмічати.';
}

/** Ідентифікатор для `key` рядка. */
export const rowKey = (row: Pick<RollCallRow, 'student'>): string => opKey(row.student.columnId, row.student.student.id);

/**
 * Яку пару сьогодні пропонувати відмітити: ту, що йде; інакше найближчу; інакше останню минулу без відмітки.
 * null — сьогодні відмічати нічого.
 */
export function pairToMark(pairs: readonly TodayPairDto[]): TodayPairDto | null {
  return (
    pairs.find((pair) => pair.state === 'CURRENT') ??
    pairs.find((pair) => pair.state === 'NEXT') ??
    [...pairs].reverse().find((pair) => pair.state === 'PAST' && !pair.attendanceTaken) ??
    null
  );
}
