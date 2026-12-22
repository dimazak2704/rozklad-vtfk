/**
 * «Нова зміна» без відсутності: додаткова пара (відпрацювання), інша аудиторія, інший викладач на пару, «пари не
 * буде», вичитана дисципліна — і зміна рішення, яке вже в опублікованому розпорядженні. Чисті функції: що можна
 * обрати, які поля обовʼязкові й яке тіло піде в POST /admin/changes.
 */
import type { LoadItem } from '@/api/load';
import type { AbsenceDto, ChangeDto, ChangeKind, CreateChangeRequest, IsoDate, LessonView, ReasonCode, Uuid } from '@/api/types';
import { changePairNumbers } from '@/lib/change-pairs';
import { formatShortWeekdayDate, isIsoDate } from '@/lib/date';
import { changeCohort } from '../format';
import { absenceHolds, isOpenDecision, placedSides, refusalSettledBy, removesLesson } from '../model';

const ALL_PAIRS = [1, 2, 3, 4, 5, 6, 7, 8] as const;

/**
 * Номери пар, які є в цей день за дзвінками: у пʼятницю 2-га зміна коротша, тож 7–8 пар немає. Поки дзвінків
 * не знаємо (вантажаться чи профілю немає), — усі вісім: сервер сам відповість, якщо пари не буде.
 */
export function pairsOfDay(slots: ReadonlyArray<{ pair: number }> | null | undefined): number[] {
  if (!slots || slots.length === 0) return [...ALL_PAIRS];
  return [...new Set(slots.map((slot) => slot.pair))].sort((a, b) => a - b);
}

/** Текст причини, якої розпорядження не друкує: додаткова пара й заміна аудиторії йдуть окремими розділами. */
const ADDITIONAL_REASON = 'Додаткова пара';
const ROOM_REASON = 'Заміна аудиторії';

export type NewChangeMode = 'additional' | 'room' | 'teacher' | 'cancel' | 'finished';

export const NEW_CHANGE_MODES: ReadonlyArray<{
  value: NewChangeMode;
  label: string;
  hint: string;
}> = [
  {
    value: 'additional',
    label: 'Додаткова пара',
    hint: 'Відпрацювання чи пара понад розклад — у розпорядженні «ДОДАТКОВО».',
  },
  {
    value: 'room',
    label: 'Інша аудиторія',
    hint: 'Пара лишається, міняється лише аудиторія — розділ «Заміна аудиторій».',
  },
  {
    value: 'teacher',
    label: 'Інший викладач',
    hint: 'Пару групи веде інший викладач: свою дисципліну («Зв.зам.») чи цю саму.',
  },
  {
    value: 'cancel',
    label: 'Пари не буде',
    hint: 'Пару знімаємо без заміни — у розпорядженні «Пари не буде».',
  },
  {
    value: 'finished',
    label: 'Вичитано',
    hint: 'Після публікації знімуться ця й усі наступні пари дисципліни в групи до кінця семестру. Повернути їх можна лише додатковими парами.',
  },
];

/** Чим можна змінити рішення з опублікованого розпорядження: додаткова пара й «вичитано» — це вже не про нього. */
export const PUBLISHED_MODES: readonly NewChangeMode[] = ['teacher', 'room', 'cancel'];

/** Рішення з опублікованого розпорядження: за ним у розкладі групи шукаємо пари, які воно поставило. */
export interface PublishedDecision {
  changeId: Uuid;
  pairs: readonly number[];
  /** Хто й що веде: після пізнішої заміни аудиторії пара в розкладі вже під іншою зміною. */
  sides: ReadonlyArray<{ disciplineId: Uuid | null; teacherId: Uuid | null }>;
}

/**
 * Що вже обрано у формі: з адреси «Заміни» з «Обліку годин» (`?group=…&discipline=…&suggest=…`) — вид, група й
 * дисципліна; із зміни, від якої викладач відмовився (`prefillFromDeclined`), чи з опублікованого рішення
 * (`prefillFromPublished`) — ще дата, пари й заняття.
 */
export interface NewChangePrefill {
  mode: NewChangeMode;
  groupId: Uuid | null;
  disciplineId: Uuid | null;
  date?: IsoDate;
  pairs?: readonly number[];
  lessonId?: Uuid | null;
  roomId?: Uuid | null;
  /** «Облік годин»: скільки пар бракує дисципліні (форма нагадує, що їх можна розкласти на кілька днів). */
  missingLessons?: number | null;
  /** Зміна з відмовою, яку нова заміняє: після створення нової її прибираємо. */
  replaces?: { changeId: Uuid; teacherId: Uuid | null } | null;
  /** Зміна з відмовою обʼєднувала підгрупи: друга спроба теж для всієї групи. */
  join?: boolean;
  /** Змінюємо рішення з опублікованого розпорядження: обирати лише з пар, які воно поставило. */
  published?: PublishedDecision | null;
  /** Повертаємо пару, яку опубліковане розпорядження скасувало: вона піде додатковою. */
  restores?: boolean;
  /** Код групи для пояснення, коли групу й дату вже не обирають (`published`, `restores`). */
  groupCode?: string;
  /** Підгрупа пари, яку повертаємо чи від якої відмовилися (0 — уся група). */
  subgroup?: number;
  /** Викладача пари відпустили: з навантаження його не підставляємо. */
  absentTeacherId?: Uuid | null;
  /** Чия пара, яку повертаємо, за розкладом: у списку він перший (якщо на місці — його й підставляємо). */
  ownTeacherId?: Uuid | null;
}

/**
 * Друга спроба для зміни без відсутності, від якої викладач відмовився: та сама група, дата й пари (додаткова
 * пара — ще дисципліна й аудиторія), обрати треба лише іншого викладача. Інші види викладача не мають — null.
 */
export function prefillFromDeclined(change: ChangeDto): NewChangePrefill | null {
  if (change.status !== 'DECLINED') return null;
  const replaces = { changeId: change.id, teacherId: change.new.teacher?.id ?? null };
  if (change.kind === 'ADDITIONAL') {
    const pairs = Array.from({ length: change.pairTo - change.pairFrom + 1 }, (_, i) => change.pairFrom + i);
    return {
      mode: 'additional',
      groupId: change.group.id,
      disciplineId: change.new.discipline?.id ?? null,
      date: change.date,
      pairs,
      subgroup: change.subgroup,
      roomId: change.new.room?.id ?? null,
      replaces,
    };
  }
  if ((change.kind === 'REPLACE_TEACHER' || change.kind === 'REPLACE_DISCIPLINE') && change.originalLessonId) {
    return {
      mode: 'teacher',
      groupId: change.group.id,
      disciplineId: null,
      date: change.date,
      lessonId: change.originalLessonId,
      replaces,
      ...(change.joinLessonId ? { join: true } : {}),
    };
  }
  return null;
}

/**
 * Нове рішення замість того, що вже в опублікованому розпорядженні (його саме core не скасовує): змінюємо пару, яку воно
 * поставило, а скасовану повертаємо додатковою — в обох випадках окремим рядком у виправленні.
 */
export function prefillFromPublished(change: ChangeDto): NewChangePrefill | null {
  if (change.status !== 'APPLIED') return null;
  const about = { groupId: change.group.id, groupCode: change.group.code, date: change.date };
  if (removesLesson(change)) {
    return {
      ...about,
      mode: 'additional',
      restores: true,
      disciplineId: change.original.discipline?.id ?? null,
      lessonId: change.originalLessonId,
      pairs: changePairNumbers(change),
      subgroup: change.subgroup,
      roomId: change.original.room?.id ?? null,
      // за відсутністю пару зняли, бо викладача немає; без неї його навантаження й підказує, хто вів
      absentTeacherId: change.absenceId ? (change.original.teacher?.id ?? null) : null,
      ownTeacherId: change.original.teacher?.id ?? null,
    };
  }
  return {
    ...about,
    mode: change.kind === 'ROOM_CHANGE' ? 'room' : 'teacher',
    disciplineId: null,
    published: {
      changeId: change.id,
      pairs: changePairNumbers(change),
      sides: placedSides(change).map((side) => ({
        disciplineId: (side.discipline ?? change.new.discipline ?? change.original.discipline)?.id ?? null,
        teacherId: side.teacher?.id ?? null,
      })),
    },
  };
}

/** Пари групи, які поставило опубліковане рішення (блок, поділ і кілька додаткових пар — кілька). */
export function publishedLessons<T extends Pick<LessonView, 'pair' | 'kind' | 'changeId' | 'discipline' | 'teacher'>>(
  lessons: readonly T[],
  published: PublishedDecision,
): T[] {
  return lessons.filter(
    (lesson) =>
      lesson.kind !== 'CANCELLED' &&
      (lesson.changeId === published.changeId ||
        (lesson.changeId !== null &&
          published.pairs.includes(lesson.pair) &&
          published.sides.some((side) => side.disciplineId === lesson.discipline.id && side.teacherId === (lesson.teacher?.id ?? null)))),
  );
}

export function prefillFromParams(params: URLSearchParams): NewChangePrefill | null {
  const suggest = params.get('suggest');
  if (suggest !== 'ADDITIONAL' && suggest !== 'DISCIPLINE_FINISHED') return null;
  const lessons = Number(params.get('lessons'));
  return {
    mode: suggest === 'ADDITIONAL' ? 'additional' : 'finished',
    groupId: params.get('group'),
    disciplineId: params.get('discipline'),
    missingLessons: suggest === 'ADDITIONAL' && Number.isInteger(lessons) && lessons > 0 ? lessons : null,
  };
}

/** Чи ті самі номери пар (порядок неважливий). */
export function samePairs(a: readonly number[], b: readonly number[] | undefined): boolean {
  return b !== undefined && a.length === b.length && a.every((pair) => b.includes(pair));
}

/** Пари підряд: [3, 4] → {3, 4}; [3] → {3, 3}; [2, 4] чи [] → null (додаткові пари — лише суцільним блоком). */
export function pairRange(pairs: readonly number[]): { from: number; to: number } | null {
  if (pairs.length === 0) return null;
  const sorted = [...new Set(pairs)].sort((a, b) => a - b);
  const from = sorted[0] as number;
  const to = sorted[sorted.length - 1] as number;
  return to - from + 1 === sorted.length ? { from, to } : null;
}

/** Хто веде дисципліну групи за навантаженням: уся група (0) чи кожна підгрупа окремо. */
export function loadTeachers(load: readonly LoadItem[] | undefined, groupId: Uuid | null, disciplineId: Uuid | null): LoadItem['teachers'] {
  if (!load || !groupId || !disciplineId) return [];
  const item = load.find((entry) => entry.group.id === groupId && entry.discipline.id === disciplineId);
  return item ? [...item.teachers].sort((a, b) => a.subgroup - b.subgroup) : [];
}

/** Дисципліни групи, які веде викладач (за навантаженням) — для «Зв.зам.»: замінник веде свою дисципліну. */
export function teacherDisciplines(load: readonly LoadItem[] | undefined, groupId: Uuid | null, teacherId: Uuid | null): LoadItem['discipline'][] {
  if (!load || !groupId || !teacherId) return [];
  return load
    .filter((entry) => entry.group.id === groupId && entry.teachers.some((t) => t.teacher.id === teacherId))
    .map((entry) => entry.discipline);
}

/**
 * Дисципліна «Іншого викладача» за замовчуванням: та сама, що й у пари, якщо замінник її веде (звичайна заміна);
 * інакше — його власна дисципліна групи («Зв.зам.»); без навантаження — дисципліна пари.
 */
export function defaultTeacherDiscipline(
  own: readonly LoadItem['discipline'][],
  lesson: Pick<LessonView, 'discipline'> | null,
): Uuid | null {
  if (lesson && own.some((d) => d.id === lesson.discipline.id)) return lesson.discipline.id;
  return own[0]?.id ?? lesson?.discipline.id ?? null;
}

/**
 * Хто веде підгрупи дисципліни за навантаженням: обидві підгрупи з різними викладачами — дисципліна йде підгрупами
 * (Ін.мова); інакше null. Обидві підгрупи в одного викладача — це не поділ: core вимагає двох різних викладачів.
 */
export function loadSplitTeachers(assigned: LoadItem['teachers']): { first: Uuid; second: Uuid } | null {
  const first = assigned.find((t) => t.subgroup === 1)?.teacher.id;
  const second = assigned.find((t) => t.subgroup === 2)?.teacher.id;
  return first && second && first !== second ? { first, second } : null;
}

/**
 * Пару всієї групи можна поділити на підгрупи, лише коли її заміняє інша дисципліна (взаємна заміна «Зв.зам.»,
 * REPLACE_DISCIPLINE): пару підгрупи не ділять, а та сама дисципліна — це вже інший викладач, не поділ.
 */
export function canSplit(values: Pick<NewChangeValues, 'mode' | 'disciplineId' | 'lesson'>): boolean {
  return values.mode === 'teacher' && values.lesson !== null && values.lesson.subgroup === 0 && teacherChangeKind(values) === 'REPLACE_DISCIPLINE';
}

type JoinLesson = Pick<LessonView, 'id' | 'pair' | 'subgroup' | 'discipline' | 'teacher' | 'room'>;

/**
 * Пара іншої підгрупи на тій самій парі, з якою пару підгрупи можна обʼєднати (навпаки до поділу): вона теж має
 * відбутися. Для пари всієї групи — null.
 */
export function joinPartner<T extends Pick<LessonView, 'id' | 'pair' | 'subgroup' | 'kind' | 'changeId'>>(
  lessons: readonly T[],
  lesson: Pick<LessonView, 'id' | 'pair' | 'subgroup'> | null,
): T | null {
  if (!lesson || lesson.subgroup === 0) return null;
  return (
    lessons.find(
      (other) =>
        other.id !== lesson.id &&
        other.pair === lesson.pair &&
        other.subgroup > 0 &&
        other.subgroup !== lesson.subgroup &&
        lessonSelectable(other, 'teacher'),
    ) ?? null
  );
}

/**
 * Пару підгрупи можна обʼєднати з парою іншої підгрупи в одну пару всієї групи, лише коли її заміняє інша
 * дисципліна (REPLACE_DISCIPLINE, як у core) і пара іншої підгрупи на цій самій парі є.
 */
export function canJoin(values: Pick<NewChangeValues, 'mode' | 'disciplineId' | 'lesson' | 'joinLesson'>): boolean {
  const { lesson, joinLesson } = values;
  return (
    values.mode === 'teacher' &&
    lesson !== null &&
    lesson.subgroup > 0 &&
    Boolean(joinLesson) &&
    joinLesson?.pair === lesson.pair &&
    joinLesson.subgroup > 0 &&
    joinLesson.subgroup !== lesson.subgroup &&
    teacherChangeKind(values) === 'REPLACE_DISCIPLINE'
  );
}

/** Обʼєднання підгруп увімкнено і воно можливе для цієї пари й дисципліни. */
export function isJoin(values: NewChangeValues): boolean {
  return Boolean(values.join) && canJoin(values);
}

/**
 * Змінити можна кожну пару, яка відбудеться, — і ту, яку поставило опубліковане розпорядження (нове рішення піде в його
 * виправлення). Скасованої core не змінить. «Вичитано» стосується дисципліни за розкладом, тож лише звичайної пари.
 */
export function lessonSelectable(lesson: Pick<LessonView, 'kind' | 'changeId'>, mode: NewChangeMode): boolean {
  if (mode === 'finished') return lesson.changeId === null && lesson.kind === 'REGULAR';
  return lesson.kind !== 'CANCELLED';
}

/** Пари, для яких уже є неопубліковане рішення (і друга пара перестановки чи обʼєднання): вдруге core їх не вирішує. */
export function decidedLessonIds(changes: readonly ChangeDto[]): ReadonlySet<Uuid> {
  return new Set(
    changes.filter(isOpenDecision).flatMap((change) => [change.originalLessonId, change.swapLessonId, change.joinLessonId].filter((id) => id != null)),
  );
}

export interface NewChangeValues {
  mode: NewChangeMode;
  groupId: Uuid | null;
  date: IsoDate;
  /** Додаткова пара: номери пар (підряд). */
  pairs: readonly number[];
  subgroup: number;
  disciplineId: Uuid | null;
  teacherId: Uuid | null;
  roomId: Uuid | null;
  /** Інша аудиторія, інший викладач, «пари не буде», вичитано: пара групи цього дня. */
  lesson: Pick<LessonView, 'id' | 'pair' | 'subgroup' | 'discipline'> | null;
  reasonCode: ReasonCode;
  reasonText: string;
  /**
   * «Інший викладач»: пару всієї групи ділять на підгрупи — `teacherId` / `roomId` для 1 підгрупи, ці — для 2-ї.
   * Діє лише разом із `canSplit`.
   */
  split?: boolean;
  secondTeacherId?: Uuid | null;
  secondRoomId?: Uuid | null;
  /**
   * «Інший викладач»: пару підгрупи обʼєднують з парою іншої підгрупи (`joinLesson`) в одну пару всієї групи;
   * `roomId` — аудиторія цієї пари (без неї — аудиторія обраної пари). Діє лише разом із `canJoin`.
   */
  join?: boolean;
  joinLesson?: JoinLesson | null;
}

export type NewChangeErrors = Partial<
  Record<'groupId' | 'date' | 'pairs' | 'disciplineId' | 'teacherId' | 'secondTeacherId' | 'roomId' | 'lesson' | 'reasonText', string>
>;

export function validateNewChange(values: NewChangeValues): NewChangeErrors {
  const errors: NewChangeErrors = {};
  if (!values.groupId) errors.groupId = 'Оберіть групу';
  if (!values.date) errors.date = 'Вкажіть дату';
  else if (!isIsoDate(values.date)) errors.date = 'Дата у форматі дд.мм.рррр';
  if (values.mode === 'additional') {
    if (values.pairs.length === 0) errors.pairs = 'Оберіть пару';
    else if (!pairRange(values.pairs)) errors.pairs = 'Додаткові пари мають іти підряд';
    if (!values.disciplineId) errors.disciplineId = 'Оберіть дисципліну';
    if (!values.teacherId) errors.teacherId = 'Оберіть викладача';
    return errors;
  }
  if (!values.lesson) errors.lesson = 'Оберіть пару групи';
  if (values.mode === 'room' && !values.roomId) errors.roomId = 'Оберіть аудиторію';
  if (values.mode === 'teacher' && isSplit(values)) {
    if (!values.teacherId) errors.teacherId = 'Оберіть викладача 1 підгрупи';
    if (!values.secondTeacherId) errors.secondTeacherId = 'Оберіть викладача 2 підгрупи';
    else if (values.secondTeacherId === values.teacherId) errors.secondTeacherId = 'Підгрупи мають вести різні викладачі';
    if (values.reasonCode === 'OTHER' && !values.reasonText.trim()) errors.reasonText = 'Коротко вкажіть причину — вона піде в розпорядження';
  } else if (values.mode === 'teacher' || values.mode === 'cancel') {
    if (values.mode === 'teacher' && !values.teacherId) errors.teacherId = 'Оберіть викладача';
    if (values.reasonCode === 'OTHER' && !values.reasonText.trim()) errors.reasonText = 'Коротко вкажіть причину — вона піде в розпорядження';
  }
  return errors;
}

/** Поділ на підгрупи увімкнено і він можливий для цієї пари й дисципліни. */
export function isSplit(values: NewChangeValues): boolean {
  return Boolean(values.split) && canSplit(values);
}

/** Вид зміни «Інший викладач»: своя дисципліна замінника — REPLACE_DISCIPLINE, та сама — REPLACE_TEACHER. */
export function teacherChangeKind(values: Pick<NewChangeValues, 'disciplineId' | 'lesson'>): ChangeKind {
  return values.disciplineId && values.lesson && values.disciplineId !== values.lesson.discipline.id ? 'REPLACE_DISCIPLINE' : 'REPLACE_TEACHER';
}

/** Тіло POST /admin/changes (null — форма ще не заповнена; помилки дає `validateNewChange`). */
export function newChangeRequest(values: NewChangeValues): CreateChangeRequest | null {
  if (Object.keys(validateNewChange(values)).length > 0 || !values.groupId) return null;
  if (values.mode === 'additional') {
    const range = pairRange(values.pairs);
    if (!range) return null;
    return {
      kind: 'ADDITIONAL',
      date: values.date,
      pairFrom: range.from,
      pairTo: range.to,
      groupId: values.groupId,
      subgroup: values.subgroup,
      newDisciplineId: values.disciplineId,
      newTeacherId: values.teacherId,
      newRoomId: values.roomId,
      // додаткову пару розпорядження друкує без причини («ДОДАТКОВО»); код «інше» з коротким текстом лишається
      // в історії зміни (і без порожнього «Інше» там)
      reasonCode: 'OTHER',
      reasonText: values.reasonText.trim() || ADDITIONAL_REASON,
      absenceId: null,
    };
  }
  const lesson = values.lesson;
  if (!lesson) return null;
  const base = {
    date: values.date,
    pairFrom: lesson.pair,
    groupId: values.groupId,
    subgroup: lesson.subgroup,
    originalLessonId: lesson.id,
    absenceId: null,
  };
  switch (values.mode) {
    case 'room':
      return {
        ...base,
        kind: 'ROOM_CHANGE',
        newRoomId: values.roomId,
        reasonCode: 'OTHER',
        reasonText: ROOM_REASON,
      };
    case 'cancel':
      return {
        ...base,
        kind: 'CANCEL',
        reasonCode: values.reasonCode,
        reasonText: values.reasonCode === 'OTHER' ? values.reasonText.trim() || null : null,
      };
    case 'finished':
      return {
        ...base,
        kind: 'DISCIPLINE_FINISHED',
        reasonCode: 'FINISHED',
        reasonText: null,
      };
    case 'teacher': {
      if (isJoin(values) && values.joinLesson) {
        // пари обох підгруп → одна пара всієї групи іншої дисципліни; subgroup лишається обраної пари (як хоче core)
        return {
          ...base,
          kind: 'REPLACE_DISCIPLINE',
          newTeacherId: values.teacherId,
          newDisciplineId: values.disciplineId,
          newRoomId: values.roomId,
          joinLessonId: values.joinLesson.id,
          reasonCode: values.reasonCode,
          reasonText: values.reasonCode === 'OTHER' ? values.reasonText.trim() || null : null,
        };
      }
      if (isSplit(values)) {
        // пара всієї групи → дисципліна підгрупами: 1 підгрупа — new*, 2 підгрупа — second*
        return {
          ...base,
          kind: 'REPLACE_DISCIPLINE',
          newTeacherId: values.teacherId,
          newDisciplineId: values.disciplineId,
          newRoomId: values.roomId,
          secondTeacherId: values.secondTeacherId ?? null,
          secondRoomId: values.secondRoomId ?? null,
          reasonCode: values.reasonCode,
          reasonText: values.reasonCode === 'OTHER' ? values.reasonText.trim() || null : null,
        };
      }
      const kind = teacherChangeKind(values);
      return {
        ...base,
        kind,
        newTeacherId: values.teacherId,
        newDisciplineId: kind === 'REPLACE_DISCIPLINE' ? values.disciplineId : null,
        newRoomId: values.roomId,
        reasonCode: values.reasonCode,
        reasonText: values.reasonCode === 'OTHER' ? values.reasonText.trim() || null : null,
      };
    }
  }
}

const NBSP = ' ';

/** «3 пара», «3–4 пари»: число не відривається від слова. */
function pairsWord(from: number, to: number): string {
  return from === to ? `${from}${NBSP}пара` : `${from}–${to}${NBSP}пари`;
}

/** Що піде в тост і журнал: «Додаткова пара — 4КІ1, 3–4 пари, пт 20.11». */
export function newChangeLabel(mode: NewChangeMode, groupCode: string, pairs: { from: number; to: number }, day: string): string {
  const head = NEW_CHANGE_MODES.find((m) => m.value === mode)?.label ?? 'Зміна';
  const pairText = pairsWord(pairs.from, pairs.to);
  return `${head} — ${groupCode}, ${pairText}, ${day}`;
}

/**
 * Зміни поза рядками відсутніх, які ще діють, найраніші першими: без відсутності і ті, чию відсутність скасували вже
 * після публікації. Скасовані не показуємо, а з відмовою — показуємо: пари немає, доки диспетчер не обере іншого
 * викладача чи не прибере її (у відсутніх таку пару тримає список пар).
 */
export function standaloneChanges(changes: Iterable<ChangeDto>, absences: readonly AbsenceDto[]): ChangeDto[] {
  const all = [...changes];
  // відмова, після якої пару вже вирішено інакше, нічого не просить: з кнопкою «Інший викладач…» її вирішували б удруге
  const settled = (change: ChangeDto) => change.status === 'DECLINED' && all.some((other) => refusalSettledBy(change, other));
  return all
    // відкриті рішення скасованої відсутності core скасовує сам, лишаються лише опубліковані
    .filter((change) => change.absenceId === null || (change.status === 'APPLIED' && !absenceHolds(change, absences)))
    .filter((change) => change.status !== 'CANCELLED' && !settled(change))
    .sort((a, b) => a.date.localeCompare(b.date) || a.pairFrom - b.pairFrom || a.group.code.localeCompare(b.group.code, 'uk'));
}

/** Статуси, за яких додаткова пара вже тримає слот групи (до публікації її ще немає в розкладі групи). */
const HOLDS_SLOT: ReadonlySet<ChangeDto['status']> = new Set(['DRAFT', 'PENDING_CONFIRMATION', 'CONFIRMED', 'APPLIED']);

/**
 * Зайняті пари групи цього дня: номер → дисципліни. З розкладу групи (опублікований стан) і з додаткових пар
 * цієї дати, що ще не опубліковані, — зокрема щойно доданих у цьому ж вікні з «Обліку годин».
 * Скасовані пари розкладу й скасовані чи відхилені зміни слот не тримають.
 */
export function busyPairsOf(
  lessons: readonly Pick<LessonView, 'pair' | 'kind' | 'discipline'>[],
  changes: readonly ChangeDto[],
  groupId: Uuid | null,
  date: IsoDate,
): Map<number, string> {
  const out = new Map<number, string>();
  const add = (pair: number, name: string) => {
    const label = out.get(pair);
    if (!label) out.set(pair, name);
    else if (!label.split(', ').includes(name)) out.set(pair, `${label}, ${name}`);
  };
  for (const lesson of lessons) {
    if (lesson.kind !== 'CANCELLED') add(lesson.pair, lesson.discipline.shortName);
  }
  for (const change of changes) {
    if (change.kind !== 'ADDITIONAL' || !HOLDS_SLOT.has(change.status) || change.date !== date || change.group.id !== groupId) continue;
    const name = change.new.discipline?.shortName;
    if (!name) continue;
    for (let pair = change.pairFrom; pair <= change.pairTo; pair += 1) add(pair, name);
  }
  return out;
}

/** «4КІ1 · 3–4 пари», «3ОБ (1 п/г) · 4 пара» (із датою на тижні) — пари не розриваються з числом. */
export function standaloneHeading(change: ChangeDto, showDate: boolean): string {
  const pairs = pairsWord(change.pairFrom, change.pairTo);
  return [showDate ? formatShortWeekdayDate(change.date) : null, changeCohort(change), pairs].filter(Boolean).join(' · ');
}
