/** Підписи для екранів щоденної роботи: пари, періоди відсутності, джерела, суми. */
import type { AbsenceDto, AbsenceSource, ChangeDto, IsoDate, LessonView, ReasonCode } from '@/api/types';
import { formatDateRange, formatInstantTime, parseIsoDate, todayInKyiv } from '@/lib/date';
import { countLabel, PAIR_FORMS_GEN, REASON_CODE_HINT } from '@/lib/labels';
import { changePairs } from '@/lib/change-pairs';
import { changeSideRoom, changeSides, isJoinChange, isSplitChange, joinedText, originalSides } from '@/lib/change-sides';
import { pairOrdinalGenitive } from '@/lib/ordinal';
import { gridTeacherName, type TeacherLabel } from './teacher-label';

const PAIRS_FORMS = ['пара', 'пари', 'пар'] as const;

/** Для кого пара: «1КІ2», а коли вона лише в підгрупи — «1КІ2 (1 п/г)». */
export function cohortText({ group, subgroup }: Pick<LessonView, 'group' | 'subgroup'>): string {
  return subgroup > 0 ? `${group.code} (${subgroup} п/г)` : group.code;
}

/** Кого стосується рішення: «1КІ2 (1 п/г)», а коли воно для обох підгруп (поділ, обʼєднання) — «1КІ2». */
export function changeCohort(change: Pick<ChangeDto, 'kind' | 'group' | 'subgroup' | 'secondSubgroup' | 'joinLessonId' | 'joinedOriginal'>): string {
  const whole = change.kind === 'MERGE_SUBGROUPS' || isSplitChange(change) || isJoinChange(change);
  return cohortText({ group: change.group, subgroup: whole ? 0 : change.subgroup });
}

/** Група (з підгрупою) і пара рішення одним рядком: «1КІ2 (1 п/г), 3–4 пари» — для сповіщень і стрічки. */
export function changePlace(change: Parameters<typeof changeCohort>[0] & Parameters<typeof changePairs>[0]): string {
  return `${changeCohort(change)}, ${changePairs(change)}`;
}

/** Пара в заголовку: «1КІ2 (1 п/г), 2 пара». */
export function lessonTitle(lesson: Pick<LessonView, 'group' | 'subgroup' | 'pair'>): string {
  return `${cohortText(lesson)}, ${lesson.pair} пара`;
}

/** null — увесь день; [7, 8] → «7–8 пари»; [1, 3, 4] → «1, 3–4 пари». */
export function pairsText(pairs: readonly number[] | null | undefined): string {
  if (!pairs || pairs.length === 0) return 'увесь день';
  const sorted = [...pairs].sort((a, b) => a - b);
  const parts: string[] = [];
  let start = sorted[0] as number;
  let prev = start;
  for (const pair of [...sorted.slice(1), Number.NaN]) {
    if (pair === prev + 1) {
      prev = pair;
      continue;
    }
    parts.push(start === prev ? String(start) : `${start}–${prev}`);
    start = pair;
    prev = pair;
  }
  const single = sorted.length === 1;
  return `${parts.join(', ')} ${single ? 'пара' : 'пари'}`;
}

/**
 * Причина заміни словами для диспетчера: «взаємна заміна». Друковане скорочення («Зв.зам.») — мова аркуша,
 * його видно в самому розпорядженні.
 */
export function reasonWords(code: ReasonCode, text: string | null | undefined): string {
  if (code === 'OTHER') return text?.trim() || REASON_CODE_HINT.OTHER.toLocaleLowerCase('uk');
  return REASON_CODE_HINT[code].toLocaleLowerCase('uk');
}

export function absencePeriod(absence: Pick<AbsenceDto, 'dateFrom' | 'dateTo' | 'pairs'>): string {
  return `${formatDateRange(absence.dateFrom, absence.dateTo)}, ${pairsText(absence.pairs)}`;
}

export const ABSENCE_SOURCE_TEXT: Record<AbsenceSource, string> = {
  BOT: 'через Telegram-бота',
  WEB: 'з кабінету викладача',
  ADMIN: 'додано диспетчером',
};

/** Нерозривний пробіл між числом і словом («4 пари» не розірветься на два рядки). */
export const NBSP = String.fromCharCode(0xa0);

export function pairsCount(count: number): string {
  return countLabel(count, PAIRS_FORMS);
}

/** Після прийменника: «для 1 пари», «для 5 пар». */
export function pairsCountGenitive(count: number): string {
  return countLabel(count, PAIR_FORMS_GEN);
}

/** «Інша аудиторія: 406 → 404»; без старої — «Інша аудиторія: 404». */
function roomChangeText(before: string | undefined, after: string | undefined): string {
  if (!after) return 'Інша аудиторія';
  return before && before !== after ? `Інша аудиторія: ${before} → ${after}` : `Інша аудиторія: ${after}`;
}

/**
 * Куди йти групі, коли рішення ставить пару в іншу аудиторію: «Інша аудиторія: 413 → 208»; додаткова пара чи
 * обʼєднання підгруп — «Аудиторія 208». null — аудиторія та сама чи невідома, або про неї вже каже саме рішення
 * (заміна аудиторії, поділ на підгрупи). `first` — перше з ланцюжка опублікованих рішень (`LessonEntry.replaced`):
 * воно знає аудиторію з розкладу, а наступне рішення без своєї аудиторії лишає ту, що дало попереднє.
 */
export function movedRoomText(change: ChangeDto, first: ChangeDto = change): string | null {
  if (change.kind === 'ROOM_CHANGE' || change.kind === 'CANCEL' || change.secondSubgroup) return null;
  const room = change.new.room ?? (first === change ? null : change.original.room);
  if (!room) return null;
  const before = first.original.room;
  if (!before || isJoinChange(first)) return `Аудиторія${NBSP}${room.name}`;
  return before.id === room.id ? null : roomChangeText(before.name, room.name);
}

/** «СТП — Кренцін» без висячих тире, коли якоїсь частини немає. */
function partiesText(side: ChangeDto['new'], name: TeacherLabel): string {
  return [side.discipline?.shortName, side.teacher ? name(side.teacher) : null].filter(Boolean).join(' — ') || 'без змін у складі';
}

/**
 * Викладачі пари, поділеної на підгрупи: «Гарболінська І. В. (1 п.) / Прокопчук М. О. (2 п.)»; аудиторію — коли
 * `rooms`: «… (1 п., ауд. 11)» (1 підгрупа без вказаної — в аудиторії пари). null — зміна не ділить пару.
 */
export function splitTeachersText(
  change: Pick<ChangeDto, 'subgroup' | 'new' | 'original' | 'secondSubgroup'>,
  name: TeacherLabel,
  rooms = false,
): string | null {
  if (!change.secondSubgroup) return null;
  return changeSides(change)
    .map((side) => {
      const { subgroup, parties } = side;
      const room = rooms ? changeSideRoom(change, side) : null;
      const note = [`${subgroup}${NBSP}п.`, room ? `ауд.${NBSP}${room.name}` : null].filter(Boolean).join(', ');
      return `${parties.teacher ? name(parties.teacher) : 'Викладач'} (${note})`;
    })
    .join(' / ');
}

/**
 * Що ставить рішення, для рядка «було → стало»: «СТП · Кренцін»; поділ на підгрупи — «Ін.мова · … (1 п., ауд. 11) /
 * … (2 п., ауд. 12)».
 */
export function newSideText(change: ChangeDto, name: TeacherLabel, separator = ' · '): string {
  const split = splitTeachersText(change, name, true);
  const teacher = split ?? (change.new.teacher ? name(change.new.teacher) : null);
  // обʼєднання підгруп: нова пара — для всієї групи, а не для підгрупи, яку обрали
  const whole = isJoinChange(change) ? 'уся група' : null;
  return [change.new.discipline?.shortName, teacher, whole].filter(Boolean).join(separator) || '—';
}

/**
 * Що було на парі, для рядка «було → стало»: «СТП · Кренцін». Обʼєднання підгруп — обидві пари підгруп, однакова
 * дисципліна один раз: «Ін.мова · Крисак Л. / Харченко О.»; різні — кожна зі своїм викладачем: «Ін.мова · Крисак Л. /
 * Фізв. · Олійник».
 */
export function originalSideText(change: Pick<ChangeDto, 'original' | 'joinedOriginal'>, name: TeacherLabel, separator = ' · '): string {
  const sides = originalSides(change);
  const disciplines = joinedText(sides.map((side) => side.discipline?.shortName));
  const teachers = joinedText(sides.map((side) => (side.teacher ? name(side.teacher) : null)));
  if (sides.length > 1 && new Set(sides.map((side) => side.discipline?.id ?? null)).size > 1) {
    return sides.map((side) => [side.discipline?.shortName, side.teacher ? name(side.teacher) : null].filter(Boolean).join(separator)).join(' / ');
  }
  return [disciplines, teachers].filter(Boolean).join(separator) || '—';
}

/** Скасування доходить лише до того, хто вже знає про заміну: лист чи прохання, що ще не пішли, просто не надійдуть. */
export const CANCEL_NEWS = 'Якщо викладачу вже повідомили про заміну, він отримає й повідомлення про скасування.';

/** Обʼєднання підгруп одним рядком: обидві пари підгруп → нова пара всієї групи. */
function joinSummary(change: ChangeDto, name: TeacherLabel): string {
  const sides = originalSides(change);
  const disciplines = joinedText(sides.map((side) => side.discipline?.shortName)) ?? 'Пара';
  const teachers = joinedText(sides.map((side) => (side.teacher ? name(side.teacher) : null)));
  const before = teachers ? `${disciplines} (${teachers})` : disciplines;
  const after = [change.new.discipline?.shortName, change.new.teacher ? name(change.new.teacher) : null].filter(Boolean).join(': ') || 'Пара';
  return `${before} → ${after}${NBSP}— уся група`;
}

/**
 * Що буде з парою після рішення: «Михальчук О. І.», «Пари не буде», «Перенесено з 4-ї пари: …»,
 * «Інша аудиторія: 406 → 404». Ті самі слова, що на сторінці групи й на «Замінах».
 */
export function decisionSummary(change: ChangeDto, name: TeacherLabel = gridTeacherName): string {
  switch (change.kind) {
    case 'CANCEL':
      return 'Пари не буде';
    case 'SWAP':
      // swapFromPair — пара, з якої переставили заняття на звільнене місце (pairFrom)
      return `${change.swapFromPair !== null ? `Перенесено з ${pairOrdinalGenitive(change.swapFromPair)}${NBSP}пари` : 'Перенесено'}: ${partiesText(change.new, name)}`;
    case 'REPLACE_DISCIPLINE': {
      // поділ на підгрупи: «Ін.мова: Гарболінська І. В. (1 п.) / Прокопчук М. О. (2 п.)»
      const split = splitTeachersText(change, name);
      if (split) return `${change.new.discipline?.shortName ?? 'Пара'}: ${split}`;
      // обʼєднання підгруп: «Ін.мова (Крисак Л. / Харченко О.) → ТМС: Довгань М. І. — уся група»
      if (isJoinChange(change)) return joinSummary(change, name);
      return partiesText(change.new, name);
    }
    case 'MERGE_SUBGROUPS':
      return `${change.new.teacher ? name(change.new.teacher) : 'Викладач'}: обидві підгрупи`;
    case 'ADDITIONAL':
      return `Додаткова пара: ${partiesText(change.new, name)}`;
    case 'ROOM_CHANGE':
      return roomChangeText(change.original.room?.name, change.new.room?.name);
    case 'BLOCK':
      return `Блок пар: ${partiesText(change.new, name)}`;
    case 'DISCIPLINE_FINISHED':
      return change.new.discipline ? partiesText(change.new, name) : 'Вичитано, пари не буде';
    case 'REPLACE_TEACHER':
      return change.new.teacher ? name(change.new.teacher) : 'Без викладача';
  }
}

/**
 * Рішення там, де рядка самої пари поруч немає («Інші зміни», діалог скасування): ще й чия це пара. «Матем. ·
 * Стахова О. А. — пари не буде», «Матем. · Стахова О. А. → ФіА · Грабенко О. А.».
 */
export function changeSummary(change: ChangeDto, name: TeacherLabel): string {
  const summary = decisionSummary(change, name);
  if (isJoinChange(change) || !(change.original.discipline || change.original.teacher)) return summary;
  const before = originalSideText(change, name);
  switch (change.kind) {
    case 'CANCEL':
      return `${before} — пари не буде`;
    case 'DISCIPLINE_FINISHED':
      return change.new.discipline ? `${before} → ${newSideText(change, name)}` : `${before} — вичитано, пари не буде`;
    case 'REPLACE_TEACHER':
    case 'REPLACE_DISCIPLINE':
      return `${before} → ${newSideText(change, name)}`;
    case 'ROOM_CHANGE':
      return `${before} — ${summary.toLocaleLowerCase('uk')}`;
    case 'ADDITIONAL':
    case 'BLOCK':
    case 'SWAP':
    case 'MERGE_SUBGROUPS':
      return summary;
  }
}

const USD = new Intl.NumberFormat('uk-UA', { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', maximumFractionDigits: 2 });

/** Сума в доларах для витрат ШІ одним форматом на весь застосунок: «0,03 $», «2,00 $» — до центів. */
export function usd(value: number): string {
  return USD.format(value);
}

/**
 * Коли сталася подія (відповідь викладача тощо): сьогодні — «о 01:15», іншого дня — «14.11 о 01:15»,
 * іншого року — «14.11.2025 о 01:15». «Сьогодні» — за годинником застосунку (час стенда в dev).
 */
export function momentText(instant: string, today: IsoDate = todayInKyiv()): string {
  const time = `о ${formatInstantTime(instant)}`;
  const day = todayInKyiv(new Date(instant));
  if (day === today) return time;
  const { year, month, day: dayOfMonth } = parseIsoDate(day);
  const dayMonth = `${String(dayOfMonth).padStart(2, '0')}.${String(month).padStart(2, '0')}`;
  return `${year === parseIsoDate(today).year ? dayMonth : `${dayMonth}.${year}`} ${time}`;
}
