import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SegmentedControl } from './SegmentedControl';

const OPTIONS = [
  { value: 'day', label: 'День' },
  { value: 'week', label: 'Тиждень' },
];

let observed: (() => void) | null = null;

class FakeResizeObserver {
  constructor(callback: () => void) {
    observed = callback;
  }
  observe() {}
  unobserve() {}
  disconnect() {}
}

const original = window.ResizeObserver;

afterEach(() => {
  observed = null;
  window.ResizeObserver = original;
});

describe('SegmentedControl: бігунок без примусової розкладки сторінки', () => {
  it('у коміті розміри не читає; ставить бігунок, коли ResizeObserver повідомив розміри після розкладки', () => {
    window.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;
    const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(64);
    const { container } = render(<SegmentedControl aria-label="Подання" value="week" onValueChange={() => undefined} options={OPTIONS} />);

    expect(width).not.toHaveBeenCalled();
    const thumb = container.querySelector<HTMLElement>('[aria-hidden="true"]');
    act(() => observed?.());
    expect(width).toHaveBeenCalled();
    expect(thumb?.style.width).toBe('64px');
    expect(thumb?.style.opacity).toBe('1');
  });

  it('без ResizeObserver — ставить бігунок одразу', () => {
    window.ResizeObserver = undefined as unknown as typeof ResizeObserver;
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(80);
    const { container } = render(<SegmentedControl aria-label="Подання" value="day" onValueChange={() => undefined} options={OPTIONS} />);
    expect(container.querySelector<HTMLElement>('[aria-hidden="true"]')?.style.width).toBe('80px');
  });
});
