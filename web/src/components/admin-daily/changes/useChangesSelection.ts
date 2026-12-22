import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router';
import { useLessonOptions, type ChangeOption } from '@/api/admin-daily';
import type { ReasonCode, Uuid } from '@/api/types';
import { useElementRegistry } from '@/hooks/useElementRegistry';
import { usePushOnce } from '@/hooks/usePushOnce';
import {
  effectiveOptionKey,
  isOpen,
  lessonButtonId,
  LESSON_STATE,
  optionButtonId,
  optionKey,
  reasonForOption,
  VISIBLE_OPTIONS,
  type LessonEntry,
} from '../model';
import { resolveChangesTarget, TARGET_KEYS, type ChangesTarget } from './changes-target';
import type { ChangesWorkspace, Period } from './useChangesWorkspace';

export type ParamsPatch = Record<string, string | null>;

/**
 * Позначка запису історії, який додав сам диспетчер кроком углиб на телефоні (відсутні → пари → шторка).
 * Системна «Назад» тоді повертає на рівень вище, а не зі сторінки; кнопки «Усі відсутні» й закриття шторки
 * роблять той самий крок назад, щоб історія не обростала дублікатами.
 */
export const CHANGES_LEVEL_STATE = 'changesLevel';

export function isChangesLevel(state: unknown): boolean {
  return typeof state === 'object' && state !== null && (state as Record<string, unknown>)[CHANGES_LEVEL_STATE] === true;
}

/** Стан екрана в адресі: період, обраний відсутній і пара (адресу можна надіслати колезі чи оновити сторінку). */
export function useChangesParams() {
  const [params, setParams] = useSearchParams();
  const period: Period = params.get('period') === 'week' ? 'week' : 'day';
  // заміна адреси (вибір, рішення) зберігає позначку рівня: інакше закриття шторки після рішення додало б дубль
  const location = useLocation();
  const stateRef = useRef<unknown>(location.state);
  useEffect(() => {
    stateRef.current = location.state;
  });

  // адреса, яка на екрані зараз (null — сторінку вже закрили): відповідь запиту приходить і через кілька секунд, і
  // повертати дату чи вибір тієї миті, коли дію почали, не можна
  const current = useRef<URLSearchParams | null>(null);
  useLayoutEffect(() => {
    current.current = params;
    return () => {
      current.current = null;
    };
  }, [params]);

  // адреса, з якої екран сам переходить на інший день чи прибирає відсутнього: доки нова адреса не прийшла (перехід
  // не миттєвий), зі старої нічого не шукаємо
  const [leftFrom, setLeftFrom] = useState<URLSearchParams | null>(null);

  // подвійний клік по відсутньому чи парі на телефоні не додає два однакові кроки (інакше «Назад» і закриття
  // шторки спершу «нічого не роблять»)
  const shouldPush = usePushOnce(params.toString());

  const updateParams = useCallback(
    (patch: ParamsPatch, { push = false }: { push?: boolean } = {}) => {
      if (!current.current) return;
      const next = new URLSearchParams(current.current);
      // обрали пару чи відсутнього самі — адресна ціль (зокрема ?change зі стрічки) своє відслужила
      if (TARGET_KEYS.some((key) => key in patch) && !('change' in patch)) next.delete('change');
      for (const [key, value] of Object.entries(patch)) {
        if (value === null) next.delete(key);
        else next.set(key, value);
      }
      if (push && !shouldPush(next.toString())) return;
      if ('date' in patch || patch.absence === null) setLeftFrom(current.current);
      current.current = next;
      setParams(next, push ? { state: { [CHANGES_LEVEL_STATE]: true } } : { replace: true, state: stateRef.current });
    },
    [setParams, shouldPush],
  );
  /** Чи на екрані досі та адреса, з якою намальовано цей рендер (для дій, що завершуються після запиту). */
  const isCurrent = useCallback(() => current.current?.toString() === params.toString(), [params]);

  return {
    params,
    period,
    absenceParam: params.get('absence'),
    lessonParam: params.get('lesson'),
    changeParam: params.get('change'),
    updateParams,
    isCurrent,
    leftFrom,
  };
}

/** Причина в розпорядженні для обраного варіанта: власна правка диспетчера або типова за видом варіанта. */
export interface ReasonChoice {
  code: ReasonCode;
  text: string;
}

interface SelectionInput {
  workspace: ChangesWorkspace;
  /** Скільки колонок поміщається: з двох і більше щось обрано завжди, на телефоні — лише явний вибір. */
  panes: number;
  absenceParam: string | null;
  lessonParam: string | null;
  /** id зміни зі стрічки подій: запасна ціль, коли вихідної пари немає серед пар відсутніх. */
  changeParam?: string | null;
  /** Екран уже йде з цієї адреси (інший день, відсутність скасовуємо): цілі з неї більше не шукаємо. */
  leaving?: boolean;
  updateParams: (patch: ParamsPatch, options?: { push?: boolean }) => void;
}

/** Відсутній і пара, які обрав сам екран (на широкому, без вибору диспетчера), і період, для якого обрав. */
interface AutoPick {
  period: string;
  absenceId: Uuid | null;
  lessonId: Uuid | null;
}

/** Копія мапи без ключа (або та сама, якщо його й не було). */
function without<K, V>(map: ReadonlyMap<K, V>, key: K): ReadonlyMap<K, V> {
  if (!map.has(key)) return map;
  const next = new Map(map);
  next.delete(key);
  return next;
}

/**
 * Що обрано на екрані замін: відсутній → пара → варіант, причина і розгорнутий список варіантів. Відсутній і
 * пара живуть в адресі, варіант і причина — у своєї пари: інша пара починає з чистого вибору, а повернення (чи
 * завершення запиту для сусідньої) його не стирає.
 * Тут же J/K і 1–9: вибір з переведенням фокуса на рядок.
 */
export function useChangesSelection({ workspace, panes, absenceParam, lessonParam, changeParam = null, leaving = false, updateParams }: SelectionInput) {
  const lessonRefs = useElementRegistry();
  const optionRefs = useElementRegistry();
  // причину диспетчер може змінити сам, інакше вона йде за видом обраного варіанта
  const [reasons, setReasons] = useState<ReadonlyMap<Uuid, ReasonChoice>>(() => new Map());
  const [choices, setChoices] = useState<ReadonlyMap<Uuid, ChangeOption>>(() => new Map());
  const [expandedFor, setExpandedFor] = useState<Uuid | null>(null);
  const [auto, setAuto] = useState<AutoPick | null>(null);

  // адресна ціль — лише за id з адреси; не знайдена чи ще не завантажена — нічого не підставляємо замість неї
  const target: ChangesTarget = resolveChangesTarget(
    { lesson: lessonParam, absence: absenceParam, change: changeParam },
    { entries: workspace.entries, absences: workspace.absences, changesById: workspace.changesById, ready: !workspace.loading && !workspace.error && !leaving },
  );
  const explicit = target.kind === 'lesson' ? target.entry : null;
  // відсутній: з адреси (сам чи відсутній обраної пари) → без адресної цілі на широкому екрані перший, у кого є що вирішувати
  const explicitAbsence = target.kind === 'absence' ? target.absence : (explicit?.absence ?? null);
  // те, що екран обрав сам, не міняється під рукою: рішення колеги чи живе оновлення лишає ту саму пару з її новим
  // станом, а не підставляє наступну разом з її кнопкою дії
  const period = `${workspace.from}|${workspace.to}`;
  const kept = auto?.period === period ? auto : null;
  // поки пари їдуть, не вгадуємо: інакше виділення перескочило б з першого на того, у кого є що вирішувати.
  // Ціль-пара, що ще їде, — теж ні; а зникла ціль, зміна в «Інших змінах» чи адреса, з якої вже йдемо, лишають день
  // видимим (пари — без вибору): інакше колонка пар на мить порожніла б
  const pickAbsence = () =>
    workspace.loading ? null : (workspace.entries.find((e) => LESSON_STATE[e.state].needsAction)?.absence ?? workspace.absences[0] ?? null);
  const fallbackAbsence =
    panes > 1 && (leaving || target.kind === 'none' || target.kind === 'missing' || target.kind === 'change')
      ? (workspace.absences.find((a) => a.id === kept?.absenceId) ?? pickAbsence())
      : null;
  const selectedAbsence = explicitAbsence ?? fallbackAbsence;
  const selectedAbsenceId = selectedAbsence?.id ?? null;
  const group = workspace.groups.find((g) => g.absence.id === selectedAbsenceId) ?? null;
  const visible = selectedAbsenceId ? workspace.entries.filter((entry) => entry.absence.id === selectedAbsenceId) : workspace.entries;

  // явно обрана пара з адреси; на широкому екрані без вибору — перша, що чекає рішення (у межах обраного відсутнього).
  // Ціль, якої немає (чи ще немає), чужою парою не підміняємо: інакше кнопка дії вела б до іншої пари
  const autoPick = target.kind === 'none' || target.kind === 'absence';
  const fallback =
    panes > 1 && autoPick
      ? (visible.find((e) => e.item.lesson.id === kept?.lessonId) ?? visible.find((e) => LESSON_STATE[e.state].needsAction) ?? visible[0] ?? null)
      : null;
  if (fallback && !workspace.loading && (kept?.absenceId !== fallback.absence.id || kept.lessonId !== fallback.item.lesson.id)) {
    setAuto({ period, absenceId: fallback.absence.id, lessonId: fallback.item.lesson.id });
  }
  const selected = explicit ?? fallback;
  const selectedKey = selected ? lessonButtonId(selected) : null;
  const selectedLessonId = selected?.item.lesson.id ?? null;
  const options = useLessonOptions(selected && isOpen(selected.state) ? selected.item.lesson.id : null);
  const optionList = useMemo(() => options.data?.options ?? [], [options.data]);
  const choice = selectedLessonId ? (choices.get(selectedLessonId) ?? null) : null;
  const explicitOptionKey = choice ? optionKey(choice) : null;
  const selectedOptionKey = effectiveOptionKey(optionList, explicitOptionKey);
  const selectedOption = selectedOptionKey ? (optionList.find((o) => optionKey(o) === selectedOptionKey) ?? null) : null;
  // обраний варіант зник з оновленого списку (викладача вже зайняли): кажемо про це, а не обираємо інший замість диспетчера
  const lostOption = choice && options.data && !selectedOption ? choice : null;
  const ownReason = selectedLessonId ? (reasons.get(selectedLessonId) ?? null) : null;
  const reasonFor = (option: ChangeOption | null): ReasonChoice => ({
    code: ownReason?.code ?? reasonForOption(option?.kind, selected?.absence.reasonCategory),
    text: ownReason?.text ?? '',
  });
  const reasonForSelected = reasonFor(selectedOption);
  const expanded = expandedFor !== null && expandedFor === selectedLessonId;
  // план дня: скільки пар цього відсутнього того ж дня ще чекають рішення
  const planCount = selected
    ? workspace.entries.filter((e) => e.absence.id === selected.absence.id && e.item.date === selected.item.date && isOpen(e.state)).length
    : 0;

  const { focusLater: focusLesson } = lessonRefs;
  const selectEntry = useCallback(
    (entry: LessonEntry, focus = false, push = false) => {
      // пара іншого відсутнього (J/K на межі списку) — перемикаємо й відсутнього
      updateParams({ lesson: entry.item.lesson.id, absence: entry.absence.id }, { push });
      if (focus) focusLesson(lessonButtonId(entry));
    },
    [updateParams, focusLesson],
  );

  /** push — крок углиб на телефоні: новий запис історії, щоб «Назад» повернула до списку відсутніх. */
  const selectAbsence = (id: Uuid | null, push = false) => updateParams({ absence: id, lesson: null }, { push });

  /** J/K — наступна чи попередня пара; на межі списку переходить до пар сусіднього відсутнього. */
  const move = (step: 1 | -1) => {
    // у тому ж порядку, що й на екрані: відсутній за відсутнім, усередині — за датою
    const all = workspace.groups.flatMap((g) => g.days.flatMap((d) => d.entries));
    if (all.length === 0) return;
    const index = selected ? all.indexOf(selected) : -1;
    const next = all[Math.min(all.length - 1, Math.max(0, index + step))];
    if (next) selectEntry(next, true);
  };

  /** Пара, яку почали вирішувати, — в адресі: далі її не змінять ні живі оновлення, ні рішення колеги. */
  const pinLesson = () => {
    if (selected && !explicit) updateParams({ lesson: selected.item.lesson.id, absence: selected.absence.id });
  };

  const selectOption = (option: ChangeOption) => {
    if (!selected) return;
    setChoices((prev) => new Map(prev).set(selected.item.lesson.id, option));
    pinLesson();
  };

  /** Рішення збережено: забуваємо вибір його пари. `key` — лише якщо обрано й досі той самий варіант. */
  const forgetChoice = (lessonId: Uuid, key?: string) => {
    setChoices((prev) => {
      const current = prev.get(lessonId);
      return current && (key === undefined || optionKey(current) === key) ? without(prev, lessonId) : prev;
    });
  };

  /** 1–9 лише обирають варіант (і переводять на нього фокус); дія — Enter чи кнопка в рядку. */
  const selectNumber = (n: number) => {
    if (!selected || !isOpen(selected.state)) return;
    const option = optionList[n - 1];
    if (!option) return;
    if (n > VISIBLE_OPTIONS) setExpandedFor(selected.item.lesson.id);
    selectOption(option);
    optionRefs.focusLater(optionButtonId(selected.item.lesson.id, n - 1));
  };

  const changeReason = (patch: Partial<ReasonChoice>) => {
    if (!selected) return;
    setReasons((prev) => new Map(prev).set(selected.item.lesson.id, { ...reasonForSelected, ...patch }));
    pinLesson();
  };

  const setExpanded = (next: boolean) => setExpandedFor(next && selected ? selected.item.lesson.id : null);

  return {
    target,
    explicit,
    selectedAbsence,
    selectedAbsenceId,
    group,
    selected,
    selectedKey,
    explicitOptionKey,
    lostOption,
    reasonFor,
    reasonForSelected,
    changeReason,
    expanded,
    setExpanded,
    planCount,
    selectEntry,
    selectAbsence,
    move,
    selectOption,
    selectNumber,
    forgetChoice,
    /** Переводить фокус на рядок пари, якщо він зараз на екрані; false — рядка немає. */
    focusLessonRow: (key: string) => {
      if (!lessonRefs.get(key)) return false;
      focusLesson(key);
      return true;
    },
    registerLesson: lessonRefs.register,
    registerOption: optionRefs.register,
  };
}

export type ChangesSelection = ReturnType<typeof useChangesSelection>;
