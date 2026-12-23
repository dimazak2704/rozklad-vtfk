// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { AbsenceDto, ChangeDto } from '@/api/types';
import type { LessonEntry } from '../model';
import { entryOfDecision, missingHint, missingTitle, resolveChangesTarget, type TargetData, type TargetParams } from './changes-target';

const absence = (id: string) => ({ id, dateFrom: '2026-11-09', dateTo: '2026-11-09', pairs: null }) as AbsenceDto;
const entry = (absenceId: string, lessonId: string, changeId: string | null = null, date = '2026-11-09'): LessonEntry =>
  ({
    absence: absence(absenceId),
    item: { date, lesson: { id: lessonId }, decision: changeId ? { changeId } : null, asSubstitute: false },
    state: changeId ? 'pending' : 'uncovered',
    change: null,
  }) as unknown as LessonEntry;
const change = (patch: Partial<ChangeDto>): ChangeDto =>
  ({ id: 'c-x', date: '2026-11-09', absenceId: 'a-2', status: 'PENDING_CONFIRMATION', originalLessonId: null, ...patch }) as ChangeDto;

// демо-ранок: у Крисак перша без рішення — 3Ф (саме її раніше відкривало будь-яке посилання без пари)
const krysak3F = entry('a-1', 'l-3f');
const krentsin4KI1 = entry('a-2', 'l-4ki1', 'c-declined');
const krentsin4KI2 = entry('a-2', 'l-4ki2', 'c-pending');
const pending = change({ id: 'c-pending', originalLessonId: 'l-4ki2' });
const standalone = change({ id: 'c-room', absenceId: null, status: 'CONFIRMED', originalLessonId: 'l-elsewhere' });
const cancelled = change({ id: 'c-old', status: 'CANCELLED', originalLessonId: 'l-gone' });

const DATA: TargetData = {
  entries: [krysak3F, krentsin4KI1, krentsin4KI2],
  absences: [absence('a-1'), absence('a-2')],
  changesById: new Map([pending, standalone, cancelled].map((c) => [c.id, c])),
  ready: true,
};
const params = (patch: Partial<TargetParams>): TargetParams => ({ lesson: null, absence: null, change: null, ...patch });

describe('адресна ціль «Замін»', () => {
  it('без цілі — звичний автовибір', () => {
    expect(resolveChangesTarget(params({}), DATA)).toEqual({ kind: 'none' });
  });

  it('пара з адреси — саме вона, а не перша проблема дня', () => {
    expect(resolveChangesTarget(params({ lesson: 'l-4ki2', change: 'c-pending' }), DATA)).toEqual({ kind: 'lesson', entry: krentsin4KI2 });
  });

  it('id зміни не плутається з id пари: зміна веде до своєї пари за рішенням чи вихідною парою', () => {
    // «c-pending» не є id пари — без ?lesson пару знаходимо через рішення пари
    expect(resolveChangesTarget(params({ change: 'c-pending' }), DATA)).toEqual({ kind: 'lesson', entry: krentsin4KI2 });
    // id зміни в ?lesson нічого не відкриває
    expect(resolveChangesTarget(params({ lesson: 'c-pending' }), DATA)).toEqual({ kind: 'missing', what: 'lesson', change: null });
    // а id пари в ?change — теж
    expect(resolveChangesTarget(params({ change: 'l-4ki2' }), DATA)).toEqual({ kind: 'missing', what: 'change', change: null });
  });

  it('пара, спільна для двох відсутніх, — та, що з відсутнім з адреси', () => {
    const shared = entry('a-1', 'l-4ki2');
    const data = { ...DATA, entries: [krentsin4KI2, shared] };
    expect(resolveChangesTarget(params({ lesson: 'l-4ki2', absence: 'a-1' }), data)).toEqual({ kind: 'lesson', entry: shared });
  });

  it('пару міняли й після публікації: кожна зміна ланцюжка веде до того самого рядка', () => {
    const first = change({ id: 'c-first', absenceId: 'a-1', status: 'APPLIED', originalLessonId: 'l-plan' });
    const second = change({ id: 'c-second', absenceId: null, status: 'APPLIED', originalLessonId: 'l-placed-1' });
    const third = change({ id: 'c-third', absenceId: null, status: 'CONFIRMED', originalLessonId: 'l-placed-2' });
    const row = { ...entry('a-1', 'l-plan', 'c-first'), change: third, replaced: [first, second] };
    const data = { ...DATA, entries: [krentsin4KI1, row], changesById: new Map([first, second, third].map((c) => [c.id, c])) };
    for (const link of [first, second, third]) {
      expect(resolveChangesTarget(params({ change: link.id }), data)).toEqual({ kind: 'lesson', entry: row });
      expect(entryOfDecision(data.entries, link)).toBe(row);
    }
  });

  it('посилання зі стрічки на рішення з виправлення (з id поставленої пари) відкриває рядок, який воно змінило', () => {
    const place = { group: { id: 'g', code: '1М', course: 1 }, pairFrom: 2, pairTo: 2 };
    const first = change({ ...place, id: 'c-first', absenceId: 'a-1', status: 'APPLIED', originalLessonId: 'l-plan' });
    const second = change({ ...place, id: 'c-second', absenceId: null, status: 'APPLIED', originalLessonId: 'l-placed-1' });
    const third = change({ ...place, id: 'c-third', absenceId: null, status: 'CONFIRMED', originalLessonId: 'l-placed-2' });
    const row = { ...entry('a-1', 'l-plan', 'c-first'), change: third, replaced: [first, second] };
    const data = { ...DATA, entries: [krentsin4KI1, row], changesById: new Map([first, second, third].map((c) => [c.id, c])) };
    for (const link of [second, third]) {
      const address = params({ lesson: link.originalLessonId, change: link.id });
      expect(resolveChangesTarget(address, data)).toEqual({ kind: 'lesson', entry: row });
      // доки дані їдуть, у пари з адреси ще може бути власний рядок
      expect(resolveChangesTarget(address, { ...data, ready: false })).toEqual({ kind: 'pending' });
    }
    // пара з адреси зникла, а зміна — про іншу пару: чужого рядка не відкриваємо
    expect(resolveChangesTarget(params({ lesson: 'l-gone', change: 'c-third' }), data)).toEqual({ kind: 'missing', what: 'lesson', change: third });
    expect(resolveChangesTarget(params({ lesson: 'l-gone', change: 'c-pending' }), DATA)).toEqual({ kind: 'missing', what: 'lesson', change: pending });
  });

  it('поки дані їдуть, не знайдене ще не «зникло» й нічого не підставлено', () => {
    const loading = { ...DATA, entries: [], ready: false };
    expect(resolveChangesTarget(params({ lesson: 'l-4ki2' }), loading)).toEqual({ kind: 'pending' });
    expect(resolveChangesTarget(params({ change: 'c-pending' }), { ...loading, changesById: new Map() })).toEqual({ kind: 'pending' });
    expect(resolveChangesTarget(params({ absence: 'a-9' }), { ...loading, absences: [] })).toEqual({ kind: 'pending' });
    // уже знайдена пара не зникає під час живого дозавантаження (новий відсутній)
    expect(resolveChangesTarget(params({ lesson: 'l-4ki2' }), { ...DATA, ready: false })).toEqual({ kind: 'lesson', entry: krentsin4KI2 });
  });

  it('зміна без відсутності — у «Інших змінах»', () => {
    expect(resolveChangesTarget(params({ lesson: 'l-elsewhere', change: 'c-room' }), DATA)).toEqual({ kind: 'change', change: standalone });
    expect(resolveChangesTarget(params({ change: 'c-room' }), DATA)).toEqual({ kind: 'change', change: standalone });
  });

  describe('пара, чий замінник теж відсутній, — у двох відсутніх з одним рішенням', () => {
    const cover = change({ id: 'c-cover', absenceId: 'a-1', originalLessonId: 'l-shared', status: 'CONFIRMED' });
    const own = entry('a-1', 'l-shared', 'c-cover');
    const substitute = entry('a-2', 'l-shared', 'c-cover');
    substitute.item.asSubstitute = true;
    const orders = [
      ['свій викладач перший', [own, substitute]],
      ['замінник перший', [substitute, own]],
    ] as const;

    it.each(orders)('без відсутнього в адресі — рядок замінника, хоч би який порядок (%s)', (_, entries) => {
      const data = { ...DATA, entries, changesById: new Map([[cover.id, cover]]) };
      const found = { kind: 'lesson', entry: substitute };
      expect(resolveChangesTarget(params({ lesson: 'l-shared' }), data)).toEqual(found);
      expect(resolveChangesTarget(params({ change: 'c-cover' }), data)).toEqual(found);
      expect(resolveChangesTarget(params({ lesson: 'l-shared', change: 'c-cover' }), data)).toEqual(found);
      // відсутнього з адреси вже немає — те саме правило, а не перший-ліпший рядок
      expect(resolveChangesTarget(params({ lesson: 'l-shared', absence: 'a-gone' }), data)).toEqual(found);
    });

    it.each(orders)('відсутній з адреси вирішує (%s)', (_, entries) => {
      const data = { ...DATA, entries, changesById: new Map([[cover.id, cover]]) };
      expect(resolveChangesTarget(params({ lesson: 'l-shared', absence: 'a-1' }), data)).toEqual({ kind: 'lesson', entry: own });
      expect(resolveChangesTarget(params({ change: 'c-cover', absence: 'a-1' }), data)).toEqual({ kind: 'lesson', entry: own });
      expect(resolveChangesTarget(params({ lesson: 'l-shared', absence: 'a-2' }), data)).toEqual({ kind: 'lesson', entry: substitute });
    });
  });

  describe('одна зміна — рішення двох пар (перестановка, обʼєднання підгруп)', () => {
    const swap = change({ id: 'c-swap', absenceId: 'a-1', originalLessonId: 'l-own', swapLessonId: 'l-moved', status: 'CONFIRMED' });
    const original = entry('a-1', 'l-own', 'c-swap');
    const moved = entry('a-2', 'l-moved', 'c-swap');

    it.each([
      ['вихідна перша', [original, moved]],
      ['переставлена перша', [moved, original]],
    ] as const)('зміна веде до пари, для якої її створено (%s)', (_, entries) => {
      const data = { ...DATA, entries, changesById: new Map([[swap.id, swap]]) };
      expect(resolveChangesTarget(params({ change: 'c-swap' }), data)).toEqual({ kind: 'lesson', entry: original });
      expect(entryOfDecision(entries, swap)).toBe(original);
      // адреса другої пари з тією самою зміною не суперечлива
      expect(resolveChangesTarget(params({ lesson: 'l-moved', change: 'c-swap' }), data)).toEqual({ kind: 'lesson', entry: moved });
    });
  });

  it('пара й зміна іншої пари в адресі — пара, з позначкою застарілого посилання', () => {
    expect(resolveChangesTarget(params({ lesson: 'l-3f', change: 'c-pending' }), DATA)).toEqual({ kind: 'lesson', entry: krysak3F, outdated: true });
    expect(resolveChangesTarget(params({ lesson: 'l-3f', change: 'c-room' }), DATA)).toEqual({ kind: 'lesson', entry: krysak3F, outdated: true });
    // зміни ще не завантажено або її вже немає — про суперечність сказати нічого
    expect(resolveChangesTarget(params({ lesson: 'l-3f', change: 'c-unknown' }), DATA)).toEqual({ kind: 'lesson', entry: krysak3F });
    // скасована зміна цієї самої пари — не чужа
    const old = change({ id: 'c-old-3f', status: 'CANCELLED', originalLessonId: 'l-3f' });
    const data = { ...DATA, changesById: new Map([[old.id, old]]) };
    expect(resolveChangesTarget(params({ lesson: 'l-3f', change: 'c-old-3f' }), data)).toEqual({ kind: 'lesson', entry: krysak3F });
  });

  it('видалений запис чи застаріле посилання — пояснення, а не чужа пара', () => {
    expect(resolveChangesTarget(params({ lesson: 'l-gone', change: 'c-old' }), DATA)).toEqual({ kind: 'missing', what: 'lesson', change: cancelled });
    expect(resolveChangesTarget(params({ change: 'c-old' }), DATA)).toEqual({ kind: 'missing', what: 'change', change: cancelled });
    expect(resolveChangesTarget(params({ lesson: 'l-unknown' }), DATA)).toEqual({ kind: 'missing', what: 'lesson', change: null });
    expect(resolveChangesTarget(params({ absence: 'a-9' }), DATA)).toEqual({ kind: 'missing', what: 'absence', change: null });
  });

  it('відмова, після якої вже є нове рішення: її немає в «Інших змінах», тож посилання пояснює, що сталося', () => {
    const at = (time: string) => `2026-11-09T${time}:00Z`;
    const slot = { absenceId: null, kind: 'ADDITIONAL', group: { id: 'g', code: '1М' }, pairFrom: 6, pairTo: 6, subgroup: 0 } as Partial<ChangeDto>;
    const refused = change({ ...slot, id: 'c-refused', status: 'DECLINED', createdAt: at('08:00') });
    const next = change({ ...slot, id: 'c-next', status: 'CONFIRMED', createdAt: at('09:00') });
    const open = { ...DATA, changesById: new Map([[refused.id, refused]]) };
    expect(resolveChangesTarget(params({ change: 'c-refused' }), open)).toEqual({ kind: 'change', change: refused });
    const settled = { ...DATA, changesById: new Map([refused, next].map((c) => [c.id, c])) };
    const target = resolveChangesTarget(params({ change: 'c-refused' }), settled);
    expect(target).toEqual({ kind: 'missing', what: 'change', change: refused });
    expect(missingTitle({ what: 'change', change: refused })).toBe('Після цієї відмови вже є нове рішення');
    expect(missingHint({ what: 'change', change: refused })).toBe('Актуальні зміни дня — в «Інших змінах».');
  });

  it('відсутній з адреси — він сам (його пари обирає звичний автовибір)', () => {
    expect(resolveChangesTarget(params({ absence: 'a-2' }), DATA)).toEqual({ kind: 'absence', absence: absence('a-2') });
  });

  it('опубліковане рішення, чию відсутність скасували, — в «Інших змінах», а не «зникло»', () => {
    const order = { ...change({ id: 'c-order', absenceId: 'a-gone', status: 'APPLIED', originalLessonId: 'l-gone' }), pairFrom: 2, pairTo: 2, group: { id: 'g', code: '1М' } } as ChangeDto;
    const data = { ...DATA, changesById: new Map([[order.id, order]]) };
    expect(resolveChangesTarget(params({ change: 'c-order' }), data)).toEqual({ kind: 'change', change: order });
    expect(resolveChangesTarget(params({ change: 'c-order' }), { ...data, ready: false })).toEqual({ kind: 'pending' });
  });

  it('вихідна пара зміни шукається лише на дату зміни', () => {
    const otherDay = entry('a-2', 'l-weekly', null, '2026-11-16');
    const weekly = change({ id: 'c-weekly', originalLessonId: 'l-weekly' });
    const data = { ...DATA, entries: [otherDay], changesById: new Map([[weekly.id, weekly]]) };
    expect(resolveChangesTarget(params({ change: 'c-weekly' }), data)).toEqual({ kind: 'missing', what: 'change', change: weekly });
  });

  it('пояснення називає, що саме зникло', () => {
    expect(missingTitle({ what: 'lesson', change: cancelled })).toBe('Цю зміну вже скасовано');
    expect(missingTitle({ what: 'absence', change: null })).toBe('Цієї відсутності вже немає');
    expect(missingTitle({ what: 'lesson', change: null })).toBe('Цієї пари вже немає серед замін');
    // зміна без відсутності — без речення про відсутність
    expect(missingHint({ what: 'change', change: { ...standalone, status: 'CANCELLED' } })).toBe('Актуальні зміни дня — в «Інших змінах».');
    expect(missingHint({ what: 'lesson', change: null })).toMatch(/^Відсутність могли скасувати/);
  });
});
