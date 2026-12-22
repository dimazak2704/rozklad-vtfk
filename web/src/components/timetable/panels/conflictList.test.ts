/**
 * Повернення до того самого конфлікту: ідентичність рядка стійка до перезавантаження й порядку пар,
 * план підвантажує порції до цілі й розгортає рядок, а зниклий конфлікт не підміняється сусіднім.
 */
import { describe, expect, it } from 'vitest';
import type { TimetableConflict } from '@/api/timetable';
import {
  CONFLICT_PAGE,
  conflictKey,
  filterByKind,
  findReturnIndex,
  INITIAL_CONFLICT_LIST,
  keyConflicts,
  planReturn,
  type ConflictTarget,
} from './conflictList';

const gym = (lessonIds: string[], extra: Partial<TimetableConflict> = {}): TimetableConflict => ({
  kind: 'ROOM',
  severity: 'HARD',
  message: 'с.з. приймає до 3 груп одночасно',
  lessonIds,
  weekday: 3,
  pair: 2,
  ...extra,
});

const room = (n: number): TimetableConflict => gym([`a${n}`, `b${n}`], { weekday: 1, pair: (n % 6) + 1, message: `Ауд. ${n}` });

const allTargets = (conflict: TimetableConflict) => conflict.lessonIds;

describe('conflictKey', () => {
  it('не залежить від порядку пар і тексту сервера, коли пари є', () => {
    expect(conflictKey(gym(['l1', 'l2', 'l3']))).toBe(conflictKey(gym(['l3', 'l1', 'l2'], { message: 'інший текст' })));
  });

  it('розрізняє вікна без пар за повідомленням, а справжні дублікати — за номером появи', () => {
    const windowA: TimetableConflict = { kind: 'WINDOW', severity: 'SOFT', message: '1ВЕ: вікно', lessonIds: [], weekday: 2, pair: 3 };
    const windowB = { ...windowA, message: '2ВЕ: вікно' };
    expect(conflictKey(windowA)).not.toBe(conflictKey(windowB));
    expect(keyConflicts([windowA, windowA, windowB])).toEqual([conflictKey(windowA), `${conflictKey(windowA)}#1`, conflictKey(windowB)]);
  });
});

describe('findReturnIndex', () => {
  const target: ConflictTarget = { conflict: gym(['l1', 'l2', 'l3', 'l4']), lessonId: 'l1' };

  it('знаходить той самий конфлікт у перезавантаженому списку на іншій позиції', () => {
    const list = [room(1), room(2), gym(['l4', 'l3', 'l2', 'l1'])];
    expect(findReturnIndex(list, target)).toBe(2);
  });

  it('після правки, що змінила склад пар, бере конфлікт того ж слота з вибраною парою', () => {
    const list = [room(1), gym(['l9', 'l8', 'l7', 'l6', 'l5'], { weekday: 3, pair: 2 }), gym(['l1', 'l2', 'l3', 'l5'])];
    expect(findReturnIndex(list, target)).toBe(2);
  });

  it('конфлікт розвʼязано — −1, а не сусідній рядок на тій самій позиції', () => {
    expect(findReturnIndex([room(1), room(2)], target)).toBe(-1);
    // той самий слот, але жодної з колишніх пар — це інший конфлікт
    expect(findReturnIndex([gym(['x1', 'x2', 'x3', 'x4'])], target)).toBe(-1);
  });
});

describe('planReturn', () => {
  it('ціль за межами підвантажених рядків — підвантажує порції до неї, вид і розгорнуте не чіпає', () => {
    const list = [...Array.from({ length: 50 }, (_, i) => room(i)), gym(['l1', 'l2', 'l3', 'l4'])];
    const state = { ...INITIAL_CONFLICT_LIST, kind: 'ROOM' as const, expanded: ['інший'] };
    const plan = planReturn(list, keyConflicts(list), { conflict: gym(['l1', 'l2', 'l3', 'l4']), lessonId: null }, state, allTargets);
    expect(plan.key).toBe(conflictKey(gym(['l1', 'l2', 'l3', 'l4'])));
    expect(plan.lessonId).toBeNull();
    expect(plan.next).toEqual({ kind: 'ROOM', limit: CONFLICT_PAGE * 2, expanded: ['інший'] });
  });

  it('перехід до конкретної пари — розгортає рядок, щоб фокус став саме на її кнопку', () => {
    const list = [gym(['l1', 'l2', 'l3', 'l4'])];
    const plan = planReturn(list, keyConflicts(list), { conflict: list[0]!, lessonId: 'l2' }, INITIAL_CONFLICT_LIST, allTargets);
    expect(plan.lessonId).toBe('l2');
    expect(plan.next?.expanded).toEqual([conflictKey(list[0]!)]);
  });

  it('стан уже підходить — нічого не міняє (рядок розгорнутий, ціль серед підвантажених)', () => {
    const list = [gym(['l1', 'l2', 'l3', 'l4'])];
    const state = { ...INITIAL_CONFLICT_LIST, expanded: [conflictKey(list[0]!)] };
    expect(planReturn(list, keyConflicts(list), { conflict: list[0]!, lessonId: 'l2' }, state, allTargets).next).toBeNull();
  });

  it('пари вже немає серед вибору (одна в слоті) — фокус на головну кнопку рядка, без розгортання', () => {
    const list = [gym(['l1', 'l2', 'l3', 'l4'])];
    const plan = planReturn(list, keyConflicts(list), { conflict: list[0]!, lessonId: 'l2' }, INITIAL_CONFLICT_LIST, () => ['l1']);
    expect(plan).toEqual({ key: conflictKey(list[0]!), lessonId: null, next: null });
  });

  it('ціль зникла — без ключа й без зміни стану', () => {
    const plan = planReturn([room(1)], keyConflicts([room(1)]), { conflict: gym(['l1']), lessonId: 'l1' }, INITIAL_CONFLICT_LIST, allTargets);
    expect(plan).toEqual({ key: null, lessonId: null, next: null });
  });
});

describe('filterByKind', () => {
  it('вид, якого вже немає у вкладці, не фільтрує (а не показує порожній список)', () => {
    const list = [room(1), gym(['l1'], { kind: 'TEACHER' })];
    expect(filterByKind(list, 'ROOM').filtered).toHaveLength(1);
    expect(filterByKind(list, 'CAPACITY')).toMatchObject({ activeKind: null, filtered: list });
  });
});
