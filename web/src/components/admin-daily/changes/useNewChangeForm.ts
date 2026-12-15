import { useMemo, useState, type FormEvent } from 'react';
import { useCancelChange, useCreateChange, useTeacherAvailability } from '@/api/admin-daily';
import { isApiError, onlyWarnings } from '@/api/errors';
import { useLoadItems } from '@/api/load';
import { useBells } from '@/api/meta';
import { usePublicGroups, usePublicSchedule, usePublicTeachers } from '@/api/public';
import { qk } from '@/api/queryKeys';
import type { ChangeDto, Conflict, IsoDate, LessonView, ReasonCode, SemesterRef, Uuid } from '@/api/types';
import { notify } from '@/components/ui';
import { formatShortWeekdayDate, isIsoDate, nearestStudyDay } from '@/lib/date';
import { track } from '@/lib/undo/actions';
import { reasonForOption } from '../model';
import { useTeacherLabel } from '../useTeacherLabel';
import {
  canJoin,
  canSplit,
  defaultTeacherDiscipline,
  joinPartner,
  lessonSelectable,
  loadSplitTeachers,
  loadTeachers,
  newChangeLabel,
  newChangeRequest,
  pairsOfDay,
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
    subgroup: null,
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
  const lessons = needsLesson ? dayLessons : NO_LESSONS;
  const busyPairs = useMemo(() => {
    const out = new Map<number, string>();
    for (const l of dayLessons) {
      if (l.kind === 'CANCELLED') continue;
      const label = out.get(l.pair);
      out.set(l.pair, label && label !== l.discipline.shortName ? `${label}, ${l.discipline.shortName}` : l.discipline.shortName);
    }
    return out;
  }, [dayLessons]);

  // пара: обрана явно, а з «Обліку годин» («Вичитано») — перша пара цієї дисципліни в цей день
  const lesson =
    lessons.find((l) => l.id === state.lessonId) ??
    (state.lessonId === null && prefill?.disciplineId
      ? (lessons.find((l) => l.discipline.id === prefill.disciplineId && lessonSelectable(l, state.mode)) ?? null)
      : null);

  // додаткова пара: викладач і підгрупа — з навантаження, доки диспетчер не обрав сам
  const assigned = loadTeachers(load.data, state.groupId, state.disciplineId);
  // викладач, що вже відмовився від цієї пари, — не підставляємо його вдруге
  const declinedId = prefill?.replaces?.teacherId ?? null;
  const declinedTeacher = declinedId ? ((teachers.data ?? []).find((t) => t.id === declinedId) ?? null) : null;
  const loadSuggested = assigned.find((t) => t.subgroup === state.subgroup) ?? assigned[0] ?? null;
  const suggested = loadSuggested && loadSuggested.teacher.id !== declinedId ? loadSuggested : null;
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
          roomId: state.mode === 'finished' ? null : state.roomId,
          lesson,
          reasonCode: 'OTHER',
          reasonText: state.reasonText,
        };
  const teacherKind = state.mode === 'teacher' ? teacherChangeKind(values) : null;
  const reasonCode: ReasonCode = state.reasonCode ?? reasonForOption(teacherKind, undefined);
  values.reasonCode = state.mode === 'teacher' ? reasonCode : 'OTHER';

  const availability = useTeacherAvailability(open && state.mode === 'teacher' && lesson ? lesson.id : null, '');

  // пара всієї групи → дисципліна, що йде підгрупами (Ін.мова): кожна підгрупа зі своїм викладачем і аудиторією
  const splitPossible = canSplit(values);
  const splitLoad = splitPossible ? loadSplitTeachers(loadTeachers(load.data, state.groupId, values.disciplineId)) : null;
  const split = splitPossible && (state.split ?? splitLoad !== null);
  // з навантаження підставляємо лише вільного на цій парі (список і так дає обрати тільки вільних) і не того,
  // хто вже відмовився; поки зайнятість не прийшла — нікого
  const freeIds = new Set((availability.data ?? []).filter((item) => item.status === 'FREE').map((item) => item.teacher.id));
  const fresh = (id: Uuid | null | undefined) => (id && id !== declinedId && freeIds.has(id) ? id : null);
  if (split) {
    values.split = true;
    values.teacherId = state.firstTeacherId ?? fresh(splitLoad?.first) ?? (splitLoad ? null : state.teacherId);
    values.secondTeacherId = state.secondTeacherId ?? fresh(splitLoad?.second);
    values.secondRoomId = state.secondRoomId;
  }

  // пара підгрупи → дисципліна для всієї групи: пару іншої підгрупи на цій парі теж замінює ця пара (навпаки до поділу)
  const partner = state.mode === 'teacher' && !split ? joinPartner(lessons, lesson) : null;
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
  const errors: NewChangeErrors = showErrors ? validateNewChange(values) : {};

  const options = useNewChangeOptions({ open, groupId: state.groupId, groups: groups.data, teachers: teachers.data, load: load.data, availability: availability.data });

  const patch = (next: Partial<NewChangeFormState>) => {
    setFormError(null);
    // інший вибір — інша зміна: попередження стосувались попередньої
    setWarnings(null);
    const reset = SPLIT_SOURCES.some((key) => key in next) ? SPLIT_RESET : null;
    const joinReset = JOIN_SOURCES.some((key) => key in next) ? { join: null } : null;
    setState((prev) => ({ ...prev, ...reset, ...joinReset, ...next }));
  };
  const setSplit = (on: boolean) => patch({ split: on, firstTeacherId: null, secondTeacherId: null, roomId: null, secondRoomId: null });
  const setJoin = (on: boolean) => patch({ join: on, roomId: null });
  const setMode = (mode: NewChangeMode) =>
    patch({
      mode,
      lessonId: null,
      teacherId: null,
      roomId: null,
      reasonCode: null,
      disciplineId: mode === 'additional' || mode === 'finished' ? state.disciplineId : null,
    });

  const reset = () => {
    setState(initialState(date, prefill));
    setShowErrors(false);
    setFormError(null);
    setWarnings(null);
  };

  /** Зберігає зміну; `acceptWarnings` — диспетчер побачив попередження й натиснув «Зберегти все одно». */
  const save = async (acceptWarnings: boolean) => {
    setShowErrors(true);
    const request = newChangeRequest(values);
    if (!request) return;
    const body = acceptWarnings ? { ...request, acceptWarnings: true } : request;
    setFormError(null);
    setWarnings(null);
    try {
      const created = await create.mutateAsync(body);
      const group = groups.data?.find((g) => g.id === created.group.id)?.code ?? created.group.code;
      const label = newChangeLabel(state.mode, group, { from: created.pairFrom, to: created.pairTo }, formatShortWeekdayDate(created.date));
      track({
        label: created.status === 'PENDING_CONFIRMATION' ? `${label}: надіслано прохання` : label,
        note: created.status === 'PENDING_CONFIRMATION' ? 'Якщо скасувати, викладач отримає повідомлення про скасування.' : undefined,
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
    pending: create.isPending,
    submit,
    saveAnyway,
    reset,
    // розклад і дзвінки дня
    slots: bells.data?.slots,
    dayPairs,
    busyPairs,
    lessons,
    lesson,
    scheduleLoading: schedule.isPending && Boolean(state.groupId),
    scheduleFailed: schedule.isError,
    // навантаження
    assigned,
    suggested,
    own,
    declinedName,
    declinedHint: declinedName ? `Відмова: ${declinedName} — оберіть іншого` : undefined,
    // списки вибору
    options,
    loading: {
      groups: groups.isPending,
      teachers: teachers.isPending,
      availability: availability.isPending && Boolean(lesson),
    },
  };
}

export type NewChangeForm = ReturnType<typeof useNewChangeForm>;
