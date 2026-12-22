/**
 * Команди відсутностей і змін: перевірка запиту як у core (400 з полями, 404, 409 з conflicts[] і
 * `stale-data` для застарілої `version`, 422 з кодами правил), переходи станів з історією, SSE
 * `change.updated` / `absence.created` / `absence.updated`, запит у Telegram і його імітована відповідь.
 */
import type {
  AbsenceDto,
  AbsenceReasonCategory,
  AbsenceRequest,
  AbsenceSummaryDto,
  ChangeKind,
  ChangeStatus,
  Conflict,
  CreateChangeRequest,
  FieldErrorDto,
  LessonView,
  ReasonCode,
  ReplyDecision,
  UpdateChangeRequest,
  Uuid,
} from '@/api/types';
import { compareIsoDates, formatNumericDate, isIsoDate, todayInKyiv } from '@/lib/date';
import {
  ACTIVE_SEMESTER,
  disciplineRef,
  findDiscipline,
  findGroup,
  findRoom,
  findTeacher,
  groupRef,
  roomRef,
  teacherRef,
} from '../../fixtures';
import { emitServerEvent } from '../../events';
import { mockId } from '../../ids';
import { badRequest, businessRule, conflict, problem } from '../../kit';
import { publicOverlay } from '../public';
import { currentSettings } from '../settings';
import { mockTelegramEnabled } from '../../features';
import { isTeacherBound, recordConfirmationRequest } from '../telegram';
import { confirmDeadline, lessonOver, makeChange, transition } from './factory';
import { printedReason } from './printed';
import { templateLessons } from './lessons';
import { findLesson } from './published-day';
import { absenceCovers, absentSubstituteConflicts, changeConflicts, decisionFor, isCovered, teacherSlots } from './rules';
import { getChange, saveChange, toChangeDto, world } from './state';
import { cancelSimulatedReply, scheduleSimulatedReply, simulatedDecision } from './telegram-sim';
import { ADMIN_ACTOR, OPEN_STATUSES, type ChangeRecord } from './world';

const REASON_CATEGORIES: readonly AbsenceReasonCategory[] = ['SICK_LEAVE', 'VACATION', 'BUSINESS_TRIP', 'PERSONAL', 'OTHER'];
const REASON_CODES: readonly ReasonCode[] = ['ABSENT', 'MUTUAL', 'FINISHED', 'BUSINESS_TRIP', 'OTHER'];
/** Види, які диспетчер створює зі сторінки «Заміни» (блок — з календаря). */
const CREATABLE_KINDS: readonly ChangeKind[] = [
  'REPLACE_TEACHER',
  'REPLACE_DISCIPLINE',
  'SWAP',
  'CANCEL',
  'ADDITIONAL',
  'ROOM_CHANGE',
  'MERGE_SUBGROUPS',
  'DISCIPLINE_FINISHED',
];
/** Скільки рішень приймає POST /changes/batch (як BatchChangesRequest у core). */
export const MAX_BATCH = 50;
const MAX_PAIR = 8;
/** Межі core: коментар відсутності до 1000 символів, текст причини зміни до 100. */
const MAX_COMMENT = 1000;
const MAX_REASON_TEXT = 100;
/** Діапазон пар (pairTo ≠ pairFrom) core дозволяє лише блоку й додатковим парам. */
const RANGE_KINDS: readonly ChangeKind[] = ['BLOCK', 'ADDITIONAL'];

function emitChange(change: ChangeRecord): void {
  emitServerEvent('change.updated', toChangeDto(change));
}

/** 409 `stale-data`, як OptimisticLockingFailureException у core. */
function staleData(): Response {
  return problem({
    status: 409,
    slug: 'stale-data',
    title: 'Дані змінилися',
    detail: 'Запис щойно змінив інший користувач. Оновіть сторінку та повторіть дію.',
  });
}

/** Подія SSE про відсутність — без причини й коментаря (вони приватні, DOMAIN §7). */
export function absenceSummary(absence: AbsenceDto): AbsenceSummaryDto {
  const { id, teacher, dateFrom, dateTo, pairs, source, status } = absence;
  return { id, teacher, dateFrom, dateTo, pairs, source, status };
}

const semesterRange = `${formatNumericDate(ACTIVE_SEMESTER.startsOn)}–${formatNumericDate(ACTIVE_SEMESTER.endsOn)}`;

// ───────────────────────── Відсутності ─────────────────────────

/** Перевіряє тіло відсутності; повертає помилки полів (порожній масив — усе гаразд). */
export function validateAbsence(body: Partial<AbsenceRequest>): FieldErrorDto[] {
  const errors: FieldErrorDto[] = [];
  if (!body.teacherId || !findTeacher(body.teacherId)) errors.push({ field: 'teacherId', message: 'Оберіть викладача' });
  const fromValid = isIsoDate(body.dateFrom);
  const toValid = isIsoDate(body.dateTo);
  if (!fromValid) errors.push({ field: 'dateFrom', message: 'Вкажіть дату початку' });
  if (!toValid) errors.push({ field: 'dateTo', message: 'Вкажіть дату завершення' });
  if (fromValid && toValid) {
    const from = body.dateFrom as string;
    const to = body.dateTo as string;
    if (compareIsoDates(to, from) < 0) errors.push({ field: 'dateTo', message: 'Не раніше за дату початку' });
    else if (compareIsoDates(from, ACTIVE_SEMESTER.startsOn) < 0 || compareIsoDates(to, ACTIVE_SEMESTER.endsOn) > 0) {
      errors.push({ field: 'dateFrom', message: `Дати мають бути в межах семестру (${semesterRange})` });
    }
  }
  if (body.pairs !== null && body.pairs !== undefined) {
    const pairs = body.pairs;
    const valid =
      Array.isArray(pairs) &&
      pairs.length > 0 &&
      pairs.every((p) => Number.isInteger(p) && p >= 1 && p <= MAX_PAIR) &&
      new Set(pairs).size === pairs.length;
    if (!valid) errors.push({ field: 'pairs', message: `Оберіть пари від 1 до ${MAX_PAIR} або «увесь день»` });
  }
  if (!body.reasonCategory || !REASON_CATEGORIES.includes(body.reasonCategory)) {
    errors.push({ field: 'reasonCategory', message: 'Оберіть причину' });
  }
  if (body.comment && body.comment.length > MAX_COMMENT) errors.push({ field: 'comment', message: `Не довше ${MAX_COMMENT} символів` });
  return errors;
}

function overlaps(a: Pick<AbsenceDto, 'dateFrom' | 'dateTo' | 'pairs'>, b: Pick<AbsenceDto, 'dateFrom' | 'dateTo' | 'pairs'>): boolean {
  if (compareIsoDates(a.dateTo, b.dateFrom) < 0 || compareIsoDates(b.dateTo, a.dateFrom) < 0) return false;
  if (a.pairs === null || b.pairs === null) return true;
  return a.pairs.some((pair) => b.pairs?.includes(pair));
}

function assertNoOverlap(candidate: Pick<AbsenceDto, 'dateFrom' | 'dateTo' | 'pairs'>, teacherId: Uuid, ignoreId?: Uuid): void {
  for (const other of world().absences.values()) {
    if (other.id === ignoreId || other.status !== 'ACTIVE' || other.teacher.id !== teacherId) continue;
    if (overlaps(candidate, other)) {
      throw conflict(`Відсутність перетинається з уже зареєстрованою (${formatNumericDate(other.dateFrom)}–${formatNumericDate(other.dateTo)}).`);
    }
  }
}

export function createAbsence(body: Partial<AbsenceRequest>, now: Date): AbsenceDto {
  const errors = validateAbsence(body);
  if (errors.length > 0) throw badRequest('Перевірте дані відсутності.', errors);
  const teacher = findTeacher(body.teacherId as string);
  if (!teacher) throw badRequest('Невідомий викладач.', [{ field: 'teacherId', message: 'Оберіть викладача' }]);
  const pairs = body.pairs ? [...body.pairs].sort((a, b) => a - b) : null;
  const draft = { dateFrom: body.dateFrom as string, dateTo: body.dateTo as string, pairs };
  assertNoOverlap(draft, teacher.id);
  const absence: AbsenceDto = {
    id: mockId('absence', `${teacher.id}@${now.toISOString()}`),
    teacher: teacherRef(teacher),
    ...draft,
    reasonCategory: body.reasonCategory as AbsenceReasonCategory,
    comment: body.comment?.trim() || null,
    source: 'ADMIN',
    status: 'ACTIVE',
    createdBy: ADMIN_ACTOR,
    createdAt: now.toISOString(),
    version: 0,
  };
  world().absences.set(absence.id, absence);
  emitServerEvent('absence.created', absenceSummary(absence));
  return absence;
}

export function getAbsence(id: Uuid): AbsenceDto {
  const absence = world().absences.get(id);
  if (!absence) throw problem({ status: 404, detail: `Відсутність з id ${id} не знайдено.` });
  return absence;
}

/** Невнесені рішення за відсутністю, що підходять під `which`, скасовано (core: `ChangeCommands.cancelForAbsence`). */
function cancelDecisionsOf(absenceId: Uuid, which: (change: ChangeRecord) => boolean, comment: string, now: Date): void {
  for (const change of [...world().changes.values()]) {
    if (change.absenceId !== absenceId || change.status === 'APPLIED' || change.status === 'CANCELLED' || !which(change)) continue;
    cancelSimulatedReply(change.id);
    emitChange(saveChange(transition(change, 'CANCELLED', now, ADMIN_ACTOR, comment, { confirmDeadline: null })));
  }
}

/** PUT /api/admin/absences/{id} — порядок відмов як в AbsenceService.update у core. */
export function updateAbsence(id: Uuid, body: Partial<AbsenceRequest>, now: Date): AbsenceDto {
  const errors = validateAbsence(body);
  if (body.version === undefined || body.version === null) {
    errors.push({ field: 'version', message: 'Вкажіть версію відсутності (поле version з відповіді).' });
  }
  if (errors.length > 0) throw badRequest('Перевірте дані відсутності.', errors);
  const current = getAbsence(id);
  if (body.version !== current.version) throw staleData();
  if (body.teacherId !== current.teacher.id) {
    throw businessRule('ABSENCE_TEACHER_FIXED', 'Викладача відсутності змінити не можна: скасуйте її та створіть нову.');
  }
  if (current.status === 'CANCELLED') throw businessRule('ABSENCE_CANCELLED', 'Скасовану відсутність змінити не можна.');
  const pairs = body.pairs ? [...body.pairs].sort((a, b) => a - b) : null;
  const next: AbsenceDto = {
    ...current,
    dateFrom: body.dateFrom as string,
    dateTo: body.dateTo as string,
    pairs,
    reasonCategory: body.reasonCategory as AbsenceReasonCategory,
    comment: body.comment?.trim() || null,
    version: current.version + 1,
  };
  assertNoOverlap(next, current.teacher.id, id);
  world().absences.set(id, next);
  // відпрацювання (без пари, яку замінює) лишається: воно й так може стояти іншого дня
  cancelDecisionsOf(
    id,
    (change) => change.originalLessonId !== null && !absenceCovers(next, change.date, change.pairFrom),
    'Пара більше не входить у відсутність',
    now,
  );
  emitServerEvent('absence.updated', absenceSummary(next));
  return next;
}

/** Відсутність скасовано (викладач вийшов): невнесені рішення за нею теж скасовуються. Повтор — без помилки (204). */
export function cancelAbsence(id: Uuid, now: Date): void {
  const absence = getAbsence(id);
  if (absence.status === 'CANCELLED') return;
  const cancelled: AbsenceDto = { ...absence, status: 'CANCELLED', version: absence.version + 1 };
  world().absences.set(id, cancelled);
  cancelDecisionsOf(id, () => true, 'Відсутність скасовано', now);
  emitServerEvent('absence.updated', absenceSummary(cancelled));
}

// ───────────────────────── Зміни: створення ─────────────────────────

interface Resolved {
  lesson: LessonView | null;
  swapLesson: LessonView | null;
  /** Обʼєднання підгруп: пара іншої підгрупи на цій самій парі (joinLessonId). */
  joinLesson: LessonView | null;
}

/** Як core (ChangeCommands.mismatch): дата, пара, група чи підгрупа запиту не збігаються з заняттям. */
const LESSON_MISMATCH = 'Дата, пара, група або підгрупа не збігаються з вибраним заняттям.';

/** Пара за id; на демо-днях — і та, яку поставила демо-зміна публічного розкладу: форма показує саме його. */
function findShownLesson(id: Uuid, date: string): { date: string; lesson: LessonView } | undefined {
  const known = findLesson(world(), id);
  if (known) return known;
  const lesson = publicOverlay(new Date())(date, [...templateLessons(date)]).find((l) => l.id === id && l.kind !== 'CANCELLED');
  return lesson && { date, lesson };
}

function lessonOn(id: string | null | undefined, date: string, field: string, errors: FieldErrorDto[]): LessonView | null {
  if (!id) {
    errors.push({ field, message: 'Оберіть пару' });
    return null;
  }
  const found = findShownLesson(id, date);
  if (!found || found.date !== date) {
    errors.push({ field, message: 'Такої пари на цю дату немає' });
    return null;
  }
  return found.lesson;
}

function resolveRequest(body: Partial<CreateChangeRequest>): Resolved & { errors: FieldErrorDto[] } {
  const errors: FieldErrorDto[] = [];
  const kind = body.kind;
  const result: Resolved = { lesson: null, swapLesson: null, joinLesson: null };
  if (!kind || !CREATABLE_KINDS.includes(kind)) {
    errors.push({ field: 'kind', message: 'Цей вид зміни тут не створюється' });
    return { ...result, errors };
  }
  if (!isIsoDate(body.date)) errors.push({ field: 'date', message: 'Вкажіть дату' });
  else if (compareIsoDates(body.date, ACTIVE_SEMESTER.startsOn) < 0 || compareIsoDates(body.date, ACTIVE_SEMESTER.endsOn) > 0) {
    errors.push({ field: 'date', message: `Дата має бути в межах семестру (${semesterRange})` });
  }
  if (!body.groupId || !findGroup(body.groupId)) errors.push({ field: 'groupId', message: 'Оберіть групу' });
  const isPair = (pair: unknown): pair is number => Number.isInteger(pair) && (pair as number) >= 1 && (pair as number) <= MAX_PAIR;
  if (!isPair(body.pairFrom)) errors.push({ field: 'pairFrom', message: `Пара від 1 до ${MAX_PAIR}` });
  if (body.pairTo !== undefined && body.pairTo !== null) {
    if (!isPair(body.pairTo)) errors.push({ field: 'pairTo', message: `Пара від 1 до ${MAX_PAIR}` });
    else if (body.pairTo < (body.pairFrom ?? 0)) errors.push({ field: 'pairTo', message: 'Остання пара не може бути раніше за першу' });
    else if (body.pairTo !== body.pairFrom && !RANGE_KINDS.includes(kind)) {
      errors.push({ field: 'pairTo', message: 'Діапазон пар можливий лише для блоку або додаткових пар' });
    }
  }
  if (!body.reasonCode || !REASON_CODES.includes(body.reasonCode)) errors.push({ field: 'reasonCode', message: 'Оберіть причину' });
  if (body.reasonCode === 'OTHER' && !body.reasonText?.trim()) {
    errors.push({ field: 'reasonText', message: 'Коротко вкажіть причину для розпорядження' });
  }
  if (body.reasonText && body.reasonText.trim().length > MAX_REASON_TEXT) {
    errors.push({ field: 'reasonText', message: `Не довше ${MAX_REASON_TEXT} символів: текст іде в колонку розпорядження` });
  }
  if (body.absenceId && !world().absences.has(body.absenceId)) errors.push({ field: 'absenceId', message: 'Відсутність не знайдено.' });
  if (body.joinLessonId) {
    // як ChangeKindRules.joinRules у core: обʼєднати підгрупи можна лише заміною дисципліни і не разом з поділом
    if (kind !== 'REPLACE_DISCIPLINE') {
      errors.push({ field: 'joinLessonId', message: 'Приєднати пару іншої підгрупи можна лише під час заміни дисципліни' });
    } else if (body.secondTeacherId) {
      errors.push({ field: 'joinLessonId', message: "Пару не можна водночас поділити на підгрупи й об'єднати для всієї групи" });
    } else if (body.joinLessonId === body.originalLessonId) {
      errors.push({ field: 'joinLessonId', message: 'Оберіть пару іншої підгрупи' });
    }
  }
  if (errors.length > 0) return { ...result, errors };
  const date = body.date as string;

  if (kind !== 'ADDITIONAL') {
    result.lesson = lessonOn(body.originalLessonId, date, 'originalLessonId', errors);
    if (result.lesson && (result.lesson.group.id !== body.groupId || result.lesson.pair !== body.pairFrom)) {
      throw businessRule('CHANGE_LESSON_MISMATCH', LESSON_MISMATCH);
    }
  }
  const needsTeacher = kind === 'REPLACE_TEACHER' || kind === 'REPLACE_DISCIPLINE' || kind === 'ADDITIONAL';
  if (needsTeacher && (!body.newTeacherId || !findTeacher(body.newTeacherId))) {
    errors.push({ field: 'newTeacherId', message: 'Оберіть викладача' });
  }
  if ((kind === 'REPLACE_DISCIPLINE' || kind === 'ADDITIONAL') && (!body.newDisciplineId || !findDiscipline(body.newDisciplineId))) {
    errors.push({ field: 'newDisciplineId', message: 'Оберіть дисципліну' });
  }
  if (body.secondTeacherId || body.secondRoomId) {
    // як ChangeKindRules у core: поділ на підгрупи — лише взаємна заміна пари всієї групи, двома різними викладачами
    if (kind !== 'REPLACE_DISCIPLINE' || (result.lesson && result.lesson.subgroup !== 0)) {
      errors.push({ field: 'secondTeacherId', message: 'Поділити на підгрупи можна лише пару всієї групи іншою дисципліною' });
    } else if (!body.secondTeacherId || !findTeacher(body.secondTeacherId)) {
      errors.push({ field: 'secondTeacherId', message: 'Оберіть викладача 2 підгрупи' });
    } else if (body.secondTeacherId === body.newTeacherId) {
      errors.push({ field: 'secondTeacherId', message: 'Підгрупи мають вести різні викладачі' });
    }
    if (body.secondRoomId && !findRoom(body.secondRoomId)) errors.push({ field: 'secondRoomId', message: 'Аудиторію не знайдено' });
  }
  if (body.joinLessonId && result.lesson && errors.length === 0) result.joinLesson = joinedLesson(body.joinLessonId, result.lesson, date, errors);
  if (kind === 'ROOM_CHANGE' && (!body.newRoomId || !findRoom(body.newRoomId))) {
    errors.push({ field: 'newRoomId', message: 'Оберіть аудиторію' });
  }
  if (kind === 'MERGE_SUBGROUPS') {
    // як ChangeCommands.mergePartner у core: викладача й дисципліну беремо з пари іншої підгрупи
    if (body.newTeacherId) errors.push({ field: 'newTeacherId', message: 'Викладача бере пара іншої підгрупи — не вказуйте його' });
    if (body.newDisciplineId) errors.push({ field: 'newDisciplineId', message: 'Дисципліна та сама — не вказуйте її' });
    result.swapLesson = lessonOn(body.swapLessonId, date, 'swapLessonId', errors);
    const partner = result.swapLesson;
    const own = result.lesson;
    if (partner && own) {
      const samePair = partner.group.id === own.group.id && partner.pair === own.pair && partner.discipline.id === own.discipline.id;
      if (own.subgroup === 0) throw businessRule('MERGE_INVALID', "Ця пара вже для всієї групи, об'єднувати нічого.");
      if (partner.subgroup === 0 || partner.subgroup === own.subgroup || !samePair) {
        throw businessRule('MERGE_INVALID', "Об'єднати можна лише з тією самою дисципліною іншої підгрупи на цій самій парі.");
      }
      if (!partner.teacher || partner.teacher.id === own.teacher?.id) {
        throw businessRule('MERGE_INVALID', 'Пару іншої підгрупи веде той самий відсутній викладач.');
      }
    }
  }
  if (kind === 'SWAP') {
    result.swapLesson = lessonOn(body.swapLessonId, date, 'swapLessonId', errors);
    const { swapLesson: moved, lesson: own } = result;
    if (moved && own) {
      // як ChangeCommands.swappedLesson у core: пізніша пара того ж складу, а на майбутній день — і раніша
      const futureDay = compareIsoDates(date, todayInKyiv()) > 0;
      if (moved.group.id !== own.group.id) throw businessRule('SWAP_INVALID', 'Переставити можна лише пару тієї самої групи в той самий день.');
      if (!(moved.pair > own.pair || (futureDay && moved.pair < own.pair)) || moved.subgroup !== own.subgroup) {
        throw businessRule(
          'SWAP_INVALID',
          futureDay
            ? 'Переставити можна лише іншу пару тієї самої (під)групи.'
            : 'Переставити можна лише одну з наступних пар тієї самої (під)групи.',
        );
      }
      if (!moved.teacher || moved.teacher.id === own.teacher?.id) throw businessRule('SWAP_INVALID', 'Цю пару веде той самий відсутній викладач.');
    }
  }
  return { ...result, errors };
}

/**
 * Як ChangeCommands.joinSubgroups у core: пара іншої підгрупи тієї самої групи, дня й пари (будь-якої дисципліни й
 * викладача). Пара всієї групи, чужа чи та сама підгрупа — помилка поля `joinLessonId`.
 */
function joinedLesson(id: Uuid, own: LessonView, date: string, errors: FieldErrorDto[]): LessonView | null {
  const fail = (message: string) => {
    errors.push({ field: 'joinLessonId', message });
    return null;
  };
  if (own.subgroup === 0) return fail("Ця пара вже для всієї групи, об'єднувати нічого.");
  const found = findShownLesson(id, date);
  if (!found) return fail('Заняття не знайдено.');
  if (found.date !== date || found.lesson.group.id !== own.group.id) {
    return fail("Об'єднати можна лише з парою іншої підгрупи тієї самої групи в той самий день.");
  }
  if (found.lesson.pair !== own.pair) return fail("Об'єднати можна лише з парою іншої підгрупи на цій самій парі.");
  if (found.lesson.subgroup === 0 || found.lesson.subgroup === own.subgroup) return fail('Оберіть пару іншої підгрупи.');
  return found.lesson;
}

/** Назви видів і станів у відмовах — як їх пише core (`ChangeCommands.kindLabel`, `ChangeStatusMachine.label`). */
const KIND_IN_REFUSAL: Record<ChangeKind, string> = {
  REPLACE_TEACHER: 'заміна викладача',
  REPLACE_DISCIPLINE: 'заміна дисципліни',
  SWAP: 'перестановка пар',
  CANCEL: 'пари не буде',
  ADDITIONAL: 'додаткова пара',
  ROOM_CHANGE: 'заміна аудиторії',
  BLOCK: 'блок',
  DISCIPLINE_FINISHED: 'вичитано',
  MERGE_SUBGROUPS: "об'єднання підгруп",
};
const STATUS_IN_REFUSAL: Record<ChangeStatus, string> = {
  DRAFT: 'Чернетка',
  PENDING_CONFIRMATION: 'Очікує підтвердження',
  CONFIRMED: 'Підтверджено',
  DECLINED: 'Відхилено',
  CANCELLED: 'Скасовано',
  APPLIED: 'Застосовано',
};

/** Відсутність, на яку відповідає рішення: чинна, цього викладача й на цю пару (core: `activeAbsenceFor`). */
function requireAbsenceFits(absenceId: Uuid, lesson: LessonView | null, date: string): void {
  const absence = getAbsence(absenceId);
  if (absence.status !== 'ACTIVE') throw businessRule('ABSENCE_CANCELLED', 'Ця відсутність уже скасована.');
  if (!lesson) return;
  if (absence.teacher.id !== lesson.teacher?.id) throw businessRule('ABSENCE_MISMATCH', 'Відсутність належить іншому викладачу.');
  if (!absenceCovers(absence, date, lesson.pair)) throw businessRule('ABSENCE_MISMATCH', 'Ця відсутність не охоплює дату й пару заняття.');
}

/**
 * Одне відкрите рішення на пару (core: `requireNoCompetingDecision`): ні сама пара, ні друга пара зміни ще не мають
 * іншого. Зміна аудиторії викладача не замінює, тож відмова пояснює, як мати і те, і те.
 */
function requireNoCompetingDecision(change: ChangeRecord): void {
  for (const lessonId of [change.originalLessonId, change.swapLessonId]) {
    const decision = lessonId ? decisionFor(world(), lessonId) : null;
    if (!decision || !isCovered(decision)) continue;
    if (decision.status === 'APPLIED') {
      throw conflict(
        lessonId === change.joinLessonId
          ? 'Пару іншої підгрупи вже скасовано або змінено опублікованим розпорядженням.'
          : 'Це заняття вже скасоване або змінене опублікованим розпорядженням.',
      );
    }
    const wayOut =
      decision.kind === 'ROOM_CHANGE' && change.new.teacher
        ? 'Вона не замінює викладача: скасуйте її, а потрібну аудиторію вкажіть у новому рішенні.'
        : 'Скасуйте його, щоб обрати інше.';
    throw conflict(`Для цього заняття вже є рішення: ${KIND_IN_REFUSAL[decision.kind]} («${STATUS_IN_REFUSAL[decision.status]}»). ${wayOut}`);
  }
}

function refuseConflicts(conflicts: Conflict[]): void {
  if (conflicts.length > 0) throw conflict('Зміна створює конфлікти в розкладі', conflicts);
}

/** POST /api/admin/changes: перевірка, конфлікти й статус за режимом погодження. */
export function createChange(body: Partial<CreateChangeRequest>, now: Date): ChangeRecord {
  const { lesson, swapLesson, joinLesson, errors } = resolveRequest(body);
  if (errors.length > 0) throw badRequest('Перевірте дані зміни.', errors);
  const kind = body.kind as ChangeKind;
  const date = body.date as string;
  const pair = body.pairFrom as number;
  // обʼєднання: subgroup — не надсилати або підгрупа обраної пари; 0 (уся група) core відхиляє як невідповідність
  if (joinLesson && lesson && body.subgroup !== undefined && body.subgroup !== null && body.subgroup !== lesson.subgroup) {
    throw businessRule('CHANGE_LESSON_MISMATCH', LESSON_MISMATCH);
  }
  // іншу дисципліну може вести й сам викладач пари, а «заміна викладача» на нього самого нічого не міняє
  if (kind === 'REPLACE_TEACHER' && body.newTeacherId === lesson?.teacher?.id) {
    throw businessRule('CHANGE_SAME_TEACHER', 'Новий викладач збігається з тим, кого замінюють.');
  }
  if (body.absenceId) requireAbsenceFits(body.absenceId, lesson, date);

  const group = findGroup(body.groupId as string);
  const settings = currentSettings();
  const newTeacher = body.newTeacherId ? findTeacher(body.newTeacherId) : undefined;
  const newDiscipline = body.newDisciplineId ? findDiscipline(body.newDisciplineId) : undefined;
  const newRoom = body.newRoomId ? findRoom(body.newRoomId) : undefined;
  const secondTeacher = body.secondTeacherId ? findTeacher(body.secondTeacherId) : undefined;
  const secondRoom = body.secondRoomId ? findRoom(body.secondRoomId) : undefined;
  const change = makeChange(
    {
      id: mockId('change', `${body.originalLessonId ?? body.groupId}@${now.toISOString()}#${world().changes.size}`),
      kind,
      date,
      group: group ? groupRef(group) : (lesson?.group as LessonView['group']),
      // обʼєднання підгруп ставить одну пару всієї групи
      subgroup: joinLesson ? 0 : (lesson?.subgroup ?? body.subgroup ?? 0),
      pairFrom: pair,
      pairTo: body.pairTo ?? null,
      lesson,
      swapLesson,
      joinLesson,
      newTeacher: newTeacher ? teacherRef(newTeacher) : null,
      newDiscipline: newDiscipline ? disciplineRef(newDiscipline) : null,
      newRoom: newRoom ? roomRef(newRoom) : null,
      secondTeacher: secondTeacher ? teacherRef(secondTeacher) : null,
      secondRoom: secondRoom ? roomRef(secondRoom) : null,
      reasonCode: body.reasonCode as ReasonCode,
      reasonText: body.reasonText ?? null,
      absenceId: body.absenceId ?? null,
    },
    { at: now, actor: ADMIN_ACTOR, mode: settings.approvalMode, timeoutMinutes: settings.confirmTimeoutMinutes },
  );
  requireNoCompetingDecision(change);
  refuseConflicts(changeConflicts(world(), change));
  saveChange(change);
  emitChange(change);
  if (change.status === 'PENDING_CONFIRMATION') requestConfirmation(change);
  return change;
}

/**
 * POST /api/admin/changes/batch — як одна транзакція core: рішення створюються по черзі (наступне бачить
 * попередні), а будь-яка 400/409 відкочує вже створені; поля помилок — `changes[i].поле`.
 */
export async function createChangesBatch(items: Array<Partial<CreateChangeRequest>> | undefined, now: Date): Promise<ChangeRecord[]> {
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_BATCH) {
    throw badRequest('Перевірте дані змін.', [{ field: 'changes', message: `Від 1 до ${MAX_BATCH} змін` }]);
  }
  const created: ChangeRecord[] = [];
  for (const [index, item] of items.entries()) {
    try {
      created.push(createChange(item, now));
    } catch (thrown) {
      for (const change of created) {
        cancelSimulatedReply(change.id);
        world().changes.delete(change.id);
      }
      if (!(thrown instanceof Response)) throw thrown;
      const body = (await thrown.clone().json()) as { detail?: string; errors?: FieldErrorDto[]; conflicts?: Conflict[] };
      if (thrown.status === 400) {
        throw badRequest(
          body.detail ?? 'Перевірте дані змін.',
          (body.errors ?? []).map((error) => ({ ...error, field: `changes[${index}].${error.field}` })),
        );
      }
      throw thrown;
    }
  }
  return created;
}

// ───────────────────────── Зміни: життєвий цикл ─────────────────────────

/** Надсилає запит викладачу в Telegram і (у браузерному моку) планує його відповідь. */
function requestConfirmation(change: ChangeRecord): void {
  const teacherId = change.new.teacher?.id;
  if (!teacherId) return;
  recordConfirmationRequest(change.id, teacherId, {
    date: change.date,
    pair: change.pairFrom,
    pairTo: change.pairTo === change.pairFrom ? null : change.pairTo,
    groupCode: change.group.code,
  });
  // з ботом запит без привʼязаного чату не доходить — відповіді не буде, диспетчер підтверджує вручну;
  // без бота запит лежить у кабінеті (і йде листом), тож відповісти може кожен викладач
  if (mockTelegramEnabled() && !isTeacherBound(teacherId)) return;
  scheduleSimulatedReply(
    change.id,
    () => {
      const current = world().changes.get(change.id);
      if (!current || current.status !== 'PENDING_CONFIRMATION') return null;
      const pairs = teacherSlots(world(), teacherId, current.date).size - 1;
      return simulatedDecision(current.id, pairs);
    },
    (decision, comment) => {
      const current = world().changes.get(change.id);
      if (current?.status === 'PENDING_CONFIRMATION') replyToChange(current.id, teacherId, decision, comment, new Date());
    },
  );
}

/** DELETE /api/admin/changes/{id} → CANCELLED: пара знову потребує рішення. Повтор — без помилки (204). */
export function cancelChange(id: Uuid, now: Date): ChangeRecord {
  const change = getChange(id);
  if (change.status === 'CANCELLED') return change;
  if (change.status === 'APPLIED') {
    throw businessRule('CHANGE_ALREADY_APPLIED', 'Зміна вже застосована в опублікованому розпорядженні. Щоб повернути пару, створіть нову зміну.');
  }
  cancelSimulatedReply(id);
  const next = saveChange(transition(change, 'CANCELLED', now, ADMIN_ACTOR, 'Рішення скасовано диспетчером', { confirmDeadline: null }));
  emitChange(next);
  return next;
}

/**
 * POST …/request-confirmation: нагадування в Telegram і новий строк відповіді. Як у core, запит можна надіслати
 * й після відмови (DECLINED → PENDING_CONFIRMATION) — наприклад, коли диспетчер домовився телефоном. Про пару,
 * що вже минула, не питають (422 CHANGE_LESSON_OVER); строк — не пізніше за початок пари (`confirmDeadline`).
 */
export function resendConfirmation(id: Uuid, now: Date): ChangeRecord {
  const change = getChange(id);
  if (!change.new.teacher) {
    throw businessRule('CHANGE_WITHOUT_TEACHER', 'Ця зміна не призначає викладача, тому підтвердження не потрібне.');
  }
  if (change.secondSubgroup) {
    throw businessRule('CHANGE_SPLIT_SUBGROUPS', 'Пару, поділену на підгрупи, диспетчер погоджує з обома викладачами сам: запит не надсилається.');
  }
  // порядок перевірок — як у ChangeWorkflow.requestConfirmation: спершу «пара минула», потім перехід стану
  if (lessonOver(change, now)) {
    throw businessRule('CHANGE_LESSON_OVER', 'Пара вже минула — просити викладача підтвердити заміну запізно.');
  }
  if (change.status !== 'PENDING_CONFIRMATION' && change.status !== 'DECLINED') {
    throw businessRule('CHANGE_ILLEGAL_TRANSITION', 'Запит можна надіслати лише для заміни, що чекає відповіді або була відхилена.');
  }
  if (change.status === 'DECLINED') {
    // відхилена зміна пари не тримає: доки вона чекала, пару могли вирішити інакше, а викладача — зайняти
    requireNoCompetingDecision(change);
    refuseConflicts(changeConflicts(world(), change));
  } else refuseConflicts(absentSubstituteConflicts(world(), change));
  const deadline = confirmDeadline(change, now, currentSettings().confirmTimeoutMinutes);
  const next = saveChange(
    transition(change, 'PENDING_CONFIRMATION', now, ADMIN_ACTOR, 'Запит надіслано повторно', { confirmDeadline: deadline }),
  );
  emitChange(next);
  requestConfirmation(next);
  return next;
}

/** POST …/confirm: диспетчер підтверджує сам (домовився телефоном). Відхилену core так не підтверджує (422). */
export function confirmByAdmin(id: Uuid, now: Date): ChangeRecord {
  const change = getChange(id);
  if (change.status === 'DECLINED') {
    throw businessRule('CHANGE_DECLINED', 'Викладач відмовився від цієї заміни. Надішліть запит ще раз або оберіть іншого викладача.');
  }
  if (change.status !== 'PENDING_CONFIRMATION' && change.status !== 'DRAFT') {
    throw businessRule('CHANGE_ILLEGAL_TRANSITION', 'Підтвердити можна лише заміну, що чекає відповіді.');
  }
  refuseConflicts(absentSubstituteConflicts(world(), change));
  cancelSimulatedReply(id);
  const next = saveChange(transition(change, 'CONFIRMED', now, ADMIN_ACTOR, 'Підтверджено диспетчером', { confirmDeadline: null }));
  emitChange(next);
  return next;
}

const LESSON_OVER_FOR_DECLINE = 'Пара вже минула — відмовитися вже не можна.';

/** Чому відповідь уже не приймається — як `ChangeReplies.alreadyDecided` у core. */
function alreadyDecided(status: ChangeStatus): string {
  switch (status) {
    case 'CONFIRMED':
      return 'Заміну вже підтверджено. Якщо не можете провести цю пару, зверніться до диспетчера.';
    case 'APPLIED':
      return 'Заміна вже в опублікованому розпорядженні. Якщо не можете провести цю пару, зверніться до диспетчера.';
    case 'DECLINED':
      return 'Ви вже відмовилися від цієї заміни. Диспетчер обере інший варіант.';
    case 'CANCELLED':
      return 'Цю заміну вже скасовано, пару вести не потрібно.';
    case 'DRAFT':
    case 'PENDING_CONFIRMATION':
      return `Заміна не очікує відповіді (статус «${STATUS_IN_REFUSAL[status]}»).`;
  }
}

/** POST /api/internal/changes/{id}/reply — так бот передає відповідь викладача. */
export function replyToChange(id: Uuid, teacherId: string | undefined, decision: ReplyDecision | undefined, comment: string | null | undefined, now: Date): ChangeRecord {
  if (decision !== 'CONFIRM' && decision !== 'DECLINE') {
    throw badRequest('Невідома відповідь.', [{ field: 'decision', message: 'CONFIRM або DECLINE' }]);
  }
  const change = getChange(id);
  const assigned = change.new.teacher?.id === teacherId || change.secondSubgroup?.teacher?.id === teacherId;
  if (!teacherId || !assigned) {
    throw problem({ status: 403, detail: 'Заміна призначена іншому викладачу' });
  }
  if (change.approvalMode === 'NOTIFY') return answerNotice(change, decision, comment, now);
  // як ChangeReplies у core: поділ на підгрупи вже підтверджено диспетчером (AUTO), тож тут і відповідь будь-якого з двох
  if (change.status !== 'PENDING_CONFIRMATION') throw conflict(alreadyDecided(change.status));
  if (decision === 'CONFIRM') refuseConflicts(absentSubstituteConflicts(world(), change));
  else if (lessonOver(change, now)) throw businessRule('CHANGE_LESSON_OVER', LESSON_OVER_FOR_DECLINE);
  cancelSimulatedReply(id);
  const to = decision === 'CONFIRM' ? 'CONFIRMED' : 'DECLINED';
  const next = saveChange(
    transition(change, to, now, change.new.teacher?.shortName ?? 'telegram', comment?.trim() || null, {
      respondedAt: now.toISOString(),
      confirmDeadline: null,
      responseComment: comment?.trim() || null,
    }),
  );
  emitChange(next);
  return next;
}

/**
 * Як ChangeReplies у core для NOTIFY: «Добре» лишає статус, «Не можу» відхиляє ще не опубліковану заміну, а
 * опубліковану лишає (заперечення — диспетчер готує виправлення). Повтор тієї самої відповіді нічого не змінює.
 */
function answerNotice(change: ChangeRecord, decision: ReplyDecision, comment: string | null | undefined, now: Date): ChangeRecord {
  const inForce = change.status === 'CONFIRMED' || change.status === 'APPLIED';
  if (change.teacherAnswer === decision && (inForce || change.status === 'DECLINED')) return change;
  if (!inForce) {
    throw conflict(alreadyDecided(change.status));
  }
  if (change.teacherAnswer === 'DECLINE') throw conflict('Ви вже повідомили, що не можете провести цю пару. Диспетчер виправить розпорядження.');
  if (decision === 'DECLINE' && lessonOver(change, now)) throw businessRule('CHANGE_LESSON_OVER', LESSON_OVER_FOR_DECLINE);
  const text = comment?.trim() || null;
  const to = decision === 'DECLINE' && change.status === 'CONFIRMED' ? 'DECLINED' : change.status;
  const note =
    decision === 'CONFIRM'
      ? 'Викладач побачив заміну'
      : to === 'DECLINED'
        ? 'Викладач не може провести пару'
        : 'Викладач не може провести пару, а заміна вже в розпорядженні: потрібне виправлення';
  const next = saveChange(
    transition(change, to, now, change.new.teacher?.shortName ?? 'telegram', text ?? note, {
      respondedAt: now.toISOString(),
      responseComment: text,
      teacherAnswer: decision,
    }),
  );
  emitChange(next);
  return next;
}

/**
 * PUT /api/admin/changes/{id} `{newRoomId?, reasonCode, reasonText?, version}` — як ChangeCommands.update у core:
 * лише аудиторія й причина; без `version` → 400 (поле version), застаріла → 409 `stale-data`;
 * редагувати можна відкриту чи відхилену.
 * `newRoomId` замінює аудиторію рішення (null — без окремої аудиторії).
 */
export function updateChange(id: Uuid, body: Partial<UpdateChangeRequest>): ChangeRecord {
  const change = getChange(id);
  if (body.version === undefined || body.version === null) {
    throw badRequest('Перевірте дані зміни.', [{ field: 'version', message: 'Вкажіть версію зміни (поле version з відповіді)' }]);
  }
  if (body.version !== change.version) throw staleData();
  const editable = change.status === 'DRAFT' || change.status === 'PENDING_CONFIRMATION' || change.status === 'CONFIRMED' || change.status === 'DECLINED';
  if (!editable) throw businessRule('CHANGE_NOT_EDITABLE', 'Зміну з цим статусом редагувати не можна.');
  const errors: FieldErrorDto[] = [];
  if (!body.reasonCode || !REASON_CODES.includes(body.reasonCode)) errors.push({ field: 'reasonCode', message: 'Оберіть причину' });
  const reasonText = body.reasonText?.trim() || null;
  if (reasonText && reasonText.length > MAX_REASON_TEXT) errors.push({ field: 'reasonText', message: `Не довше ${MAX_REASON_TEXT} символів` });
  const room = body.newRoomId ? findRoom(body.newRoomId) : undefined;
  if (body.newRoomId && !room) throw businessRule('REFERENCE_NOT_FOUND', 'Аудиторію не знайдено.');
  if (errors.length > 0) throw badRequest('Перевірте дані зміни.', errors);
  const reasonCode = body.reasonCode as ReasonCode;
  if (change.kind === 'DISCIPLINE_FINISHED' && reasonCode !== 'FINISHED') {
    throw businessRule('CHANGE_INVALID', 'Для вичитаної дисципліни причина — «Вичит.».');
  }
  if (change.kind === 'ROOM_CHANGE' && !room) throw businessRule('CHANGE_INVALID', 'Для заміни аудиторії вкажіть нову аудиторію.');
  if (change.kind === 'CANCEL' && room) throw businessRule('CHANGE_INVALID', 'Скасована пара не має аудиторії.');
  const updated: ChangeRecord = {
    ...change,
    reasonCode,
    reasonText,
    printedReason: printedReason(change.kind, reasonCode, reasonText),
    new: { ...change.new, room: room ? roomRef(room) : null },
    version: change.version + 1,
  };
  // відкриту зміну core перевіряє заново: замінника могли тим часом зареєструвати відсутнім
  if (OPEN_STATUSES.has(updated.status)) refuseConflicts(absentSubstituteConflicts(world(), updated));
  const next = saveChange(updated);
  emitChange(next);
  return next;
}

/** На публікації підтверджені зміни розпорядження стають внесеними (DOMAIN §7). */
export function applyChanges(ids: readonly Uuid[], orderId: Uuid, number: number, now: Date): ChangeRecord[] {
  const applied: ChangeRecord[] = [];
  for (const id of new Set(ids)) {
    const change = world().changes.get(id);
    if (!change || change.status !== 'CONFIRMED') continue;
    const next = saveChange(transition(change, 'APPLIED', now, ADMIN_ACTOR, `Внесено в розпорядження №${number}`, { orderId }));
    emitChange(next);
    applied.push(next);
  }
  return applied;
}
