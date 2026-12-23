import { act, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useElementRegistry, type ElementRegistry } from './useElementRegistry';

beforeEach(() => vi.useFakeTimers({ toFake: ['requestAnimationFrame'] }));
afterEach(() => vi.useRealTimers());

function List({ keys, registry }: { keys: string[]; registry: ElementRegistry }) {
  return (
    <ul>
      {keys.map((key) => (
        <li key={key}>
          <button type="button" ref={registry.register(key)}>
            {key}
          </button>
        </li>
      ))}
    </ul>
  );
}

describe('useElementRegistry', () => {
  it('тримає елементи за ключем і забуває розмонтовані', () => {
    const { result } = renderHook(() => useElementRegistry());
    const { rerender } = render(<List keys={['a', 'b']} registry={result.current} />);
    expect(result.current.get('a')?.textContent).toBe('a');
    expect(result.current.get('b')?.textContent).toBe('b');

    rerender(<List keys={['b']} registry={result.current} />);
    expect(result.current.get('a')).toBeNull();
    expect(result.current.get('b')?.textContent).toBe('b');
  });

  it('focusLater фокусує й докручує елемент лише після кадру', () => {
    const { result } = renderHook(() => useElementRegistry());
    render(<List keys={['a', 'b']} registry={result.current} />);
    const target = result.current.get('b');
    if (!target) throw new Error('b is not registered');
    const scroll = vi.spyOn(target, 'scrollIntoView');

    result.current.focusLater('b');
    expect(document.activeElement).not.toBe(target);

    act(() => {
      vi.advanceTimersToNextFrame();
    });
    expect(document.activeElement).toBe(target);
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
  });

  describe('елемента у свій кадр ще немає (список іншого викладача ще відкривається)', () => {
    const nextFrame = () =>
      act(() => {
        vi.advanceTimersToNextFrame();
      });
    const setup = () => {
      const { result } = renderHook(() => useElementRegistry());
      const page = (keys: string[]) => (
        <>
          <input aria-label="Пошук" />
          <List keys={keys} registry={result.current} />
        </>
      );
      const { rerender, getByLabelText } = render(page(['a']));
      result.current.get('a')?.focus();
      return { registry: result.current, show: (keys: string[]) => rerender(page(keys)), search: () => getByLabelText('Пошук') };
    };

    it('фокус стає на нього, щойно він зʼявиться, і лише раз', () => {
      const { registry, show, search } = setup();
      registry.focusLater('b');
      nextFrame();
      show(['b', 'c']);
      expect(document.activeElement).toBe(registry.get('b'));
      search().focus();
      show(['b']);
      expect(document.activeElement).toBe(search());
    });

    it('людина тим часом перейшла деінде — фокус не забираємо', () => {
      const { registry, show, search } = setup();
      registry.focusLater('b');
      nextFrame();
      search().focus();
      show(['b']);
      expect(document.activeElement).toBe(search());

      registry.focusLater('c');
      nextFrame();
      act(() => search().blur());
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      show(['c']);
      expect(document.activeElement).toBe(document.body);
    });

    it('діє лише останній намір', () => {
      const { registry, show } = setup();
      registry.focusLater('b');
      nextFrame();
      registry.focusLater('c');
      nextFrame();
      show(['b', 'c']);
      expect(document.activeElement).toBe(registry.get('c'));
    });
  });

  it('focusLater без елемента нічого не робить', () => {
    const { result } = renderHook(() => useElementRegistry());
    result.current.focusLater('missing');
    expect(() =>
      act(() => {
        vi.advanceTimersToNextFrame();
      }),
    ).not.toThrow();
  });
});
