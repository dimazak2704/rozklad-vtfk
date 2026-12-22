/**
 * Правила DOMAIN §7 для мок-API: зачеплені пари, зайнятість викладачів і груп з урахуванням рішень,
 * варіанти для пари у формі рекомендатора v2 (без балів). Чисті функції над станом (World) — їх
 * використовують і обробники, і демо-сід, і тести.
 */
import type {
  AbsenceDto,
  ChangeKind,
  Conflict,
  DeclinedDto,
  DisciplineRef,
  IsoDate,
  LessonView,
  NotOfferedReason,
  OptionBand,
  OptionDto,
  TeacherRef,
  TeacherRelation,
  Uuid,
} from '@/api/types';
import { compareIsoDates, formatNumericDate, todayInKyiv } from '@/lib/date';
import { TEMPLATE_LESSONS } from '../../fixtures';
import { studyDaysBetween, templateLessons } from './lessons';
import { findLesson, lessonsOf, placedLessons } from './published-day';
import { LIVE_STATUSES, OPEN_STATUSES, type ChangeRecord, type World } from './world';

// ───────────────────────── Рішення щодо пари ─────────────────────────

function byCreation(a: ChangeRecord, b: ChangeRecord): number {
  return b.createdAt.localeCompare(a.createdAt);
}

/** Підгрупи перетинаються: та сама або хоч одна з них — уся група (core: `PlannedLesson.cohortsOverlap`). */
export function cohortsOverlap(a: number, b: number): boolean {
  return a === 0 || b === 0 || a === b;
}

function coversLesson(block: ChangeRecord, { date, lesson }: { date: IsoDate; lesson: LessonView }): boolean {
  return (
    block.kind === 'BLOCK' &&
    block.date === date &&
    block.group.id === lesson.group.id &&
    changePairs(block).includes(lesson.pair) &&
    cohortsOverlap(block.subgroup, lesson.subgroup)
  );
}

/**
 * Рішення щодо пари, як LessonDecisions у core: зміна самої пари; ще не відхилена зміна, для якої ця пара друга
 * (перестановка, обʼєднання); блок, що її накриває. Жива зміна важить більше за відхилені, якого б віку вони не були,
 * а коли всі відхилені — показуємо найновішу.
 */
export function decisionFor(world: World, lessonId: Uuid): ChangeRecord | null {
  const found = findLesson(world, lessonId);
  let current: ChangeRecord | null = null;
  for (const change of world.changes.values()) {
    if (change.status === 'CANCELLED') continue;
    const declined = change.status === 'DECLINED';
    const concerns =
      change.originalLessonId === lessonId ||
      (!declined && (change.swapLessonId === lessonId || (found !== undefined && coversLesson(change, found))));
    if (!concerns) continue;
    const currentDeclined = current?.status === 'DECLINED';
    const wins = !current || (declined !== currentDeclined ? currentDeclined : byCreation(change, current) < 0);
    if (wins) current = change;
  }
  return current;
}

/** Пару закрито живою зміною (відхилена чи скасована пару не закривають). */
export function isCovered(decision: ChangeRecord | null): boolean {
  return decision !== null && LIVE_STATUSES.has(decision.status);
}

/** Викладачі, яких призначає зміна: новий і викладач 2 підгрупи поділеної пари. */
export function assignedTeachers(change: ChangeRecord): TeacherRef[] {
  return [change.new.teacher, change.secondSubgroup?.teacher].filter((teacher): teacher is TeacherRef => teacher != null);
}

/** Замінники: призначені викладачі, крім того, чия це пара (core: `AbsentSubstitutes.substitutesOf`). */
export function substitutesOf(change: ChangeRecord): TeacherRef[] {
  return assignedTeachers(change).filter((teacher) => teacher.id !== change.original.teacher?.id);
}

/**
 * Пару відсутнього викладача нема кому провести (core: `LessonDecisions.leavesUncovered`): рішення немає, від нього
 * відмовилися, або відкрите рішення цієї пари лишає на ній самого відсутнього — змінено лише аудиторію чи дисципліну.
 */
export function leavesUncovered(lesson: LessonView, decision: ChangeRecord | null): boolean {
  if (!decision || !isCovered(decision)) return true;
  if (!OPEN_STATUSES.has(decision.status) || decision.originalLessonId !== lesson.id) return false;
  return decision.kind === 'ROOM_CHANGE' || assignedTeachers(decision).some((teacher) => teacher.id === lesson.teacher?.id);
}

/** Пари, які займає зміна: блок і додаткові пари — проміжок, перестановка — лише нова пара. */
export function changePairs(change: Pick<ChangeRecord, 'kind' | 'pairFrom' | 'pairTo'>): number[] {
  if (change.kind === 'SWAP' || change.pairTo === null || change.pairTo === change.pairFrom) return [change.pairFrom];
  const pairs: number[] = [];
  for (let pair = change.pairFrom; pair <= change.pairTo; pair += 1) pairs.push(pair);
  return pairs;
}

/** Чи переставлено заняття на іншу пару живою перестановкою. */
function swappedAway(world: World, lessonId: Uuid): boolean {
  for (const change of world.changes.values()) {
    if (change.kind === 'SWAP' && change.swapLessonId === lessonId && LIVE_STATUSES.has(change.status)) return true;
  }
  return false;
}

/** Викладач більше не веде це заняття: його скасували, віддали іншому або переставили. */
function lessonLeftTeacher(world: World, lesson: LessonView): boolean {
  if (swappedAway(world, lesson.id)) return true;
  const decision = decisionFor(world, lesson.id);
  // нова аудиторія пари не забирає: викладач той самий
  if (!decision || !isCovered(decision) || decision.kind === 'ROOM_CHANGE') return false;
  return decision.kind === 'CANCEL' || decision.kind === 'SWAP' || decision.new.teacher?.id !== lesson.teacher?.id;
}

// ───────────────────────── Відсутності й зайнятість ─────────────────────────

/** Дата й пара в межах відсутності, хоч би її вже й скасували. */
export function withinAbsence(absence: AbsenceDto, date: IsoDate, pair?: number): boolean {
  if (compareIsoDates(date, absence.dateFrom) < 0 || compareIsoDates(date, absence.dateTo) > 0) return false;
  return pair === undefined || absence.pairs === null || absence.pairs.includes(pair);
}

export function absenceCovers(absence: AbsenceDto, date: IsoDate, pair?: number): boolean {
  return absence.status === 'ACTIVE' && withinAbsence(absence, date, pair);
}

export function isAbsent(world: World, teacherId: Uuid, date: IsoDate, pair?: number): boolean {
  for (const absence of world.absences.values()) {
    if (absence.teacher.id === teacherId && absenceCovers(absence, date, pair)) return true;
  }
  return false;
}

/** Відкрита зміна, яку нема кому провести: призначений викладач відсутній на одній з її пар (ChangeDto core). */
export function assignedTeacherAbsent(world: World, change: ChangeRecord): boolean {
  return (
    OPEN_STATUSES.has(change.status) &&
    assignedTeachers(change).some((teacher) => changePairs(change).some((pair) => isAbsent(world, teacher.id, change.date, pair)))
  );
}

/** Що викладач робить на парі: для повідомлень про конфлікт. */
export interface TeacherSlot {
  pair: number;
  groupCode: string;
  discipline: string;
  /** null — пару дає ще не опублікована зміна. */
  lessonId: Uuid | null;
}

/** Пари викладача на дату з урахуванням рішень: заняття розкладу, яких не забрали, плюс ще не опубліковані зміни. */
export function teacherSlots(world: World, teacherId: Uuid, date: IsoDate): Map<number, TeacherSlot> {
  const slots = new Map<number, TeacherSlot>();
  for (const lesson of lessonsOf(world, date)) {
    if (lesson.teacher?.id !== teacherId || lessonLeftTeacher(world, lesson)) continue;
    slots.set(lesson.pair, { pair: lesson.pair, groupCode: lesson.group.code, discipline: lesson.discipline.shortName, lessonId: lesson.id });
  }
  for (const change of world.changes.values()) {
    if (change.date !== date || !OPEN_STATUSES.has(change.status) || change.kind === 'CANCEL') continue;
    // поділена на підгрупи пара займає обох викладачів
    if (change.new.teacher?.id !== teacherId && change.secondSubgroup?.teacher?.id !== teacherId) continue;
    const discipline = change.new.discipline?.shortName ?? change.original.discipline?.shortName ?? 'заняття';
    for (const pair of changePairs(change)) {
      slots.set(pair, { pair, groupCode: change.group.code, discipline, lessonId: null });
    }
  }
  return slots;
}

export function isTeacherFree(world: World, teacherId: Uuid, date: IsoDate, pair: number): boolean {
  return !teacherSlots(world, teacherId, date).has(pair) && !isAbsent(world, teacherId, date, pair);
}

/** Пари групи на дату з урахуванням рішень (скасовані й переставлені прибрано, додаткові додано). */
export function groupPairs(world: World, groupId: Uuid, date: IsoDate): number[] {
  const pairs = new Set<number>();
  for (const lesson of lessonsOf(world, date)) {
    if (lesson.group.id !== groupId || swappedAway(world, lesson.id)) continue;
    const decision = decisionFor(world, lesson.id);
    if (decision && isCovered(decision) && (decision.kind === 'CANCEL' || decision.kind === 'SWAP')) {
      if (decision.kind === 'SWAP') pairs.add(decision.pairFrom);
      continue;
    }
    pairs.add(lesson.pair);
  }
  for (const change of world.changes.values()) {
    if (change.date === date && change.group.id === groupId && (change.kind === 'ADDITIONAL' || change.kind === 'BLOCK') && OPEN_STATUSES.has(change.status)) {
      for (const pair of changePairs(change)) pairs.add(pair);
    }
  }
  return [...pairs].sort((a, b) => a - b);
}

/** Конфлікти «замінник відсутній», по одному на пару (core: `AbsentSubstitutes.conflicts`). */
export function absentSubstituteConflicts(world: World, change: ChangeRecord): Conflict[] {
  return substitutesOf(change).flatMap((teacher) =>
    changePairs(change)
      .filter((pair) => isAbsent(world, teacher.id, change.date, pair))
      .map((pair) => hardConflict('UNAVAILABLE', change, pair, `${teacher.shortName} відсутній ${formatNumericDate(change.date)} на ${pair} парі`)),
  );
}

function hardConflict(kind: Conflict['kind'], change: ChangeRecord, pair: number, message: string, lessonId: Uuid | null = null): Conflict {
  return { kind, severity: 'HARD', message, lessonIds: lessonId ? [lessonId] : [], date: change.date, pair };
}

/**
 * Що заважає поставити групі ще одну пару: заняття розкладу або вже призначена додаткова пара чи блок. Пару знімає
 * з розкладу лише опубліковане рішення: до публікації скасовану ще можна повернути.
 */
function groupConflicts(world: World, change: ChangeRecord, pair: number): Conflict[] {
  const group = `Група ${change.group.code}${change.subgroup > 0 ? ` (підгрупа ${change.subgroup})` : ''}`;
  const lessons = lessonsOf(world, change.date)
    .filter((lesson) => lesson.group.id === change.group.id && lesson.pair === pair && cohortsOverlap(lesson.subgroup, change.subgroup))
    .map((lesson) => hardConflict('GROUP', change, pair, `${group} уже має ${pair} пару: ${lesson.discipline.shortName}`, lesson.id));
  const added = [...world.changes.values()]
    .filter((other) => other.kind === 'ADDITIONAL' || other.kind === 'BLOCK')
    .filter((other) => other.id !== change.id && other.date === change.date && other.group.id === change.group.id && OPEN_STATUSES.has(other.status))
    .filter((other) => changePairs(other).includes(pair) && cohortsOverlap(other.subgroup, change.subgroup))
    .map((other) =>
      hardConflict('GROUP', change, pair, `${group} на ${pair} парі вже має іншу зміну (${other.kind === 'BLOCK' ? 'блок' : 'додаткова пара'})`),
    );
  return [...lessons, ...added];
}

/**
 * Конфлікти ще не чинної зміни на кожній з її пар (core: `requireFreeSlot`): зайнятий викладач, зайнята група,
 * відсутній замінник. Пари, які зміна сама забирає, не заважають. Аудиторій мок не перевіряє.
 */
export function changeConflicts(world: World, change: ChangeRecord): Conflict[] {
  const freed = new Set([change.originalLessonId, change.swapLessonId]);
  const busy = changePairs(change).flatMap((pair) => [
    ...assignedTeachers(change).flatMap((teacher) => {
      const slot = teacherSlots(world, teacher.id, change.date).get(pair);
      if (!slot || (slot.lessonId !== null && freed.has(slot.lessonId))) return [];
      const message = slot.lessonId
        ? `${teacher.shortName} уже має ${pair} пару: група ${slot.groupCode} (${slot.discipline})`
        : `${teacher.shortName} уже призначений на ${pair} пару в групі ${slot.groupCode} (зміна ще не опублікована)`;
      return [hardConflict('TEACHER', change, pair, message, slot.lessonId)];
    }),
    ...(change.kind === 'ADDITIONAL' ? groupConflicts(world, change, pair) : []),
  ]);
  return [...busy, ...absentSubstituteConflicts(world, change)];
}

// ───────────────────────── Зачеплені пари ─────────────────────────

export interface AffectedItem {
  date: IsoDate;
  lesson: LessonView;
  decision: ChangeRecord | null;
  /** Пара чужа: відсутній мав її провести як замінник. */
  asSubstitute: boolean;
}

/**
 * Зачеплені відсутністю пари (DOMAIN §7), як AffectedLessons у core: свої заняття з поточними рішеннями (зокрема ті,
 * що їх поставило опубліковане розпорядження) і чужі, де відсутній — замінник у відкритій зміні. Скасовану
 * відсутність теж можна прочитати.
 */
export function affectedLessons(world: World, absence: AbsenceDto): AffectedItem[] {
  const items: AffectedItem[] = [];
  for (const date of studyDaysBetween(absence.dateFrom, absence.dateTo)) {
    for (const lesson of [...templateLessons(date), ...placedLessons(world, date)]) {
      if (lesson.teacher?.id !== absence.teacher.id || !withinAbsence(absence, date, lesson.pair)) continue;
      items.push({ date, lesson, decision: decisionFor(world, lesson.id), asSubstitute: false });
    }
  }
  for (const change of world.changes.values()) {
    if (!OPEN_STATUSES.has(change.status) || !change.originalLessonId) continue;
    if (!substitutesOf(change).some((teacher) => teacher.id === absence.teacher.id)) continue;
    if (!changePairs(change).some((pair) => withinAbsence(absence, change.date, pair))) continue;
    const found = findLesson(world, change.originalLessonId);
    if (found) items.push({ ...found, decision: change, asSubstitute: true });
  }
  return items.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.lesson.pair - b.lesson.pair ||
      Number(a.asSubstitute) - Number(b.asSubstitute) ||
      a.lesson.subgroup - b.lesson.subgroup,
  );
}

// ───────────────────────── Варіанти (рекомендатор v2, DOMAIN §7) ─────────────────────────
//
// Мок не відтворює вартості core (навантаження, відставання від плану, справедливість): лише форму відповіді
// й зрозумілий порядок — смуга, вид, назва. Чипи — у формулюваннях core (OptionRanker), без балів.

/** Варіант — рівно OptionDto core: усі поля є завжди (null, коли не стосуються). */
export type MockOption = OptionDto;

export interface MockLessonOptions {
  options: MockOption[];
  declined: DeclinedDto[];
  past: boolean;
}

const BAND_ORDER: Record<OptionBand, number> = { CLEAN: 0, EASY_CANCEL: 1, CAUTION: 2, LAST: 3 };
const KIND_ORDER: Partial<Record<ChangeKind, number>> = { REPLACE_DISCIPLINE: 0, MERGE_SUBGROUPS: 1, SWAP: 2, CANCEL: 3 };
const UK = new Intl.Collator('uk');

type Draft = Omit<MockOption, 'score' | 'recommended'>;

function draft(input: Partial<Draft> & Pick<Draft, 'kind' | 'title' | 'band'>): Draft {
  return {
    reasons: [],
    warnings: [],
    teacher: null,
    discipline: null,
    room: null,
    swapLesson: null,
    date: null,
    pair: null,
    suggestedRoom: null,
    ...input,
  };
}

/** Хто відмовився від запиту саме на цю пару (з історії змін): core показує їх і не пропонує знову. */
export function declinedFor(world: World, lessonId: Uuid): DeclinedDto[] {
  const declined: DeclinedDto[] = [];
  for (const change of world.changes.values()) {
    if (change.originalLessonId !== lessonId || !change.new.teacher) continue;
    const entry = change.history.find((h) => h.to === 'DECLINED');
    if (entry) declined.push({ teacher: change.new.teacher, at: entry.at });
  }
  return declined.sort((a, b) => a.at.localeCompare(b.at));
}

/** Порядковий номер пари в знахідному відмінку, як у core (TeacherDayText): «1-шу», «2-гу», «3-тю», «7-му». */
function pairAccusative(pair: number): string {
  const ending: Record<number, string> = { 1: 'шу', 2: 'гу', 3: 'тю', 7: 'му', 8: 'му' };
  return `${pair}-${ending[pair] ?? 'ту'}`;
}

/**
 * Пари викладача в цей день словами, як core: «Сьогодні пар немає», «Цього дня має 2-гу пару»,
 * «Сьогодні має 2, 4 і 8 пари»; «Сьогодні» — лише коли дата сьогоднішня.
 */
export function teacherDayText(pairs: readonly number[], date: IsoDate, today: IsoDate = todayInKyiv()): string {
  const when = date === today ? 'Сьогодні' : 'Цього дня';
  if (pairs.length === 0) return `${when} пар немає`;
  if (pairs.length === 1) return `${when} має ${pairAccusative(pairs[0]!)} пару`;
  return `${when} має ${pairs.slice(0, -1).join(', ')} і ${pairs.at(-1)} пари`;
}

/** Пари викладача цього дня (крім цієї) словами; закрите вікно — окремою причиною. */
function dayShape(world: World, teacherId: Uuid, date: IsoDate, pair: number): string[] {
  const pairs = [...teacherSlots(world, teacherId, date).keys()].filter((p) => p !== pair).sort((a, b) => a - b);
  if (pairs.length === 0) return [teacherDayText(pairs, date)];
  const before = pairs.filter((p) => p < pair).at(-1);
  const after = pairs.find((p) => p > pair);
  const reasons = before !== undefined && after !== undefined ? ['Закриває вікно в розкладі викладача'] : [];
  reasons.push(teacherDayText(pairs, date));
  return reasons;
}

/** Аудиторія вільна на парі: у розкладі дня її не займає інше заняття. */
function roomFree(world: World, roomId: Uuid, date: IsoDate, pair: number, except: Uuid): boolean {
  return !lessonsOf(world, date).some((l) => l.pair === pair && l.room?.id === roomId && l.id !== except);
}

/** 1. Інша дисципліна тієї самої групи й складу: її викладач вільний — один варіант на викладача. */
function poolOptions(world: World, date: IsoDate, lesson: LessonView, declined: ReadonlySet<Uuid>): Draft[] {
  const byTeacher = new Map<Uuid, Array<(typeof TEMPLATE_LESSONS)[number]>>();
  for (const template of TEMPLATE_LESSONS) {
    if (template.group.id !== lesson.group.id || template.subgroup !== lesson.subgroup || !template.teacher) continue;
    if (template.discipline.id === lesson.discipline.id || template.teacher.id === lesson.teacher?.id) continue;
    const list = byTeacher.get(template.teacher.id) ?? [];
    if (!list.some((l) => l.discipline.id === template.discipline.id)) list.push(template);
    byTeacher.set(template.teacher.id, list);
  }
  const options: Draft[] = [];
  for (const [teacherId, items] of byTeacher) {
    if (declined.has(teacherId) || !isTeacherFree(world, teacherId, date, lesson.pair)) continue;
    const [first, ...others] = [...items].sort((a, b) => UK.compare(a.discipline.shortName, b.discipline.shortName));
    if (!first?.teacher) continue;
    const withGroup = [...teacherSlots(world, teacherId, date).values()]
      .map((slot) => slot.pair)
      .filter((pair) => lessonsOf(world, date).some((l) => l.pair === pair && l.group.id === lesson.group.id && l.teacher?.id === teacherId));
    const warnings = withGroup.length > 0 ? [`Вже має пару з цією групою (${withGroup[0]} пара) — краще перестановка`] : [];
    const reasons = dayShape(world, teacherId, date, lesson.pair);
    if (others.length > 0) reasons.push(`Також веде: ${others.map((o) => o.discipline.shortName).join(', ')}`);
    const ownRoom = first.room && roomFree(world, first.room.id, date, lesson.pair, lesson.id) ? first.room : null;
    options.push(
      draft({
        kind: 'REPLACE_DISCIPLINE',
        title: `${first.discipline.shortName} — ${first.teacher.shortName}`,
        band: warnings.length > 0 ? 'CAUTION' : 'CLEAN',
        reasons,
        warnings,
        teacher: first.teacher,
        discipline: first.discipline,
        room: lesson.room ?? null,
        suggestedRoom: ownRoom ?? lesson.room ?? null,
      }),
    );
  }
  return options;
}

/** 2. Обʼєднати підгрупи: та сама дисципліна для іншої підгрупи на цій парі з присутнім викладачем. */
function mergeOptions(world: World, date: IsoDate, lesson: LessonView): Draft[] {
  if (lesson.subgroup === 0) return [];
  return lessonsOf(world, date)
    .filter(
      (other) =>
        other.group.id === lesson.group.id &&
        other.pair === lesson.pair &&
        other.subgroup > 0 &&
        other.subgroup !== lesson.subgroup &&
        other.discipline.id === lesson.discipline.id &&
        other.teacher != null &&
        other.teacher.id !== lesson.teacher?.id &&
        !isAbsent(world, other.teacher.id, date, lesson.pair) &&
        !decisionFor(world, other.id),
    )
    .map((partner) =>
      draft({
        kind: 'MERGE_SUBGROUPS',
        title: `Об'єднати підгрупи: ${lesson.discipline.shortName} — ${partner.teacher?.shortName ?? ''}`,
        band: 'CLEAN',
        reasons: [`${partner.teacher?.shortName ?? ''} уже веде ${lesson.discipline.shortName} для ${partner.subgroup} підгрупи — візьме обидві`],
        teacher: partner.teacher ?? null,
        discipline: partner.discipline,
        room: partner.room ?? null,
        swapLesson: partner,
        suggestedRoom: partner.room ?? null,
      }),
    );
}

/** 3. Перестановка: пізніша пара групи того ж складу, чий викладач вільний на цій парі. */
function swapOptions(world: World, date: IsoDate, lesson: LessonView): Draft[] {
  const groupDay = groupPairs(world, lesson.group.id, date);
  const lastPair = groupDay.at(-1);
  const sameScope = lessonsOf(world, date).filter((l) => l.group.id === lesson.group.id && l.pair > lesson.pair);
  const options: Draft[] = [];
  for (const later of sameScope) {
    if (later.subgroup !== lesson.subgroup || !later.teacher || later.teacher.id === lesson.teacher?.id) continue;
    // на тій парі в групи має бути саме одне заняття того ж складу, інакше переставляти довелося б кілька
    if (sameScope.filter((l) => l.pair === later.pair).length !== 1) continue;
    if (decisionFor(world, later.id) || swappedAway(world, later.id)) continue;
    if (!isTeacherFree(world, later.teacher.id, date, lesson.pair)) continue;
    const isLast = later.pair === lastPair;
    options.push(
      draft({
        kind: 'SWAP',
        title: `Переставити ${later.pair} пару (${later.discipline.shortName}) на ${lesson.pair}`,
        band: isLast ? 'CLEAN' : 'CAUTION',
        reasons: isLast ? ['Група піде раніше'] : [],
        warnings: isLast ? [] : [`У групи з'явиться вікно на ${later.pair} парі`],
        teacher: later.teacher,
        discipline: later.discipline,
        room: later.room ?? null,
        swapLesson: later,
      }),
    );
  }
  return options;
}

/** 4. «Пари не буде»: легко, коли пара перша, остання чи єдина; посередині дня — вікно в групи. */
function cancelOption(world: World, date: IsoDate, lesson: LessonView): Draft {
  const others = groupPairs(world, lesson.group.id, date).filter((p) => p !== lesson.pair);
  const reasons: string[] = [];
  const warnings: string[] = [];
  // пару знімають лише підгрупі — і кажемо про підгрупу, а не про всю групу
  const [who, whose] = lesson.subgroup > 0 ? ['підгрупа', 'підгрупи'] : ['група', 'групи'];
  if (others.length === 0) reasons.push(`Єдина пара ${whose} цього дня`);
  else if (lesson.pair < (others[0] ?? 0)) reasons.push(`Перша пара: ${who} прийде пізніше`);
  else if (lesson.pair > (others.at(-1) ?? 0)) reasons.push(`Остання пара: ${who} піде раніше`);
  else warnings.push(`У ${whose} з'явиться вікно`);
  if (lesson.online) reasons.push('Заняття онлайн');
  return draft({ kind: 'CANCEL', title: 'Пари не буде', band: warnings.length > 0 ? 'LAST' : 'EASY_CANCEL', reasons, warnings });
}

/**
 * Варіанти для пари в порядку core: смуга → вид → назва. «Рекомендовано» — лише перший, коли він чистий,
 * а другий гірший за смугою (core ще дивиться на різницю вартостей), і ніколи для минулої пари.
 */
export function optionsFor(world: World, date: IsoDate, lesson: LessonView, today: IsoDate = todayInKyiv()): MockLessonOptions {
  const declined = declinedFor(world, lesson.id);
  const decliners = new Set(declined.map((d) => d.teacher.id));
  const past = compareIsoDates(date, today) < 0;
  const drafts = [
    ...poolOptions(world, date, lesson, decliners),
    ...mergeOptions(world, date, lesson),
    ...swapOptions(world, date, lesson),
    cancelOption(world, date, lesson),
  ].sort(
    (a, b) =>
      BAND_ORDER[a.band] - BAND_ORDER[b.band] ||
      (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9) ||
      UK.compare(a.title, b.title),
  );
  const [first, second] = drafts;
  const clearlyBest = !past && first?.band === 'CLEAN' && (!second || second.band !== 'CLEAN');
  const options = drafts.map((option, index) => ({
    ...option,
    score: Math.max(0, 100 - 10 * index),
    recommended: index === 0 && clearlyBest,
  }));
  return { options, declined, past };
}

// ───────────────────────── Ручне «Інший викладач…» ─────────────────────────

export interface MockRelation {
  relation: TeacherRelation;
  groupDisciplines: DisciplineRef[];
  /** Чому вільного викладача групи немає серед варіантів (як TeacherAvailability core, без годин). */
  notOffered: NotOfferedReason | null;
  /** Ті з `groupDisciplines` (крім дисципліни пари), що тримають правило когорти. */
  cohortDisciplineIds: Uuid[];
}

/**
 * Звʼязок кожного викладача з парою за шаблоном розкладу (у мока він замість навантаження), як
 * `TeacherAvailability.relations` core: GROUP — веде цій групі (для пари підгрупи — цій підгрупі чи всій групі),
 * SAME_DISCIPLINE — веде дисципліну пари деінде, OTHER — решта. Поділ на підгрупи — `subgroup > 0` у шаблоні.
 */
export function teacherRelations(lesson: LessonView): (teacherId: Uuid) => MockRelation {
  const cohort = lesson.subgroup;
  const taught = new Map<Uuid, Map<Uuid, DisciplineRef>>();
  const offerable = new Map<Uuid, Set<Uuid>>();
  const sameDiscipline = new Set<Uuid>();
  for (const template of TEMPLATE_LESSONS) {
    const teacher = template.teacher?.id;
    if (!teacher) continue;
    if (template.discipline.id === lesson.discipline.id) sameDiscipline.add(teacher);
    const ofCohort = cohort === 0 || template.subgroup === 0 || template.subgroup === cohort;
    if (template.group.id !== lesson.group.id || !ofCohort) continue;
    const own = taught.get(teacher) ?? new Map<Uuid, DisciplineRef>();
    own.set(template.discipline.id, template.discipline);
    taught.set(teacher, own);
    const rankable = cohort === 0 ? template.subgroup === 0 : template.subgroup > 0;
    if (rankable && template.discipline.id !== lesson.discipline.id) {
      offerable.set(teacher, (offerable.get(teacher) ?? new Set<Uuid>()).add(template.discipline.id));
    }
  }
  return (teacherId) => {
    const own = taught.get(teacherId);
    if (!own) {
      return { relation: sameDiscipline.has(teacherId) ? 'SAME_DISCIPLINE' : 'OTHER', groupDisciplines: [], notOffered: null, cohortDisciplineIds: [] };
    }
    const ids = [...own.keys()];
    const fits = offerable.get(teacherId) ?? new Set<Uuid>();
    const groupDisciplines = [...own.values()].sort((a, b) => UK.compare(a.shortName, b.shortName));
    const notOffered: NotOfferedReason | null = fits.size > 0
      ? null
      : ids.every((id) => id === lesson.discipline.id)
        ? 'ONLY_THIS_DISCIPLINE'
        : cohort === 0
          ? 'SUBGROUPS_ONLY'
          : 'WHOLE_GROUP_ONLY';
    return {
      relation: 'GROUP',
      groupDisciplines,
      notOffered,
      cohortDisciplineIds: groupDisciplines.filter((discipline) => fits.has(discipline.id)).map((discipline) => discipline.id),
    };
  };
}
