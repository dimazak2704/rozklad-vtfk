/**
 * Модель екранів щоденної роботи: стан пари за рішенням, групування зачеплених пар, строки підтвердження,
 * запит на зміну з обраного варіанта, стрічка подій. Чисті функції — легко тестувати й перевикористати.
 */
import type { AffectedLesson, ChangeOption } from '@/api/admin-daily';
import type {
  AbsenceDto,
  AbsenceReasonCategory,
  ApprovalMode,
  ChangeDto,
  ChangeKind,
  ChangeStatus,
  CreateChangeRequest,
  IsoDate,
  IsoInstant,
  IsoTime,
  LessonView,
  OrderSummaryDto,
  ReasonCode,
  TeacherAvailabilityDto,
  TeacherAvailabilityStatus,
  TeacherRef,
  Uuid,
} from '@/api/types';
import type { BadgeTone } from '@/components/ui';
import { changePairNumbers } from '@/lib/change-pairs';
import { changeTeachers, isJoinChange } from '@/lib/change-sides';
import { compareIsoDates, kyivClock, timeToMinutes } from '@/lib/date';
import { countLabel, durationLabel } from '@/lib/labels';
import { changePlace, pairsCount } from './format';
import { gridTeacherName, withTeacherLabel, withTeacherLabels, type TeacherLabel } from './teacher-label';

// ───────────────────────── Стан пари ─────────────────────────

export type LessonState =
  | 'uncovered'
  | 'declined'
  | 'substituteAbsent'
  | 'teacherKept'
  | 'objected'
  | 'pending'
  | 'confirmed'
  | 'cancelled'
  | 'applied';

export const LESSON_STATE: Record<LessonState, { label: string; tone: BadgeTone; needsAction: boolean }> = {
  uncovered: { label: 'Без рішення', tone: 'danger', needsAction: true },
  declined: { label: 'Відмова', tone: 'danger', needsAction: true },
  substituteAbsent: { label: 'Замінник відсутній', tone: 'danger', needsAction: true },
  teacherKept: { label: 'Без викладача', tone: 'danger', needsAction: true },
  objected: { label: 'Потрібне виправлення', tone: 'danger', needsAction: true },
  pending: { label: 'Чекає відповіді', tone: 'warning', needsAction: false },
  confirmed: { label: 'Підтверджено', tone: 'success', needsAction: false },
  cancelled: { label: 'Пари не буде', tone: 'cancel', needsAction: false },
  applied: { label: 'У розпорядженні', tone: 'accent', needsAction: false },
};

type Decision = { status: ChangeStatus; kind: ChangeKind } | null | undefined;

/** Рішення ще не внесене в розпорядження й не відхилене (як `Change.isOpen` у core). */
export function isOpenDecision(decision: Pick<NonNullable<Decision>, 'status'> | null | undefined): boolean {
  return decision?.status === 'DRAFT' || decision?.status === 'PENDING_CONFIRMATION' || decision?.status === 'CONFIRMED';
}

/**
 * Що з парою зараз: скасоване рішення означає «знову без рішення», відхилене — «потрібен інший».
 * `asSubstitute`: відсутній викладач мав замінити на цій парі іншого — неопубліковане рішення вже не
 * відбудеться (core не дасть його підтвердити чи опублікувати), його треба скасувати.
 */
export function lessonState(decision: Decision, asSubstitute = false): LessonState {
  if (!decision) return 'uncovered';
  if (asSubstitute && isOpenDecision(decision)) {
    return 'substituteAbsent';
  }
  switch (decision.status) {
    case 'CANCELLED':
      return 'uncovered';
    case 'DECLINED':
      return 'declined';
    case 'DRAFT':
    case 'PENDING_CONFIRMATION':
      return 'pending';
    case 'CONFIRMED':
      return decision.kind === 'CANCEL' ? 'cancelled' : 'confirmed';
    case 'APPLIED':
      return 'applied';
  }
}

/** Чекає відповіді викладача: дії диспетчера ще не треба, але й вирішеною пару не назвеш — викладач може змовчати. */
export function isWaiting(state: LessonState): boolean {
  return state === 'pending';
}

/** Підсумок пар: вирішено (нічого не чекаємо), чекають відповіді, потребують дії диспетчера. */
export interface ResolveTally {
  done: number;
  waiting: number;
  open: number;
  total: number;
}

export function tallyEntries(entries: readonly { state: LessonState }[]): ResolveTally {
  let waiting = 0;
  let open = 0;
  for (const { state } of entries) {
    if (LESSON_STATE[state].needsAction) open += 1;
    else if (isWaiting(state)) waiting += 1;
  }
  return { done: entries.length - waiting - open, waiting, open, total: entries.length };
}

/** За скільки хвилин до строку відповіді пара, що чекає, зʼявляється в «Що потребує рішення». */
export const PENDING_ALERT_MINUTES = 60;

/**
 * Пара чекає відповіді, а строк близько чи минув (і сама пара ще не минула): якщо викладач змовчить, група лишиться
 * без викладача — диспетчер має це бачити серед того, що потребує рішення.
 */
export function pendingNeedsAttention(
  entry: { state: LessonState; change: Pick<ChangeDto, 'confirmDeadline'> | null; item: { date: IsoDate; lesson: { endsAt: IsoTime | null } } },
  now: Date,
): boolean {
  if (!isWaiting(entry.state)) return false;
  const info = pendingInfo(entry.change?.confirmDeadline, now.getTime());
  if (!info) return false;
  if (lessonIsOver(entry.item.date, entry.item.lesson.endsAt, now)) return false;
  return info.overdue || info.minutes <= PENDING_ALERT_MINUTES;
}

/**
 * Прохання дати `date`, чий строк відповіді вже минув (як `overduePending` core для PENDING_OVERDUE), яких немає
 * серед `shown` — рядків, що їх диспетчер уже бачить. Окремі зміни без відсутності, минулі пари й рядки за межею
 * списку сюди потрапляють: про них загальне сповіщення лишається.
 */
export function overdueOutside(
  changes: Iterable<Pick<ChangeDto, 'id' | 'date' | 'status' | 'confirmDeadline'>>,
  date: IsoDate,
  shown: ReadonlySet<Uuid>,
  now: Date,
): { overdue: number; outside: number } {
  let overdue = 0;
  let outside = 0;
  for (const change of changes) {
    if (change.date !== date || change.status !== 'PENDING_CONFIRMATION') continue;
    if (!pendingInfo(change.confirmDeadline, now.getTime())?.overdue) continue;
    overdue += 1;
    if (!shown.has(change.id)) outside += 1;
  }
  return { overdue, outside };
}

/** Рішення є, але пари не буде кому провести: доки його не скасують, core не прийме іншого. */
export function mustCancelFirst(state: LessonState): boolean {
  return state === 'substituteAbsent' || state === 'teacherKept';
}

/** Рішення ще можна змінити: на пару можна обрати інший варіант. */
export function isOpen(state: LessonState): boolean {
  return state === 'uncovered' || state === 'declined';
}

// ───────────────────────── Зачеплені пари ─────────────────────────

export interface LessonEntry {
  absence: AbsenceDto;
  item: AffectedLesson;
  state: LessonState;
  /** Рішення, яке діє зараз: опубліковане могла замінити новіша зміна (тоді воно — у `replaced`). */
  change: ChangeDto | null;
  /** Опубліковані рішення, які `change` змінило чи змінює виправленням, найдавніше перше. */
  replaced?: ChangeDto[];
  /** Чинні зміни після публікації, які рішення не заміняють: інша аудиторія чи одна з кількох його пар. */
  later?: ChangeDto[];
  /** Знята рішенням пара вже знову стоїть у групи: додаткова, якою її повернули (з останнім рішенням про неї). */
  returned?: ChangeDto;
}

export interface TeacherGroup {
  absence: AbsenceDto;
  days: Array<{ date: IsoDate; entries: LessonEntry[] }>;
}

/**
 * Заперечення після публікації (NOTIFY): викладач натиснув «Не можу», а заміна вже в розпорядженні. Core її не
 * скасовує — диспетчер обирає інше рішення, яке піде у виправлення, тож пара знову потребує дії. Коли виправлення
 * вже вийшло (`supersededBy`), просити нема чого.
 */
export function isObjection(change: Pick<ChangeDto, 'status' | 'teacherAnswer' | 'supersededBy'> | null | undefined): boolean {
  return change?.status === 'APPLIED' && change.teacherAnswer === 'DECLINE' && !change.supersededBy;
}

/** Дисципліна й викладач пар, які поставило рішення: заміна аудиторії їх лишає, поділ на підгрупи дає двох. */
export function placedSides(change: ChangeDto): ChangeDto['new'][] {
  if (change.kind === 'ROOM_CHANGE') return [change.original];
  return [change.new, ...(change.secondSubgroup ? [change.secondSubgroup] : [])];
}

/**
 * Чи змінює `other` пару, яку поставило опубліковане рішення (інший викладач, інша аудиторія, «пари не буде»): така
 * зміна йде у виправлення розпорядження. id поставленої пари в рішенні немає, тож пізнаємо її за місцем і складом —
 * в одній групі на тій самій парі викладач веде одну пару. Про дві вже опубліковані зміни порядок знає core
 * (`supersededBy`), без нього — пізніша та, яку створили пізніше.
 */
export function changesPublished(published: ChangeDto, other: ChangeDto): boolean {
  if (published.status !== 'APPLIED' || other.id === published.id || other.status === 'CANCELLED') return false;
  if (published.supersededBy?.changeId === other.id) return true;
  if (other.originalLessonId === null || other.originalLessonId === published.originalLessonId) return false;
  if (other.date !== published.date || other.group.id !== published.group.id) return false;
  if (!changePairNumbers(published).includes(other.pairFrom)) return false;
  const same = placedSides(published).some(
    (side) =>
      (side.discipline ?? published.new.discipline ?? published.original.discipline)?.id === other.original.discipline?.id &&
      side.teacher?.id === other.original.teacher?.id,
  );
  return same && (other.status !== 'APPLIED' || Date.parse(other.createdAt) > Date.parse(published.createdAt));
}

/**
 * Чинні зміни про пари опублікованого рішення: спершу вже опубліковані, далі за часом. Відмова (`DECLINED`) нічого не
 * змінює — у розкладі лишається те, що в розпорядженні.
 */
export function changesAfter(published: ChangeDto, changes: Iterable<ChangeDto>): ChangeDto[] {
  return [...changes]
    .filter((other) => other.status !== 'DECLINED' && changesPublished(published, other))
    .sort((a, b) => Number(b.status === 'APPLIED') - Number(a.status === 'APPLIED') || Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

/**
 * Рішення, яке діє зараз: від опублікованого — ланцюжком змін, які його вже змінили (кожна — про пару, яку поставила
 * попередня; `replaced` — пройдені). Заміна аудиторії рішення не заміняє, а з кількох пар рішення (поділ, блок) нова
 * зміна стосується однієї — такі лишаються переліком `later`.
 */
export function currentDecision(
  decision: ChangeDto,
  changes: readonly ChangeDto[],
  passed: readonly ChangeDto[] = [],
): { change: ChangeDto; replaced: ChangeDto[]; later: ChangeDto[] } {
  const seen = [...passed, decision];
  const next = changesAfter(decision, changes).filter((other) => !seen.some((change) => change.id === other.id));
  const [first] = next;
  if (!first || placedLessons(decision) > 1) return { change: decision, replaced: [], later: next };
  const after = currentDecision(first, changes, seen);
  if (first.kind === 'ROOM_CHANGE' && after.change === first) return { change: decision, replaced: [], later: [first, ...after.later] };
  return { ...after, replaced: [decision, ...after.replaced] };
}

/** Скільки пар поставило рішення: блок і додаткові — по парі на номер, поділ — по парі на підгрупу. */
function placedLessons(change: ChangeDto): number {
  return changePairNumbers(change).length * (change.secondSubgroup ? 2 : 1);
}

/** Рішення знімає пару без заміни: «пари не буде» чи вичитана дисципліна. */
export function removesLesson(change: Pick<ChangeDto, 'kind' | 'new'>): boolean {
  return change.kind === 'CANCEL' || (change.kind === 'DISCIPLINE_FINISHED' && change.new.discipline === null);
}

/** Відкриту зміну можна перевести в іншу аудиторію. Знята пара аудиторії не має, а поділена має дві — PUT міняє лише одну. */
export function canEditRoom(change: ChangeDto): boolean {
  return isOpenDecision(change) && !removesLesson(change) && !change.secondSubgroup;
}

/**
 * Додаткові пари, поставлені на місце знятої розпорядженням: так її повертають («Повернути пару»). id знятої пари в
 * додаткової немає, тож пізнаємо за місцем: та сама група, дата, пара й підгрупа (чи вся група), створена пізніше.
 * Пару всієї групи (її могло дати обʼєднання підгруп) повертають і двома парами — по одній кожній підгрупі.
 */
function returnsOf(published: ChangeDto, changes: readonly ChangeDto[]): ChangeDto[] {
  if (published.status !== 'APPLIED' || !removesLesson(published)) return [];
  const placed = changes.filter(
    (other) =>
      other.kind === 'ADDITIONAL' &&
      other.status !== 'CANCELLED' &&
      other.status !== 'DECLINED' &&
      other.date === published.date &&
      other.group.id === published.group.id &&
      changePairNumbers(published).every((pair) => changePairNumbers(other).includes(pair)) &&
      Date.parse(other.createdAt) > Date.parse(published.createdAt),
  );
  const both = published.subgroup === 0 && [1, 2].every((subgroup) => placed.some((other) => other.subgroup === subgroup));
  return both ? placed : placed.filter((other) => other.subgroup === 0 || other.subgroup === published.subgroup);
}

/** Чим зняту пару повернули, якщо вона справді знову стоїть: повернену могли потім зняти ще раз. */
export function returnedBy(published: ChangeDto, changes: readonly ChangeDto[]): ChangeDto | null {
  const current = returnsOf(published, changes).map((other) => currentDecision(other, changes).change);
  return current.findLast((change) => !removesLesson(change)) ?? null;
}

/**
 * Чи всі пари опублікованого рішення вже вирішено інакше: `corrected` — виправлення вийшло, `prepared` — нове рішення є,
 * але ще не опубліковане; null — рішення діє (хоча б для однієї пари). Зняту пару вирішено інакше, коли її повернули.
 */
export function revisionOf(published: ChangeDto, changes: readonly ChangeDto[]): 'corrected' | 'prepared' | null {
  const returns = returnsOf(published, changes);
  if (returns.length > 0) return returns.some((other) => other.status === 'APPLIED') ? 'corrected' : 'prepared';
  // нова аудиторія рішення не заміняє — крім рішення, яке й саме лише міняло аудиторію
  const newer = changesAfter(published, changes).filter((other) => other.kind !== 'ROOM_CHANGE' || published.kind === 'ROOM_CHANGE');
  if (newer.length < placedLessons(published)) return null;
  return newer.every((other) => other.status === 'APPLIED') ? 'corrected' : 'prepared';
}

/**
 * Відкрите рішення для пари відсутнього, яке лишає на ній його самого: інша аудиторія або інша дисципліна, яку мав би
 * вести він (і одна з підгруп поділу). Його відсутності воно не вирішує (як `LessonDecisions.leavesUncovered` у core).
 */
function keepsAbsentTeacher(absence: AbsenceDto, item: AffectedLesson, change: ChangeDto | null): boolean {
  if (item.asSubstitute || !isOpenDecision(item.decision)) return false;
  if (item.decision?.kind === 'ROOM_CHANGE') return true;
  if (!change || change.originalLessonId !== item.lesson.id) return false;
  return [change.new.teacher?.id, change.secondSubgroup?.teacher?.id].includes(absence.teacher.id);
}

function entryState(absence: AbsenceDto, item: AffectedLesson, change: ChangeDto | null): LessonState {
  if (keepsAbsentTeacher(absence, item, change)) return 'teacherKept';
  // та сама пара в списку свого викладача: замінника вже теж немає (прапорець сервера; старий його не надсилає)
  const state = lessonState(item.decision, item.asSubstitute || change?.assignedTeacherAbsent === true);
  return state === 'applied' && isObjection(change) ? 'objected' : state;
}

/**
 * Кожна пара один раз: пара, чий замінник теж відсутній, є у двох відсутніх, але для дня це одна пара й одна проблема.
 * Лишаємо рядок замінника — він показує, що не так.
 */
export function distinctLessons(entries: readonly LessonEntry[]): LessonEntry[] {
  const byLesson = new Map<string, LessonEntry>();
  // опубліковану заміну вирішили ще раз через відсутність замінника: нове рішення — рядок і в нього, а пара одна
  const own = new Set(entries.flatMap((entry) => (entry.change && !entry.replaced ? [entry.change.id] : [])));
  for (const entry of entries) {
    if (entry.replaced && entry.change && own.has(entry.change.id)) continue;
    const key = lessonButtonId(entry);
    if (!byLesson.has(key) || entry.item.asSubstitute) byLesson.set(key, entry);
  }
  return [...byLesson.values()];
}

/** Зміни, які вже видно рядками пар відсутніх: рішення пари й ті, якими його змінили після публікації. */
export function decisionsInRows(entries: readonly LessonEntry[]): Set<Uuid> {
  const shown = entries.flatMap((entry) => [entry.item.decision?.changeId, entry.change?.id, ...(entry.replaced ?? []).map((change) => change.id)]);
  return new Set(shown.filter((id) => id !== undefined));
}

/**
 * Відкриті зміни, чий викладач відсутній і яких немає серед пар відсутніх: додаткові пари. Їх видно лише в «Інших
 * змінах», але не відбудуться вони так само, і розпорядження з ними core не опублікує.
 */
export function strandedChanges(entries: readonly LessonEntry[], changes: Iterable<ChangeDto>): ChangeDto[] {
  const listed = decisionsInRows(entries);
  return [...changes].filter((change) => change.assignedTeacherAbsent === true && !listed.has(change.id));
}

/**
 * Чи є після цієї відмови новіше рішення про те саме місце. Рахуємо, як панель core (`DailySubstitutionSummary`): про пару
 * розкладу її закриває будь-яке чинне рішення (або новіша відмова — тоді чекає лише вона), про додаткову — пізніша зміна
 * на тій самій парі групи.
 */
export function refusalSettledBy(declined: ChangeDto, other: ChangeDto): boolean {
  if (other.id === declined.id || other.status === 'CANCELLED') return false;
  const age = Date.parse(other.createdAt) - Date.parse(declined.createdAt);
  if (declined.originalLessonId !== null) {
    return other.originalLessonId === declined.originalLessonId && (other.status !== 'DECLINED' || age > 0);
  }
  return (
    other.status !== 'DECLINED' &&
    age >= 0 &&
    other.date === declined.date &&
    other.group.id === declined.group.id &&
    other.pairFrom === declined.pairFrom &&
    other.subgroup === declined.subgroup
  );
}

/** Заперечення проти зміни поза рядками відсутніх (додаткова пара, ручна заміна), після якого ще ніхто нічого не вирішив. */
export function isOpenObjection(change: ChangeDto, changes: readonly ChangeDto[]): boolean {
  return isObjection(change) && changesAfter(change, changes).every((other) => other.kind === 'ROOM_CHANGE');
}

function covers(absence: AbsenceDto, change: Pick<ChangeDto, 'date' | 'pairFrom' | 'pairTo'>): boolean {
  return (
    compareIsoDates(absence.dateFrom, change.date) <= 0 &&
    compareIsoDates(change.date, absence.dateTo) <= 0 &&
    (absence.pairs === null || changePairNumbers(change).some((pair) => absence.pairs?.includes(pair)))
  );
}

/**
 * Чи видно рішення рядком пари відсутнього. Без відсутності — ні; а якщо її скасували чи вкоротили вже після публікації,
 * рішення лишається в розпорядженні, а рядка в нього немає.
 */
export function absenceHolds(change: Pick<ChangeDto, 'absenceId' | 'date' | 'pairFrom' | 'pairTo'>, absences: readonly AbsenceDto[]): boolean {
  return change.absenceId !== null && absences.some((absence) => absence.id === change.absenceId && covers(absence, change));
}

/**
 * Відмови, яких немає серед пар відсутніх (додаткова пара, ручна заміна) і після яких ще ніхто нічого не вирішив, —
 * до публікації й після неї: пара не відбудеться, доки диспетчер не обере іншого викладача чи не прибере зміну.
 * Відмову від нового рішення, поки сама пара в рядку й так просить дії, вдруге не рахуємо.
 */
export function refusedChanges(entries: readonly LessonEntry[], changes: Iterable<ChangeDto>, absences: readonly AbsenceDto[]): ChangeDto[] {
  const all = [...changes];
  const listed = decisionsInRows(entries);
  const asking = entries.flatMap((entry) => (entry.change && LESSON_STATE[entry.state].needsAction ? [entry.change] : []));
  return all.filter((change) => {
    if (listed.has(change.id)) return false;
    if (change.status !== 'DECLINED') return !absenceHolds(change, absences) && isOpenObjection(change, all);
    return !all.some((other) => refusalSettledBy(change, other)) && !asking.some((published) => changesPublished(published, change));
  });
}

/** Ті з них, які мав би провести саме цей відсутній. */
export function strandedOf(absence: AbsenceDto, stranded: readonly ChangeDto[]): ChangeDto[] {
  return stranded.filter((change) => [change.new.teacher?.id, change.secondSubgroup?.teacher?.id].includes(absence.teacher.id) && covers(absence, change));
}

/** Підсумок разом зі змінами поза списком пар, які лишилися без викладача: кожна їхня пара — ще одна невирішена. */
export function tallyWith(entries: readonly LessonEntry[], outside: readonly ChangeDto[]): ResolveTally {
  const tally = tallyEntries(entries);
  const pairs = outside.reduce((sum, change) => sum + changePairNumbers(change).length, 0);
  return { ...tally, open: tally.open + pairs, total: tally.total + pairs };
}

export function toEntries(absence: AbsenceDto, items: readonly AffectedLesson[], changes: ReadonlyMap<Uuid, ChangeDto>): LessonEntry[] {
  const all = [...changes.values()];
  return items.map((item) => {
    const decision = item.decision ? (changes.get(item.decision.changeId) ?? null) : null;
    if (decision?.status !== 'APPLIED') return { absence, item, state: entryState(absence, item, decision), change: decision };
    const { change, replaced, later } = currentDecision(decision, all);
    const returned = returnedBy(change, all);
    const more = { ...(later.length > 0 ? { later } : {}), ...(returned ? { returned } : {}) };
    if (change === decision) return { absence, item, state: entryState(absence, item, decision), change, ...more };
    const state = lessonState(change, change.assignedTeacherAbsent === true);
    return { absence, item, state: state === 'applied' && isObjection(change) ? 'objected' : state, change, replaced, ...more };
  });
}

/**
 * Чи останній запис історії — відповідь викладача (для живого тосту диспетчеру): відповідь на прохання
 * (PENDING → CONFIRMED | DECLINED) або на повідомлення NOTIFY («Підтверджую» — статус той самий, «Не можу» до
 * розпорядження — CONFIRMED → DECLINED, після — APPLIED → APPLIED).
 */
export function teacherAnswered(from: ChangeStatus | null, to: ChangeStatus, mode: ApprovalMode): boolean {
  if (from === 'PENDING_CONFIRMATION') return to === 'CONFIRMED' || to === 'DECLINED';
  if (mode !== 'NOTIFY') return false;
  return (from === 'CONFIRMED' && (to === 'CONFIRMED' || to === 'DECLINED')) || (from === 'APPLIED' && to === 'APPLIED');
}

/**
 * Тост диспетчеру про відповідь викладача (з кабінету чи з Telegram — однаково). Відмова від зміни без
 * відсутності (додаткова пара, ручна заміна) — інша дорога: варіантів сервера там немає, зміна чекає в «Інших
 * змінах» на іншого викладача.
 */
export function answerToast(
  change: Pick<ChangeDto, 'status' | 'teacherAnswer' | 'supersededBy' | 'approvalMode' | 'absenceId'> & Parameters<typeof changePlace>[0],
  teacher: string,
): { tone: 'warning' | 'success'; text: string } {
  const where = `${changePlace(change)}`;
  if (isObjection(change)) return { tone: 'warning', text: `${teacher} не може (${where}), а заміна вже в розпорядженні — потрібне виправлення` };
  if (change.status === 'DECLINED' && change.absenceId === null) {
    return { tone: 'warning', text: `Відмова: ${teacher} (${where}) — в «Інших змінах» оберіть іншого викладача або приберіть зміну` };
  }
  if (change.status === 'DECLINED') return { tone: 'warning', text: `Відмова: ${teacher} (${where}) — оберіть інший варіант` };
  return { tone: 'success', text: `Заміну підтверджено: ${teacher} (${where})` };
}

/**
 * Відповідь викладача на повідомлення NOTIFY для рядка й картки рішення: `null` — режим інший або відповіді ще
 * немає (у NOTIFY — `waiting`).
 */
export function noticeAnswer(change: ChangeDto | null | undefined): 'waiting' | 'ok' | 'cannot' | null {
  if (!change || change.approvalMode !== 'NOTIFY') return null;
  if (change.teacherAnswer === 'CONFIRM') return 'ok';
  if (change.teacherAnswer === 'DECLINE') return 'cannot';
  return change.status === 'CONFIRMED' || change.status === 'APPLIED' ? 'waiting' : null;
}

/** Пари за викладачем (відсутністю), усередині — за датою; порядок як у списку відсутностей. */
export function groupByTeacher(entries: readonly LessonEntry[]): TeacherGroup[] {
  const groups = new Map<Uuid, TeacherGroup>();
  for (const entry of entries) {
    let group = groups.get(entry.absence.id);
    if (!group) {
      group = { absence: entry.absence, days: [] };
      groups.set(entry.absence.id, group);
    }
    let day = group.days.find((d) => d.date === entry.item.date);
    if (!day) {
      day = { date: entry.item.date, entries: [] };
      group.days.push(day);
    }
    day.entries.push(entry);
  }
  for (const group of groups.values()) group.days.sort((a, b) => a.date.localeCompare(b.date));
  return [...groups.values()];
}

export type LessonFilter = 'all' | 'action' | 'pending' | 'declined' | 'done';

export const LESSON_FILTERS: ReadonlyArray<{ value: LessonFilter; label: string }> = [
  { value: 'all', label: 'Усі' },
  { value: 'action', label: 'Без рішення' },
  { value: 'pending', label: 'Чекають' },
  { value: 'declined', label: 'Відмови' },
  { value: 'done', label: 'Готово' },
];

export function matchesFilter(state: LessonState, filter: LessonFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'action':
      return LESSON_STATE[state].needsAction;
    case 'pending':
      return state === 'pending';
    case 'declined':
      return state === 'declined' || state === 'objected';
    case 'done':
      return state === 'confirmed' || state === 'cancelled' || state === 'applied';
  }
}

/** Фільтр з адреси (посилання з панелі: `?filter=uncovered|pending|declined`). */
export function filterFromParam(value: string | null): LessonFilter {
  if (value === 'uncovered' || value === 'action') return 'action';
  if (value === 'pending' || value === 'declined' || value === 'done') return value;
  return 'all';
}

// ───────────────────────── Строк підтвердження ─────────────────────────

export interface PendingInfo {
  overdue: boolean;
  /** Хвилин до строку (або після нього, якщо прострочено). */
  minutes: number;
  label: string;
}

/**
 * Чи пара вже скінчилася на годиннику застосунку (на стенді — серверному), як `lessonOver` у core: давніший день
 * або сьогодні після кінця пари за дзвінками. Без часу кінця (немає профілю дзвінків) сьогоднішня пара не вважається
 * минулою — так само вирішує core. Тоді просити викладача вже запізно: core відповідає 422 CHANGE_LESSON_OVER.
 */
export function lessonIsOver(date: IsoDate, endsAt: IsoTime | null | undefined, now: Date): boolean {
  const clock = kyivClock(now);
  if (date !== clock.date) return compareIsoDates(date, clock.date) < 0;
  return endsAt ? timeToMinutes(endsAt) * 60 <= clock.minutes * 60 + clock.seconds : false;
}

export function pendingInfo(deadline: IsoInstant | null | undefined, nowMs: number): PendingInfo | null {
  if (!deadline) return null;
  const diff = Date.parse(deadline) - nowMs;
  const minutes = Math.max(0, Math.round(Math.abs(diff) / 60_000));
  if (diff >= 0) return { overdue: false, minutes, label: minutes < 1 ? 'строк спливає' : `ще ${durationLabel(minutes)}` };
  return { overdue: true, minutes, label: minutes < 1 ? 'строк минув' : `прострочено ${durationLabel(minutes)}` };
}

// ───────────────────────── Варіанти → запит ─────────────────────────

/** Причина за замовчуванням: відрядження друкують «Відр.», решту — «Відп.» (DOMAIN §7). */
export function defaultReason(category: AbsenceReasonCategory | undefined): ReasonCode {
  return category === 'BUSINESS_TRIP' ? 'BUSINESS_TRIP' : 'ABSENT';
}

/**
 * Причина, яку підставляємо під обраний варіант, доки диспетчер не змінив її сам: інша дисципліна групи —
 * «Зв.зам.» (так друкують 9 з 10 таких замін), скасування — «Відп.», решта — за причиною відсутності.
 */
export function reasonForOption(kind: ChangeKind | null | undefined, category: AbsenceReasonCategory | undefined): ReasonCode {
  if (kind === 'REPLACE_DISCIPLINE') return 'MUTUAL';
  if (kind === 'CANCEL') return 'ABSENT';
  return defaultReason(category);
}

export interface PickContext {
  date: IsoDate;
  lesson: AffectedLesson['lesson'];
  absenceId: Uuid | null;
  reasonCode: ReasonCode;
  reasonText: string | null;
}

function baseRequest(kind: ChangeKind, ctx: PickContext): CreateChangeRequest {
  return {
    kind,
    date: ctx.date,
    pairFrom: ctx.lesson.pair,
    groupId: ctx.lesson.group.id,
    subgroup: ctx.lesson.subgroup,
    originalLessonId: ctx.lesson.id,
    reasonCode: ctx.reasonCode,
    reasonText: ctx.reasonCode === 'OTHER' ? ctx.reasonText : null,
    absenceId: ctx.absenceId,
  };
}

/**
 * Запит на сервер для обраного варіанта. Аудиторія — та, яку запропонував сервер (`suggestedRoom`:
 * група йде до викладача). null — варіант неповний (сервер не дав потрібних полів) або цей вид
 * зі списку варіантів не створюється (відпрацювання — окрема ручна дія).
 */
export function requestForOption(option: ChangeOption, ctx: PickContext): CreateChangeRequest | null {
  const base = baseRequest(option.kind, ctx);
  const room = option.suggestedRoom ? { newRoomId: option.suggestedRoom.id } : {};
  switch (option.kind) {
    case 'REPLACE_DISCIPLINE':
      return option.teacher && option.discipline
        ? { ...base, newTeacherId: option.teacher.id, newDisciplineId: option.discipline.id, ...room }
        : null;
    case 'MERGE_SUBGROUPS':
      // викладача й дисципліну core бере з пари іншої підгрупи: newTeacherId/newDisciplineId не надсилаємо
      return option.swapLesson ? { ...base, swapLessonId: option.swapLesson.id, ...room } : null;
    case 'SWAP':
      return option.swapLesson ? { ...base, swapLessonId: option.swapLesson.id } : null;
    case 'CANCEL':
      return base;
    case 'REPLACE_TEACHER':
      // сервер його вже не пропонує; лишається для сумісності зі старими відповідями
      return option.teacher ? { ...base, newTeacherId: option.teacher.id } : null;
    case 'ADDITIONAL':
    case 'ROOM_CHANGE':
    case 'BLOCK':
    case 'DISCIPLINE_FINISHED':
      return null;
  }
}

/**
 * Ручне призначення (виняток, «Інший викладач…»): та сама дисципліна — REPLACE_TEACHER; своя дисципліна групи
 * (`disciplineId` інша, ніж у пари) — REPLACE_DISCIPLINE, «Зв.зам.». Аудиторію для своєї дисципліни обирає сервер
 * (своя аудиторія замінника, якщо вільна).
 */
export function manualTeacherRequest(teacherId: Uuid, ctx: PickContext, disciplineId: Uuid | null = null): CreateChangeRequest {
  if (disciplineId && disciplineId !== ctx.lesson.discipline.id) {
    return { ...baseRequest('REPLACE_DISCIPLINE', ctx), newTeacherId: teacherId, newDisciplineId: disciplineId };
  }
  return { ...baseRequest('REPLACE_TEACHER', ctx), newTeacherId: teacherId };
}

/** Стабільний ключ варіанта (для списків, вибору й стану «призначаємо…»). */
export function optionKey(option: ChangeOption): string {
  return [option.kind, option.teacher?.id, option.discipline?.id, option.swapLesson?.id].join('|');
}

/** id кнопки пари в списку: за ним J/K переводять фокус і прокручують список. */
export function lessonButtonId(entry: { item: { date: IsoDate; lesson: { id: Uuid } } }): string {
  return `lesson-${entry.item.date}-${entry.item.lesson.id}`;
}

/** id кнопки вибору варіанта: клавіші 1–9 обирають варіант і переводять на нього фокус (Enter — дія). */
export function optionButtonId(lessonId: Uuid, index: number): string {
  return `option-${lessonId}-${index}`;
}

// ───────────────────────── Подання варіантів ─────────────────────────

/** Скільки варіантів видно одразу; решта — за «Ще варіанти». */
export const VISIBLE_OPTIONS = 3;
/** Чипів у рядку не більше трьох: перша причина, перше «⚠», ще один. */
export const MAX_ROW_CHIPS = 3;

/** Підпис виду над назвою варіанта. */
export const OPTION_KIND_LABEL: Partial<Record<ChangeKind, string>> = {
  REPLACE_DISCIPLINE: 'Інша дисципліна групи',
  MERGE_SUBGROUPS: 'Обʼєднання підгруп',
  SWAP: 'Перестановка',
  CANCEL: 'Скасування',
  REPLACE_TEACHER: 'Інший викладач',
};

/**
 * Назва варіанта — лише дія. Обʼєднання — «Обʼєднати підгрупи»: хто веде обидві й де, стоїть рядком нижче
 * (`optionFacts`). Решта — назва сервера, а викладача в ній («КМ — Колесник А.») пишемо так само, як усюди
 * в панелі («Колесник А. І.»).
 */
export function optionTitle(option: ChangeOption, name: TeacherLabel = gridTeacherName): string {
  if (option.kind === 'MERGE_SUBGROUPS' && option.teacher) return 'Обʼєднати підгрупи';
  return withTeacherLabel(option.title, option.teacher ?? option.swapLesson?.teacher, name);
}

/** Кого призначає варіант, чия назва викладача не називає: «Обʼєднати підгрупи», «Переставити 4 пару (Матем.) на 1». */
function unnamedTeacher(option: ChangeOption): TeacherRef | null {
  if (option.kind === 'MERGE_SUBGROUPS') return option.teacher;
  return option.kind === 'SWAP' ? (option.swapLesson?.teacher ?? option.teacher) : null;
}

/** Факт варіанта для рядка під назвою: викладач чи аудиторія. */
export interface OptionFact {
  kind: 'teacher' | 'room';
  text: string;
}

/**
 * Хто й де — зі структурних полів, а не з речень сервера: для обʼєднання — викладач, що візьме обидві підгрупи,
 * і аудиторія іншої підгрупи; для перестановки — чия це пара (йому піде прохання); для іншої дисципліни — аудиторія
 * замінника (викладач уже в назві). Без аудиторії лишається тільки те, що відомо.
 */
export function optionFacts(option: ChangeOption, name: TeacherLabel = gridTeacherName): OptionFact[] {
  const facts: OptionFact[] = [];
  const teacher = unnamedTeacher(option);
  if (teacher) facts.push({ kind: 'teacher', text: name(teacher) });
  const room = option.suggestedRoom?.name;
  if (room && (option.kind === 'REPLACE_DISCIPLINE' || option.kind === 'MERGE_SUBGROUPS')) facts.push({ kind: 'room', text: `ауд. ${room}` });
  return facts;
}

/** Назва варіанта одним рядком там, де місця на два рядки немає (список плану дня): «Обʼєднати підгрупи — Харченко О. А.». */
export function optionLabel(option: ChangeOption, name: TeacherLabel = gridTeacherName): string {
  const title = optionTitle(option, name);
  const teacher = unnamedTeacher(option);
  return teacher ? `${title} — ${name(teacher)}` : title;
}

/** Скільки причин сервера видно в рядку варіанта одразу; решта — під «Чому цей варіант». */
export const INLINE_REASONS = 2;

/**
 * Причини варіанта: що видно в рядку одразу (`inline`) і що — під «Чому цей варіант» (`why`). Причина
 * обʼєднання лише переказує дію («Харченко О. А. уже веде Ін.мова для 2 підгрупи — візьме обидві»), а хто й де —
 * уже в назві й рядку під нею, тож у рядку її не повторюємо. Застереження не ховаємо ніколи (`optionNotes`).
 */
export function optionReasons(option: ChangeOption, name: TeacherLabel = gridTeacherName): { inline: string[]; why: string[] } {
  const { reasons } = optionNotes(option, name);
  const inline = option.kind === 'MERGE_SUBGROUPS' && option.teacher ? 0 : INLINE_REASONS;
  return { inline: reasons.slice(0, inline), why: reasons.slice(inline) };
}

export interface OptionChip {
  text: string;
  warning: boolean;
}

/**
 * Причини й застереження варіанта з тим самим підписом викладача, що й у назві: сервер пише коротку форму
 * («Харченко О.А. уже веде Ін.мова»), а панель — «Харченко О. А.».
 */
export function optionNotes(option: ChangeOption, name: TeacherLabel = gridTeacherName): { reasons: string[]; warnings: string[] } {
  const teachers = [option.teacher, option.swapLesson?.teacher];
  return {
    reasons: option.reasons.map((text) => withTeacherLabels(text, teachers, name)),
    warnings: option.warnings.map((text) => withTeacherLabels(text, teachers, name)),
  };
}

/** Чипи рядка: перша причина, перше «⚠», далі ще один (наступна причина або «⚠»). Решта — у «Чому?». */
export function rowChips(option: ChangeOption, name: TeacherLabel = gridTeacherName): OptionChip[] {
  const notes = optionNotes(option, name);
  const reasons = notes.reasons.map((text) => ({ text, warning: false }));
  const warnings = notes.warnings.map((text) => ({ text, warning: true }));
  const chips: OptionChip[] = [];
  const firstReason = reasons.shift();
  const firstWarning = warnings.shift();
  if (firstReason) chips.push(firstReason);
  if (firstWarning) chips.push(firstWarning);
  for (const chip of [...reasons, ...warnings]) {
    if (chips.length >= MAX_ROW_CHIPS) break;
    chips.push(chip);
  }
  return chips;
}

/** Чи призначає варіант викладача (тоді в режимі «з підтвердженням» йому йде прохання підтвердити). */
export function assignsTeacher(option: Pick<ChangeOption, 'kind' | 'teacher'>): boolean {
  return option.kind !== 'CANCEL' && option.teacher !== null;
}

/**
 * Напис кнопки дії. Прохання надсилаємо лише в режимі CONFIRM; будь-який інший режим (AUTO, NOTIFY)
 * призначає одразу. Поки налаштування не завантажились — теж «Призначити»: це лише напис, статус
 * зміни визначає сервер.
 */
export function actionLabel(option: Pick<ChangeOption, 'kind' | 'teacher'>, approvalMode: string | null | undefined, unreached = false): string {
  return assignsTeacher(option) ? assignLabel(approvalMode, unreached) : 'Застосувати';
}

/**
 * Режим погодження для написів дій конкретної пари. На минулу пару core нікого не просить, а підтверджує
 * зміну одразу (CONFIRM діє лише до кінця пари), тож напис має бути «Призначити», а не «Надіслати прохання».
 */
export function lessonApprovalMode(approvalMode: string | null | undefined, lessonOver: boolean): string | null | undefined {
  return lessonOver && approvalMode === 'CONFIRM' ? 'AUTO' : approvalMode;
}

/**
 * Напис дії, що призначає викладача: у режимі CONFIRM — «Надіслати прохання», а коли воно до викладача не дійде
 * (`unreached`) — «Запропонувати»: рішення чекатиме згоди, про яку диспетчер домовиться сам.
 */
export function assignLabel(approvalMode: string | null | undefined, unreached = false): string {
  if (approvalMode !== 'CONFIRM') return 'Призначити';
  return unreached ? 'Запропонувати' : 'Надіслати прохання';
}

/**
 * Напис кнопки плану дня: «Запропонувати всі (3)» у режимі CONFIRM, інакше «Призначити всі (3)». Без «надіслати»:
 * у плані бувають і викладачі, до яких прохання не дійде, і пари, яких не буде.
 */
export function planActionLabel(count: number, approvalMode: string | null | undefined): string {
  return `${approvalMode === 'CONFIRM' ? 'Запропонувати всі' : 'Призначити всі'} (${count})`;
}

/** Заголовок над списком: рекомендація є лише тоді, коли сервер явно позначив перший варіант. */
export function optionsHeading(options: readonly ChangeOption[], past: boolean): string | null {
  if (past) return 'Заняття вже минуло — позначте, що було насправді.';
  if (options.length > 1 && !options[0]?.recommended) return 'Рівноцінні варіанти — оберіть самі';
  return null;
}

/**
 * Який варіант обрано: явний вибір диспетчера, а без нього — рекомендований сервером перший (його блок
 * розгорнутий одразу, з єдиною головною дією). Без рекомендації нічого не обрано: варіанти рівноцінні.
 * Явний вибір, якого в списку вже немає, рекомендованим не підміняємо: інакше кнопка дії під рукою вела б до іншого викладача.
 */
export function effectiveOptionKey(options: readonly ChangeOption[], selectedKey: string | null): string | null {
  if (selectedKey !== null) return options.some((option) => optionKey(option) === selectedKey) ? selectedKey : null;
  const first = options[0];
  return first?.recommended ? optionKey(first) : null;
}

/** Підзаголовок групи варіантів за смугою сервера (DOMAIN §7), реченням і без номерів. */
export function bandHeading(band: ChangeOption['band']): string {
  if (band === 'CAUTION') return 'З нюансами';
  if (band === 'LAST') return 'Крайній випадок';
  return 'Теж підходить';
}

/** У групи немає вільного викладача іншої дисципліни й нікого, хто взяв би обидві підгрупи. */
export function poolIsEmpty(options: readonly ChangeOption[]): boolean {
  return !options.some((option) => option.kind === 'REPLACE_DISCIPLINE' || option.kind === 'MERGE_SUBGROUPS');
}

export const EMPTY_POOL_TEXT = 'На цю пару немає вільних викладачів групи.';

/**
 * Стан викладача на парі словами (рід невідомий, тож де можна — без нього). Вільний — з його іншими
 * парами цього дня, якщо core їх надіслав: «Вільний(а). Цього дня має 2-гу пару».
 */
export function availabilityLabel(item: Pick<TeacherAvailabilityDto, 'status' | 'detail'>): string {
  const labels: Record<TeacherAvailabilityStatus, string> = {
    FREE: item.detail ? `Вільний(а). ${item.detail}` : 'Вільний(а)',
    BUSY: item.detail ? `Зайнятий(а): ${item.detail}` : 'Зайнятий(а)',
    ABSENT: 'Відсутній(я)',
    UNAVAILABLE: 'Недоступний(а) в цей час',
    DECLINED: item.detail ? `Відмова о ${item.detail}` : 'Відмова',
  };
  return labels[item.status];
}

/** Обране в плані: пара й варіант (без «не вирішувати»). */
export interface PlanChoice {
  lesson: LessonView;
  option: ChangeOption;
}

const REQUEST_FORMS = ['прохання', 'прохання', 'прохань'] as const;

/**
 * Хто відмовився від пари, крім того, про кого вже сказано в рядку пари («Кренцін М. Д. відмовився о 10:30»):
 * одна відмова — одне речення в одному місці, а панель варіантів додає лише давніші.
 */
export function otherDecliners<D extends { teacher: { id: Uuid } }>(
  declined: readonly D[],
  entry: Pick<LessonEntry, 'state' | 'change'>,
): { earlier: D[]; lastShownInList: boolean } {
  const last = entry.state === 'declined' ? entry.change?.new.teacher?.id : undefined;
  return {
    earlier: declined.filter((d) => d.teacher.id !== last),
    lastShownInList: last !== undefined,
  };
}

/** Підсумок перед дією: кому піде прохання (CONFIRM) чи кого призначимо, і скільки пар скасуємо. */
export function planSummary(choices: readonly PlanChoice[], approvalMode: string | null | undefined, name: TeacherLabel = gridTeacherName): string[] {
  const assigned = choices.flatMap(({ option }) => (assignsTeacher(option) && option.teacher ? [option.teacher] : []));
  // викладача з кількома парами називаємо один раз: «Крисак Л. В. (2 пари)»
  const teachers = [...new Map(assigned.map((teacher) => [teacher.id, teacher])).values()].map((teacher) => {
    const pairs = assigned.filter((other) => other.id === teacher.id).length;
    return pairs > 1 ? `${name(teacher)} (${pairsCount(pairs)})` : name(teacher);
  });
  const cancels = choices.filter((c) => c.option.kind === 'CANCEL').length;
  const lines: string[] = [];
  if (assigned.length > 0) {
    lines.push(
      approvalMode === 'CONFIRM'
        ? `${countLabel(assigned.length, REQUEST_FORMS)} на підтвердження: ${teachers.join(', ')}`
        : `Призначимо: ${teachers.join(', ')}`,
    );
  }
  if (cancels > 0) lines.push(`Пар не буде: ${cancels}`);
  return lines;
}

// ───────────────────────── Стрічка подій ─────────────────────────

export type FeedKind = 'absence' | 'request' | 'confirmed' | 'declined' | 'cancelled' | 'applied' | 'reminder' | 'order';

export interface FeedItem {
  id: string;
  /** id зміни, відсутності чи розпорядження, з якого подія (для підсвічування живих оновлень). */
  sourceId: Uuid;
  at: IsoInstant;
  kind: FeedKind;
  text: string;
  /** Куди веде пункт (сторінка й параметри). */
  href: string | null;
}

/**
 * Куди веде подія зміни: на дату заняття й саму пару (`lesson` — id вихідної пари, а не зміни), з id зміни
 * як запасною ціллю — коли пари вже немає серед пар відсутніх чи її не було (додаткова пара, своя аудиторія).
 * Пару ніколи не підбираємо за текстом, прізвищем чи місцем у списку.
 */
export function changeHref(change: Pick<ChangeDto, 'id' | 'date' | 'originalLessonId'>): string {
  const params = new URLSearchParams({ date: change.date });
  if (change.originalLessonId) params.set('lesson', change.originalLessonId);
  params.set('change', change.id);
  return `/admin/changes?${params.toString()}`;
}

/**
 * Пара відсутнього на «Замінах»: її власна дата (а не дата екрана, звідки ведемо), сама пара й відсутність —
 * одну пару можуть зачепити дві відсутності, тож відкривається рядок саме цієї.
 */
export function lessonHref(entry: Pick<LessonEntry, 'absence' | 'item'>): string {
  const params = new URLSearchParams({ date: entry.item.date, lesson: entry.item.lesson.id, absence: entry.absence.id });
  return `/admin/changes?${params.toString()}`;
}

/** Розпорядження з події: дата й сам документ (на дату їх буває кілька — основне, доповнення, чернетка). */
export function orderHref(order: Pick<OrderSummaryDto, 'id' | 'date'>): string {
  return `/admin/orders?${new URLSearchParams({ date: order.date, order: order.id }).toString()}`;
}

/**
 * «4КІ1, 3 пара (ДК)»: число з «пара» й дисципліна не розриваються між рядками («3 / пара»). Дисципліна — та, яку
 * веде названий поруч викладач: нова поруч із новим; без викладача (`named: false`) — та, що стояла в розкладі.
 */
function changeLine(change: ChangeDto, named = true): string {
  const before = change.original.discipline;
  const after = change.new.discipline;
  const discipline = (named && change.new.teacher ? (after ?? before) : (before ?? after))?.shortName ?? '';
  // обʼєднання підгруп: пару міняють обидві підгрупи, а не лише та, яку обрали
  const whole = isJoinChange(change) ? ', обидві підгрупи' : '';
  return `${changePlace(change)}${discipline ? `\u00a0(${discipline})` : ''}${whole}`;
}

/** Що сталося, коли рішення набуло чинності: зняту пару, іншу аудиторію й відповідь викладача названо своїми словами. */
function confirmedText(change: ChangeDto, who: string, actor: string): string {
  if (change.kind === 'CANCEL') return `Пари не буде: ${changeLine(change, false)}`;
  const line = `${who}${changeLine(change)}`;
  if (removesLesson(change)) return `Вичитано: ${line}`;
  if (change.kind === 'ROOM_CHANGE') return `Інша аудиторія: ${line}`;
  return change.new.teacher && actor === change.new.teacher.shortName ? `Підтверджено викладачем: ${line}` : `Підтверджено: ${line}`;
}

/** Події дня зі змін (історія станів), відсутностей і опублікованих розпоряджень — найновіші першими. */
export function buildFeed(
  changes: readonly ChangeDto[],
  absences: readonly AbsenceDto[],
  orders: readonly OrderSummaryDto[],
  date: IsoDate,
  name: TeacherLabel = gridTeacherName,
): FeedItem[] {
  const items: FeedItem[] = [];
  for (const absence of absences) {
    if (!absence.createdAt) continue;
    const via = absence.source === 'BOT' ? ' (через Telegram-бота)' : absence.source === 'WEB' ? ' (з кабінету)' : '';
    items.push({
      id: `absence:${absence.id}`,
      sourceId: absence.id,
      at: absence.createdAt,
      kind: 'absence',
      text: `Відсутність: ${name(absence.teacher)}${via}`,
      href: `/admin/changes?${new URLSearchParams({ date, absence: absence.id }).toString()}`,
    });
  }
  for (const change of changes) {
    // після «Не можу» на опубліковану заміну core відповідей не приймає, тож заперечення — останній такий запис
    const objection = change.teacherAnswer === 'DECLINE' ? change.history.findLastIndex((h) => h.from === 'APPLIED' && h.to === 'APPLIED') : -1;
    change.history.forEach((entry, index) => {
      // хто веде пару: новий викладач, а коли зміна його не міняє (аудиторія, вичитана дисципліна) — свій
      const person = change.new.teacher ?? change.original.teacher;
      // пара, поділена на підгрупи, — обидва викладачі: «Гарболінська І. В. / Прокопчук М. О.»
      const split = changeTeachers(change);
      const teacher = change.secondSubgroup && split.length > 1 ? split.map((t) => name(t)).join(' / ') : person ? name(person) : null;
      const who = teacher ? `${teacher} — ` : '';
      let kind: FeedKind | null = null;
      let text = '';
      if (index === objection) {
        // NOTIFY: «Не можу» після публікації — розпорядження лишається, потрібне виправлення
        kind = 'declined';
        text = `Не може, потрібне виправлення: ${who}${changeLine(change)}`;
      } else if (entry.from === entry.to && (entry.to === 'CONFIRMED' || entry.to === 'APPLIED')) {
        kind = 'confirmed';
        text = `Підтверджено викладачем: ${who}${changeLine(change)}`;
      } else if (entry.from === null && entry.to === 'CONFIRMED' && change.approvalMode === 'NOTIFY') {
        kind = 'confirmed';
        text = `Призначено: ${who}${changeLine(change)}`;
      } else if (entry.to === 'PENDING_CONFIRMATION' && entry.from === 'PENDING_CONFIRMATION') {
        kind = 'reminder';
        text = `Нагадування: ${who}${changeLine(change)}`;
      } else if (entry.to === 'PENDING_CONFIRMATION') {
        kind = 'request';
        text = `Прохання підтвердити: ${who}${changeLine(change)}`;
      } else if (entry.to === 'CONFIRMED') {
        kind = 'confirmed';
        text = confirmedText(change, who, entry.actor);
      } else if (entry.to === 'DECLINED') {
        kind = 'declined';
        text = `Відмова: ${who}${changeLine(change)}`;
      } else if (entry.to === 'CANCELLED') {
        kind = 'cancelled';
        // закрита відмова (напр. пара більше не входить у відсутність) — не скасоване рішення: пару вже може вести хтось інший
        text = entry.from === 'DECLINED' ? `Відмову закрито: ${who}${changeLine(change)}` : `Рішення скасовано: ${changeLine(change, false)}`;
      }
      if (kind) items.push({ id: `change:${change.id}:${index}`, sourceId: change.id, at: entry.at, kind, text, href: changeHref(change) });
    });
  }
  for (const order of orders) {
    if (order.status !== 'PUBLISHED' || !order.publishedAt) continue;
    const amendment = order.kind === 'AMENDMENT';
    // сервер знає лише останнє виправлення: воно й каже, що пізніші рішення вже в документі
    if (order.correctedAt) {
      items.push({
        id: `order:${order.id}:corrected`,
        sourceId: order.id,
        at: order.correctedAt,
        kind: 'order',
        text: `Виправлення ${amendment ? 'доповнення' : 'розпорядження'} №${order.number ?? '—'} опубліковано`,
        href: orderHref(order),
      });
    }
    items.push({
      id: `order:${order.id}`,
      sourceId: order.id,
      at: order.publishedAt,
      kind: 'order',
      text: `${amendment ? 'Доповнення' : 'Розпорядження'} №${order.number ?? '—'} опубліковано`,
      href: orderHref(order),
    });
  }
  return items.sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
}
