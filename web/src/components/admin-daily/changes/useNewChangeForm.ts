import { useMemo, useState, type FormEvent } from 'react';
import { useCancelChange, useChangesForDates, useCreateChange, useTeacherAvailability } from '@/api/admin-daily';
import { errorMessage, isApiError, onlyWarnings } from '@/api/errors';
import { useLoadItems } from '@/api/load';
import { useBells } from '@/api/meta';
import { usePublicGroups, usePublicSchedule, usePublicTeachers } from '@/api/public';
import { qk } from '@/api/queryKeys';
import type { ChangeDto, Conflict, IsoDate, LessonView, ReasonCode, SemesterRef, Uuid } from '@/api/types';
import { notify } from '@/components/ui';
import { formatShortWeekdayInline, isIsoDate, nearestStudyDay } from '@/lib/date';
import { track } from '@/lib/undo/actions';
import { CANCEL_NEWS, changeCohort } from '../format';
import { reasonForOption } from '../model';
import { useTeacherLabel } from '../useTeacherLabel';
import {
  busyPairsOf,
  canJoin,
  canSplit,
  decidedLessonIds,
  defaultTeacherDiscipline,
  joinPartner,
  lessonSelectable,
  loadSplitTeachers,
  loadTeachers,
  newChangeLabel,
  newChangeRequest,
  pairsOfDay,
  publishedLessons,
  samePairs,
  teacherChangeKind,
  teacherDisciplines,
  validateNewChange,
  type NewChangeErrors,
  type NewChangeMode,
  type NewChangePrefill,
  type NewChangeValues,
} from './new-change';
import { useNewChangeOptions } from './useNewChangeOptions';

const NO_LESSONS: LessonView[] = [];
const NO_DATES: IsoDate[] = [];
const NO_CHANGES: ChangeDto[] = [];

export interface NewChangeFormState {
  mode: NewChangeMode;
  groupId: Uuid | null;
  date: IsoDate;
  pairs: number[];
  disciplineId: Uuid | null;
  /** null — підставляємо з навантаження (додаткова пара) чи нікого (інший викладач). */
  teacherId: Uuid | null;
  /** null — уся група або підгрупа викладача з навантаження. */
  subgroup: number | null;
  roomId: Uuid | null;
  lessonId: Uuid | null;
  /** null — причина за видом зміни. */
  reasonCode: ReasonCode | null;
  reasonText: string;
  /**
   * «Інший викладач» на пару всієї групи дисципліною підгрупами: null — як у навантаженні (ділиться — ділимо),
   * true / false — диспетчер увімкнув чи вимкнув сам.
   */
  split: boolean | null;
  /** Поділ: викладачі підгруп, обрані вручну (null — з навантаження; для 1 підгрупи без нього — «Хто проведе»). */
  firstTeacherId: Uuid | null;
  secondTeacherId: Uuid | null;
  /** Поділ: аудиторія 2 підгрупи (1 підгрупи — `roomId`). */
  secondRoomId: Uuid | null;
  /**
   * «Інший викладач» на пару підгрупи: обʼєднати з парою іншої підгрупи в одну пару всієї групи. null — як
   * у навантаженні (нова дисципліна йде всій групі — обʼєднуємо), true / false — диспетчер обрав сам.
   */
  join: boolean | null;
}

/** Поділ на підгрупи рахуємо від пари, викладача й дисципліни: змінилося щось із них — вибір підгруп починаємо заново. */
const SPLIT_RESET = { split: null, firstTeacherId: null, secondTeacherId: null, secondRoomId: null } as const;
const SPLIT_SOURCES: ReadonlyArray<keyof NewChangeFormState> = ['mode', 'groupId', 'date', 'lessonId', 'teacherId', 'disciplineId'];
/** Обʼєднання підгруп рахуємо від пари: інша пара — вибір починаємо заново (інший викладач вибору не скидає). */
const JOIN_SOURCES: ReadonlyArray<keyof NewChangeFormState> = ['mode', 'groupId', 'date', 'lessonId'];

function initialState(date: IsoDate, prefill: NewChangePrefill | null): NewChangeFormState {
  return {
    mode: prefill?.mode ?? 'additional',
    groupId: prefill?.groupId ?? null,
    // у вихідний пар немає: сторінку відкрили в неділю — форма пропонує понеділок
    date: prefill?.date ?? nearestStudyDay(date),
    pairs: [...(prefill?.pairs ?? [])],
    disciplineId: prefill?.disciplineId ?? null,
    teacherId: null,
    subgroup: prefill?.subgroup ?? null,
    roomId: prefill?.roomId ?? null,
    lessonId: prefill?.lessonId ?? null,
    reasonCode: null,
    reasonText: '',
    ...SPLIT_RESET,
    join: prefill?.join ?? null,
  };
}

interface NewChangeFormInput {
  open: boolean;
  date: IsoDate;
  semester: SemesterRef | null;
  prefill: NewChangePrefill | null;
  onCreated?: (change: ChangeDto) => void;
  onOpenChange: (open: boolean) => void;
}

/**
 * Стан і дані форми «Нова зміна»: що обрано, що підставлено з навантаження й розкладу групи, помилки й
 * збереження (з «Скасувати» в журналі дій і прибиранням зміни з відмовою, яку нова заміняє).
 */
export function useNewChangeForm({ open, date, semester, prefill, onCreated, onOpenChange }: NewChangeFormInput) {
  const [state, setState] = useState<NewChangeFormState>(() => initialState(date, prefill));
  const [showErrors, setShowErrors] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  // сервер відмовив саме через обрану пару (рішення для неї вже є): кажемо це під списком пар
  const [lessonRefusal, setLessonRefusal] = useState<string | null>(null);
  // скільки разів збереження спинила помилка в полі: щоразу вікно переводить до неї фокус
  const [stopped, setStopped] = useState(0);
  // 409 лише з попередженнями (замала аудиторія, не той тип): диспетчер може зберегти все одно
  const [warnings, setWarnings] = useState<Conflict[] | null>(null);
  const create = useCreateChange();
  const cancel = useCancelChange();
  const name = useTeacherLabel();

  const groups = usePublicGroups();
  const teachers = usePublicTeachers();
  const load = useLoadItems(open ? semester?.id : null, state.groupId);
  // набрана частково дата — ще не дата: ні дзвінків, ні розкладу за нею не просимо
  const validDate = isIsoDate(state.date);
  const bells = useBells(open && validDate ? state.date : null);
  // лише пари, що є цього дня за дзвінками (у пʼятницю 7–8 немає)
  const dayPairs = pairsOfDay(bells.data?.slots);
  const needsLesson = state.mode !== 'additional';
  // пари групи цього дня: для зміни пари — з чого обирати, для додаткової — які номери вже зайняті
  const schedule = usePublicSchedule('GROUP', state.groupId ?? undefined, state.date, state.date, { enabled: open && validDate && Boolean(state.groupId) });
  const dayLessons = useMemo(
    () => (schedule.data?.days ?? []).flatMap((day) => day.lessons).sort((a, b) => a.pair - b.pair || a.subgroup - b.subgroup),
    [schedule.data],
  );
  // рішення з розпорядження: обираємо лише з пар, які воно поставило; їх уже немає в розкладі — з усіх пар групи
  const decision = prefill?.published && state.groupId === prefill.groupId && state.date === prefill.date ? prefill.published : null;
  const ownLessons = useMemo(() => (decision ? publishedLessons(dayLessons, decision) : NO_LESSONS), [dayLessons, decision]);
  const published = decision !== null && (schedule.isPending || ownLessons.length > 0);
  const lessons = !needsLesson ? NO_LESSONS : published ? ownLessons : dayLessons;
  // рішення цієї дати, ще не опубліковані: у розкладі групи їх поки немає — ні додаткових пар (і щойно доданих тут же),
  // ні пар, які вже вирішено
  const dayChangesQuery = useChangesForDates(open && validDate && state.groupId ? [state.date] : NO_DATES);
  const dayChanges = dayChangesQuery.data[0];
  const busyPairs = useMemo(
    () => busyPairsOf(dayLessons, dayChanges ?? NO_CHANGES, state.groupId, state.date),
    [dayLessons, dayChanges, state.groupId, state.date],
  );
  const decided = useMemo(() => decidedLessonIds(dayChanges ?? NO_CHANGES), [dayChanges]);

  // пара: обрана явно; з «Обліку годин» («Вичитано») — перша пара цієї дисципліни в цей день, а з рішення — єдина його пара
  const suggestedLesson = published
    ? ownLessons.length === 1
      ? ownLessons[0]
      : undefined
    : prefill?.disciplineId
      ? lessons.find((l) => l.discipline.id === prefill.disciplineId && lessonSelectable(l, state.mode) && !decided.has(l.id))
      : undefined;
  const lesson = lessons.find((l) => l.id === state.lessonId) ?? (state.lessonId === null ? (suggestedLesson ?? null) : null);

  // повертаємо скасовану пару: хто на ній вільний, сервер каже за самою парою — доки її день і номер не змінили
  const restored =
    prefill?.restores && prefill.lessonId && !needsLesson && state.groupId === prefill.groupId && state.date === prefill.date && samePairs(state.pairs, prefill.pairs)
      ? prefill.lessonId
      : null;
  const availability = useTeacherAvailability(open ? (state.mode === 'teacher' ? (lesson?.id ?? null) : restored) : null, '');
  const freeIds = new Set((availability.data ?? []).filter((item) => item.status === 'FREE').map((item) => item.teacher.id));
  // список не прийшов — лишається звичайний, без зайнятості: конфлікт назве сервер
  const returning = restored !== null && !availability.isError;

  // додаткова пара: викладач і підгрупа — з навантаження, доки диспетчер не обрав сам
  const assigned = loadTeachers(load.data, state.groupId, state.disciplineId);
  // викладач, що вже відмовився від цієї пари, — не підставляємо його вдруге
  const declinedId = prefill?.replaces?.teacherId ?? null;
  const declinedTeacher = declinedId ? ((teachers.data ?? []).find((t) => t.id === declinedId) ?? null) : null;
  const loadSuggested = assigned.find((t) => t.subgroup === state.subgroup) ?? assigned[0] ?? null;
  // пара, яку повертаємо: чи викладач на місці й вільний, каже сервер (відсутність могли вже скасувати)
  const canLead = (id: Uuid) => id !== declinedId && (returning ? freeIds.has(id) : id !== prefill?.absentTeacherId);
  const suggested = loadSuggested && canLead(loadSuggested.teacher.id) ? loadSuggested : null;
  const own = teacherDisciplines(load.data, state.groupId, state.teacherId);

  const values: NewChangeValues =
    state.mode === 'additional'
      ? {
          mode: 'additional',
          groupId: state.groupId,
          date: state.date,
          // пара, якої в новий день немає, із запиту випадає
          pairs: state.pairs.filter((pair) => dayPairs.includes(pair)),
          subgroup: state.subgroup ?? loadSuggested?.subgroup ?? 0,
          disciplineId: state.disciplineId,
          teacherId: state.teacherId ?? suggested?.teacher.id ?? null,
          roomId: state.roomId,
          lesson: null,
          reasonCode: 'OTHER',
          reasonText: state.reasonText,
        }
      : {
          mode: state.mode,
          groupId: state.groupId,
          date: state.date,
          pairs: [],
          subgroup: lesson?.subgroup ?? 0,
          disciplineId: state.mode === 'teacher' ? (state.disciplineId ?? defaultTeacherDiscipline(own, lesson)) : null,
          teacherId: state.mode === 'teacher' ? state.teacherId : null,
          roomId: state.mode === 'finished' || state.mode === 'cancel' ? null : state.roomId,
          lesson,
          reasonCode: 'OTHER',
          reasonText: state.reasonText,
        };
  const reasonKind = state.mode === 'teacher' ? teacherChangeKind(values) : state.mode === 'cancel' ? 'CANCEL' : null;
  const reasonCode: ReasonCode = state.reasonCode ?? reasonForOption(reasonKind, undefined);
  values.reasonCode = reasonKind ? reasonCode : 'OTHER';

  // пара всієї групи → дисципліна, що йде підгрупами (Ін.мова): кожна підгрупа зі своїм викладачем і аудиторією
  const splitPossible = canSplit(values);
  const splitLoad = splitPossible ? loadSplitTeachers(loadTeachers(load.data, state.groupId, values.disciplineId)) : null;
  const split = splitPossible && (state.split ?? splitLoad !== null);
  // з навантаження підставляємо лише вільного на цій парі (список і так дає обрати тільки вільних) і не того,
  // хто вже відмовився; поки зайнятість не прийшла — нікого
  const fresh = (id: Uuid | null | undefined) => (id && id !== declinedId && freeIds.has(id) ? id : null);
  if (split) {
    values.split = true;
    values.teacherId = state.firstTeacherId ?? fresh(splitLoad?.first) ?? (splitLoad ? null : state.teacherId);
    values.secondTeacherId = state.secondTeacherId ?? fresh(splitLoad?.second);
    values.secondRoomId = state.secondRoomId;
  }

  // пара підгрупи → дисципліна для всієї групи: пару іншої підгрупи на цій парі теж замінює ця пара (навпаки до поділу)
  const partner = state.mode === 'teacher' && !split ? joinPartner(dayLessons.filter((l) => !decided.has(l.id)), lesson) : null;
  values.joinLesson = partner;
  const joinPossible = canJoin(values);
  // нова дисципліна за навантаженням іде всій групі — її пара для підгрупи зламала б когорту, тож обʼєднуємо самі
  const joinFromLoad = joinPossible && loadTeachers(load.data, state.groupId, values.disciplineId).some((t) => t.subgroup === 0);
  const join = joinPossible && (state.join ?? joinFromLoad);
  if (join) values.join = true;
  else if (state.mode === 'teacher' && !split) {
    // аудиторію «Інший викладач» обирають лише для підгруп поділеної пари чи для обʼєднаної; інакше — та, що була в пари
    values.roomId = null;
  }
  const errors: NewChangeErrors = { ...(showErrors ? validateNewChange(values) : {}), ...(lessonRefusal ? { lesson: lessonRefusal } : {}) };

  const options = useNewChangeOptions({
    open,
    groupId: state.groupId,
    groups: groups.data,
    teachers: teachers.data,
    load: load.data,
    availability: availability.data,
    roomAt: {
      date: validDate ? state.date : null,
      pairs: needsLesson ? (lesson ? [lesson.pair] : []) : values.pairs,
      ownRoomId: lesson?.room?.id ?? null,
      heldRoomId: join ? (partner?.room?.id ?? null) : null,
    },
    returning: returning ? { disciplineId: state.disciplineId, ownTeacherId: prefill?.ownTeacherId ?? null } : undefined,
  });

  const patch = (next: Partial<NewChangeFormState>) => {
    setFormError(null);
    setLessonRefusal(null);
    // інший вибір — інша зміна: попередження стосувались попередньої
    setWarnings(null);
    const reset = SPLIT_SOURCES.some((key) => key in next) ? SPLIT_RESET : null;
    const joinReset = JOIN_SOURCES.some((key) => key in next) ? { join: null } : null;
    setState((prev) => ({ ...prev, ...reset, ...joinReset, ...next }));
  };
  const setSplit = (on: boolean) => patch({ split: on, firstTeacherId: null, secondTeacherId: null, roomId: null, secondRoomId: null });
  const setJoin = (on: boolean) => patch({ join: on, roomId: null });
  const setMode = (mode: NewChangeMode) => {
    // інший вид — ще нічого не збережено: незаповнене в ньому — не помилка
    setShowErrors(false);
    // пара та сама, хоч що з нею робити, — доки новий вид її дозволяє
    const chosen = dayLessons.find((l) => l.id === state.lessonId);
    const keeps = published || mode === 'additional' || (chosen !== undefined && lessonSelectable(chosen, mode) && !decided.has(chosen.id));
    patch({
      mode,
      lessonId: keeps ? state.lessonId : null,
      teacherId: null,
      roomId: null,
      reasonCode: null,
      disciplineId: mode === 'additional' || mode === 'finished' ? state.disciplineId : null,
    });
  };

  const reset = () => {
    setState(initialState(date, prefill));
    setShowErrors(false);
    setFormError(null);
    setLessonRefusal(null);
    setWarnings(null);
  };

  /** Зберігає зміну; `acceptWarnings` — диспетчер побачив попередження й натиснув «Зберегти все одно». */
  const save = async (acceptWarnings: boolean) => {
    setShowErrors(true);
    const request = newChangeRequest(values);
    if (!request) {
      setStopped((n) => n + 1);
      return;
    }
    const body = acceptWarnings ? { ...request, acceptWarnings: true } : request;
    setFormError(null);
    setLessonRefusal(null);
    setWarnings(null);
    try {
      const created = await create.mutateAsync(body);
      const label = newChangeLabel(state.mode, changeCohort(created), { from: created.pairFrom, to: created.pairTo }, formatShortWeekdayInline(created.date));
      track({
        label: created.status === 'PENDING_CONFIRMATION' ? `${label}: чекає підтвердження` : label,
        note: created.status === 'PENDING_CONFIRMATION' ? CANCEL_NEWS : undefined,
        invalidate: [qk.admin.all],
        undo: () => cancel.mutateAsync(created.id),
      });
      // нова зміна заміняє ту, від якої відмовились: стару прибираємо, щоб у списку не висіла «відмова»
      const replaced = prefill?.replaces?.changeId;
      if (replaced) {
        try {
          await cancel.mutateAsync(replaced);
        } catch (error) {
          notify.error(error, 'Нову зміну збережено, але стару з відмовою прибрати не вдалося — приберіть її в «Інших змінах»');
        }
      }
      onCreated?.(created);
      onOpenChange(false);
      reset();
    } catch (error) {
      const soft = acceptWarnings ? null : onlyWarnings(error);
      if (soft) {
        setWarnings(soft);
      } else if (isApiError(error) && (error.conflicts.length > 0 || error.errors.length > 0)) {
        setFormError([...error.conflicts.map((c) => c.message), ...error.errors.map((e) => e.message)].join('; '));
      } else if (isApiError(error) && error.isConflict && needsLesson) {
        // 409 без переліку конфліктів — завжди про саму пару: її вже вирішили чи змінили
        setLessonRefusal(errorMessage(error));
        setStopped((n) => n + 1);
      } else if (isApiError(error) && (error.isConflict || error.status === 422)) {
        // відмова через правила: лишається у формі, доки диспетчер не змінить вибір
        setFormError(errorMessage(error));
      } else {
        notify.error(error, 'Не вдалося зберегти зміну');
      }
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    return save(false);
  };
  const saveAnyway = () => save(true);

  const declinedName = declinedTeacher ? name(declinedTeacher) : null;

  return {
    state,
    patch,
    setMode,
    // поділ на підгрупи
    split,
    splitPossible,
    splitFromLoad: splitLoad !== null,
    setSplit,
    // обʼєднання підгруп
    join,
    joinPossible,
    joinFromLoad,
    joinPartner: partner,
    setJoin,
    values,
    errors,
    reasonCode,
    formError,
    warnings,
    stopped,
    pending: create.isPending,
    submit,
    saveAnyway,
    reset,
    /** Змінюємо рішення з опублікованого розпорядження: групу, дату й пару вже відомо. */
    published,
    /** Повертаємо скасовану пару: відомо, хто на ній вільний (`options.freeTeacher`). */
    returning,
    // розклад і дзвінки дня
    slots: bells.data?.slots,
    dayPairs,
    busyPairs,
    decided,
    lessons,
    lesson,
    scheduleLoading: schedule.isPending && Boolean(state.groupId),
    scheduleFailed: schedule.isError,
    // навантаження
    assigned,
    suggested,
    own,
    teacherOf: (id: Uuid | null) => (teachers.data ?? []).find((teacher) => teacher.id === id) ?? null,
    declinedName,
    declinedHint: declinedName ? `Відмова: ${declinedName} — оберіть іншого` : undefined,
    // списки вибору
    options,
    loading: {
      groups: groups.isPending,
      teachers: teachers.isPending,
      availability: availability.isPending && Boolean(lesson ?? restored),
    },
  };
}

export type NewChangeForm = ReturnType<typeof useNewChangeForm>;
