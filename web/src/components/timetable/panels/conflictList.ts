import type { TimetableConflict, TimetableConflictKind } from '@/api/timetable';
import type { Uuid } from '@/api/types';

/** Порція рядків списку конфліктів («Показати ще»). */
export const CONFLICT_PAGE = 40;

/**
 * Стан списку конфліктів, який має пережити закриття шторки (на телефоні вона розмонтовує вміст):
 * вид, підвантажені рядки й розгорнуті конфлікти. Вкладку (помилки/попередження) тримає редактор окремо.
 */
export interface ConflictListState {
  kind: TimetableConflictKind | null;
  limit: number;
  /** Ключі розгорнутих рядків (conflictKey), а не індекси: список перераховується після кожної правки. */
  expanded: readonly string[];
}

export const INITIAL_CONFLICT_LIST: ConflictListState = { kind: null, limit: CONFLICT_PAGE, expanded: [] };

/** Куди повертатись: знімок конфлікту (дані, не DOM-вузол) і пара, до якої переходили, якщо вибрали саме її. */
export interface ConflictTarget {
  conflict: TimetableConflict;
  lessonId: Uuid | null;
}

/**
 * Запит редактора «відновити список»: прокрутка й фокус на цілі. План (який рядок, чи розгорнути, скільки
 * підвантажити) редактор рахує сам у тому ж обробнику, тож панель лише прокручує й фокусує.
 */
export interface ConflictListRestore {
  nonce: number;
  scrollTop: number;
  /** Рядок цілі (ключ із keyConflicts); null — цілі немає або вона зникла. */
  key: string | null;
  /** Кнопка конкретної пари в розгорнутому рядку; null — головна кнопка рядка. */
  lessonId: Uuid | null;
  /** Без рядка цілі фокус іде на вибрану вкладку («До конфліктів»), а не губиться на сторінці. */
  focusFallback: boolean;
}

/**
 * Стійка ідентичність конфлікту між перезавантаженнями (у DTO немає id): вид, слот і пари. Повідомлення
 * сервера беремо лише тоді, коли пар немає (вікно групи), — інакше зміна тексту «рвала» б ідентичність.
 */
export function conflictKey(conflict: TimetableConflict): string {
  const lessons = [...conflict.lessonIds].sort((a, b) => a.localeCompare(b)).join(',');
  return [conflict.severity, conflict.kind, conflict.date ?? '', conflict.weekday ?? '', conflict.pair, lessons || conflict.message].join('|');
}

/** Ключі для рядків списку: справжні дублікати (той самий слот і пари) отримують номер появи. */
export function keyConflicts(list: readonly TimetableConflict[]): string[] {
  const seen = new Map<string, number>();
  return list.map((conflict) => {
    const key = conflictKey(conflict);
    const count = seen.get(key) ?? 0;
    seen.set(key, count + 1);
    return count === 0 ? key : `${key}#${count}`;
  });
}

function sameSlot(a: TimetableConflict, b: TimetableConflict): boolean {
  return a.severity === b.severity && a.kind === b.kind && (a.date ?? null) === (b.date ?? null) && (a.weekday ?? null) === (b.weekday ?? null) && a.pair === b.pair;
}

/**
 * Індекс конфлікту, до якого повертаємось: той самий (за ключем), а якщо правка змінила склад пар —
 * конфлікт того ж виду в тому ж слоті, що досі містить вибрану пару (чи хоч одну з колишніх). −1 — зник.
 */
export function findReturnIndex(list: readonly TimetableConflict[], target: ConflictTarget): number {
  const key = conflictKey(target.conflict);
  const exact = list.findIndex((conflict) => conflictKey(conflict) === key);
  if (exact >= 0) return exact;
  const before = new Set(target.conflict.lessonIds);
  const slot = list.map((conflict, index) => ({ conflict, index })).filter(({ conflict }) => sameSlot(conflict, target.conflict));
  const withLesson = target.lessonId ? slot.find(({ conflict }) => conflict.lessonIds.includes(target.lessonId as Uuid)) : undefined;
  const overlapping = slot.find(({ conflict }) => conflict.lessonIds.some((id) => before.has(id)));
  return (withLesson ?? overlapping)?.index ?? -1;
}

export interface ReturnPlan {
  /** Ключ рядка в поточному списку; null — ціль зникла, фокус на вибрану вкладку. */
  key: string | null;
  /** Кнопка конкретної пари в розгорнутому рядку; null — головна кнопка рядка. */
  lessonId: Uuid | null;
  /** Новий стан списку, якщо ціль за межами підвантажених рядків чи в згорнутому рядку. */
  next: ConflictListState | null;
}

/**
 * Як повернутись до цілі: підвантажити порції до неї, розгорнути рядок, якщо переходили до конкретної пари
 * (і вона досі серед пар слота), і сказати, що фокусувати. Чиста функція — для тестів і без DOM.
 */
export function planReturn(
  list: readonly TimetableConflict[],
  keys: readonly string[],
  target: ConflictTarget,
  state: ConflictListState,
  targetsOf: (conflict: TimetableConflict) => readonly Uuid[],
): ReturnPlan {
  const index = findReturnIndex(list, target);
  if (index < 0) return { key: null, lessonId: null, next: null };
  const conflict = list[index] as TimetableConflict;
  const key = keys[index] as string;
  const choices = targetsOf(conflict);
  const lessonId = target.lessonId && choices.length > 1 && choices.includes(target.lessonId) ? target.lessonId : null;
  const limit = index < state.limit ? state.limit : Math.ceil((index + 1) / CONFLICT_PAGE) * CONFLICT_PAGE;
  const expanded = lessonId && !state.expanded.includes(key) ? [...state.expanded, key] : state.expanded;
  const next = limit !== state.limit || expanded !== state.expanded ? { ...state, limit, expanded } : null;
  return { key, lessonId, next };
}

/** Пари конфлікту, що стоять саме в його слоті: між ними вибирають у розгорнутому рядку. */
export function slotTargets<T extends { weekday: number; pair: number }>(conflict: TimetableConflict, lessons: readonly T[]): T[] {
  return lessons.filter((lesson) => lesson.pair === conflict.pair && (!conflict.weekday || lesson.weekday === conflict.weekday));
}

/** Види у вкладці (частіші — вище) і список за вибраним видом; вид, якого вже немає, не фільтрує. */
export function filterByKind(list: readonly TimetableConflict[], kind: TimetableConflictKind | null) {
  const counts = new Map<TimetableConflictKind, number>();
  for (const conflict of list) counts.set(conflict.kind, (counts.get(conflict.kind) ?? 0) + 1);
  const kinds = [...counts].sort((a, b) => b[1] - a[1]);
  const activeKind = kind && counts.has(kind) ? kind : null;
  return { kinds, activeKind, filtered: activeKind ? list.filter((conflict) => conflict.kind === activeKind) : list };
}
