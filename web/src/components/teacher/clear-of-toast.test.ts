import { afterEach, describe, expect, it, vi } from 'vitest';
import { keepClearOfToast, toastOverlap } from './clear-of-toast';

function box(top: number, bottom: number): HTMLElement {
  const element = document.createElement('li');
  element.getBoundingClientRect = () => ({ top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top, toJSON: () => ({}) });
  document.body.append(element);
  return element;
}

afterEach(() => {
  document.documentElement.style.removeProperty('--toast-reserve');
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('картка над сповіщенням «Скасувати»', () => {
  it('рахує, на скільки низ картки зайшов під сповіщення; поза екраном і без сповіщень — 0', () => {
    // екран 844, сповіщення з нижнім меню займають 160 px знизу: вільно до 684
    expect(toastOverlap(box(560, 740), 160, 844)).toBe(56);
    expect(toastOverlap(box(400, 600), 160, 844)).toBe(0);
    expect(toastOverlap(box(900, 1000), 160, 844)).toBe(0);
    expect(toastOverlap(box(560, 740), 0, 844)).toBe(0);
  });

  it('сповіщення зʼявилося трохи пізніше за відповідь: прокрутка — щойно відома його висота', async () => {
    const scroll = vi.spyOn(window, 'scrollBy').mockImplementation(() => undefined);
    const card = box(window.innerHeight - 100, window.innerHeight - 20);
    keepClearOfToast(card);
    expect(scroll).not.toHaveBeenCalled();
    document.documentElement.style.setProperty('--toast-reserve', '120px');
    await vi.waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
    expect(scroll.mock.calls[0]?.[0]).toMatchObject({ top: 100 });
  });
});
