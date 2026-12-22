/**
 * Підказки й стан форми «Нова зміна», які не залежать від React: що сказати диспетчерові залежно від того, звідки
 * відкрили форму (з «Обліку годин» чи звичайно), і чи є в ній введене, яке шкода втратити.
 */
import { formatShortWeekdayInline } from '@/lib/date';
import { countLabel, PAIR_FORMS_ACC, PAIR_FORMS_GEN } from '@/lib/labels';
import { NEW_CHANGE_MODES, type NewChangeMode, type NewChangePrefill } from './new-change';
import type { NewChangeFormState } from './useNewChangeForm';

/** Довідка лише до вибраного виду; «Інший викладач» ще нагадує, що пари відсутніх вирішують не тут. */
export function modeHelp(mode: NewChangeMode): string {
  const hint = NEW_CHANGE_MODES.find((m) => m.value === mode)?.hint ?? '';
  return mode === 'teacher' ? `${hint} Викладач відсутній — додайте відсутність: там є підібрані варіанти.` : hint;
}

/** Чому форма про одну пару й куди піде нове рішення: «4КІ2, пт 20.11. …» — групу й дату тут не обирають. */
export function publishedHelp(prefill: Pick<NewChangePrefill, 'groupCode' | 'date' | 'restores'>): string {
  const where = [prefill.groupCode, prefill.date ? formatShortWeekdayInline(prefill.date) : null].filter(Boolean).join(', ');
  const what = prefill.restores
    ? 'Розпорядження вже опубліковане, тож пара повернеться додатковою — окремим рядком у виправленні.'
    : 'Розпорядження вже опубліковане, тож нове рішення піде у виправлення.';
  return where ? `${where}. ${what}` : what;
}

/**
 * Підказка з «Обліку годин»: скільки пар ще бракує дисципліні. `added` — скільки пар уже додано в цьому вікні
 * (після кожного збереження форма лишається відкритою, доки бракує пар).
 *
 * «Бракує 2 пар. На різні дні додайте їх окремо.» → «Додано 1 пару. Бракує ще 1 пари: оберіть день і пару.»
 */
export function accountingHint(missing: number, added = 0): string {
  const left = missing - added;
  if (added > 0) return `Додано ${countLabel(added, PAIR_FORMS_ACC)}. Бракує ще ${countLabel(left, PAIR_FORMS_GEN)}: оберіть день і пару.`;
  return left > 1 ? `Бракує ${countLabel(left, PAIR_FORMS_GEN)}. На різні дні додайте їх окремо.` : `Бракує ${countLabel(left, PAIR_FORMS_GEN)}.`;
}

/**
 * Чи стосується підказка з «Обліку годин» того, що зараз у формі: додаткова пара для тієї самої групи й дисципліни.
 * Диспетчер обрав інше — кількість пар уже не про цю дисципліну, і замість неї — довідка до виду.
 */
export function accountingContext(
  prefill: NewChangePrefill | null,
  state: Pick<NewChangeFormState, 'mode' | 'groupId' | 'disciplineId'>,
): number | null {
  const missing = prefill?.missingLessons ?? null;
  if (!missing || prefill?.replaces) return null;
  if (state.mode !== 'additional' || state.groupId !== prefill?.groupId || state.disciplineId !== prefill?.disciplineId) return null;
  return missing;
}

/** Напис головної кнопки додаткової пари: «Додати пару», а для кількох — скільки саме («Додати 2 пари»). */
export function additionalSubmitLabel(pairs: number): string {
  return pairs > 1 ? `Додати ${countLabel(pairs, PAIR_FORMS_ACC)}` : 'Додати пару';
}

/** Поля, які диспетчер заповнює сам; вид зміни — ні: просто перемкнути його ще не означає щось ввести. */
const INPUT_KEYS = [
  'groupId',
  'date',
  'pairs',
  'disciplineId',
  'teacherId',
  'subgroup',
  'roomId',
  'lessonId',
  'reasonCode',
  'reasonText',
  'split',
  'firstTeacherId',
  'secondTeacherId',
  'secondRoomId',
  'join',
] as const satisfies ReadonlyArray<keyof NewChangeFormState>;

function filled(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') return value.trim() !== '';
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

function same(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    const left = [...(a as number[])].sort((x, y) => x - y);
    const right = [...(b as number[])].sort((x, y) => x - y);
    return left.length === right.length && left.every((value, i) => value === right[i]);
  }
  return a === b;
}

/**
 * Чи є у формі введене, яке закриття загубить: поле, яке диспетчер заповнив чи змінив порівняно з тим, з чим форма
 * відкрилася (заготовка з «Обліку годин» чи з відмови — не його введення). Очищене поле нічого не губить.
 */
export function hasUnsavedInput(baseline: NewChangeFormState, current: NewChangeFormState): boolean {
  return INPUT_KEYS.some((key) => filled(current[key]) && !same(current[key], baseline[key]));
}
