/**
 * Стрілки в сітці: перехід до сусідньої клітинки в напрямку натискання, зокрема до пари,
 * поділеної на вузькі доріжки підгруп (прямокутники — виміряні в редакторі на 1440 px).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { moveRovingFocus, nearestInDirection, type RectLike } from './keyboard';

const rect = (left: number, top: number, width: number, height: number): RectLike => ({ left, top, width, height });

// понеділок групи: 2 пара ціла, 3 пара поділена на 1 п/г і 2 п/г, 4 пара ціла
const pair2 = { id: 'пара 2', rect: rect(311, 842, 147, 94) };
const pair3a = { id: 'пара 3, 1 п/г', rect: rect(311, 941, 73, 60) };
const pair3b = { id: 'пара 3, 2 п/г', rect: rect(386, 941, 73, 60) };
const pair4 = { id: 'пара 4', rect: rect(311, 1006, 147, 94) };
// вівторок, 2 пара — сусід праворуч
const tuesday2 = { id: 'вівторок, пара 2', rect: rect(463, 842, 147, 94) };
const column = [pair2, pair3a, pair3b, pair4, tuesday2];

describe('nearestInDirection', () => {
  it('вниз з цілої пари веде до пари, поділеної на підгрупи, а не перестрибує через неї', () => {
    expect(nearestInDirection(pair2.rect, column.filter((c) => c !== pair2), 'down')?.id).toBe('пара 3, 1 п/г');
  });

  it('вгору з пари під поділеною теж зупиняється на поділеній', () => {
    expect(nearestInDirection(pair4.rect, column.filter((c) => c !== pair4), 'up')?.id).toBe('пара 3, 1 п/г');
  });

  it('з доріжки підгрупи вниз і вгору — до сусідніх цілих пар того ж дня', () => {
    const others = column.filter((c) => c !== pair3b);
    expect(nearestInDirection(pair3b.rect, others, 'down')?.id).toBe('пара 4');
    expect(nearestInDirection(pair3b.rect, others, 'up')?.id).toBe('пара 2');
  });

  it('з однаково далеких кандидатів на лінії бере ближчий збоку', () => {
    const shifted = rect(380, 842, 147, 94); // центр праворуч від межі доріжок
    expect(nearestInDirection(shifted, [pair3a, pair3b, pair4], 'down')?.id).toBe('пара 3, 2 п/г');
  });

  it('праворуч — у тому ж рядку, а не ближча клітинка рядком нижче', () => {
    const diagonal = { id: 'вівторок, пара 3', rect: rect(380, 941, 147, 60) };
    expect(nearestInDirection(pair2.rect, [diagonal, tuesday2], 'right')?.id).toBe('вівторок, пара 2');
    expect(nearestInDirection(pair3a.rect, [pair3b, tuesday2, pair4], 'right')?.id).toBe('пара 3, 2 п/г');
  });

  it('спільна межа сусідніх стовпців — ще не «на лінії»: вниз іде до свого стовпця', () => {
    const touching = { id: 'сусідній стовпець нижче', rect: rect(458, 941, 147, 60) };
    expect(nearestInDirection(pair2.rect, [touching, pair4], 'down')?.id).toBe('пара 4');
  });

  it('коли на лінії нічого немає, бере найближче попереду з урахуванням зсуву вбік', () => {
    const near = { id: 'ближче', rect: rect(500, 960, 40, 40) };
    const far = { id: 'далі вбік', rect: rect(900, 960, 40, 40) };
    expect(nearestInDirection(pair2.rect, [far, near], 'down')?.id).toBe('ближче');
  });

  it('попереду нічого — null (і поточна клітинка себе не знаходить)', () => {
    expect(nearestInDirection(pair4.rect, [pair2, pair3a, pair4], 'down')).toBeNull();
    expect(nearestInDirection(pair2.rect, [], 'left')).toBeNull();
  });
});

describe('moveRovingFocus', () => {
  afterEach(() => document.body.replaceChildren());

  function grid(items: ReadonlyArray<{ id: string; rect: RectLike }>) {
    const container = document.createElement('div');
    const buttons = items.map(({ id, rect: r }) => {
      const button = document.createElement('button');
      button.dataset.roving = '';
      button.id = id;
      button.getBoundingClientRect = () => ({ ...r, right: r.left + r.width, bottom: r.top + r.height, x: r.left, y: r.top, toJSON: () => ({}) });
      container.append(button);
      return button;
    });
    document.body.append(container);
    return { container, buttons };
  }

  it('ArrowDown переводить фокус на доріжку підгрупи наступної пари', () => {
    const { container, buttons } = grid([pair2, pair3a, pair3b, pair4]);
    buttons[0]?.focus();
    expect(moveRovingFocus(container, buttons[0]!, 'ArrowDown')).toBe(true);
    expect(document.activeElement?.id).toBe('пара 3, 1 п/г');
  });

  it('не стрілка або край сітки — клавішу не обробляє і фокус лишає', () => {
    const { container, buttons } = grid([pair2, pair4]);
    buttons[1]?.focus();
    expect(moveRovingFocus(container, buttons[1]!, 'Enter')).toBe(false);
    expect(moveRovingFocus(container, buttons[1]!, 'ArrowDown')).toBe(false);
    expect(document.activeElement?.id).toBe('пара 4');
  });
});
