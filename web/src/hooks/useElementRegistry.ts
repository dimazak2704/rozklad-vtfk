import { useCallback, useEffect, useRef } from 'react';

/** Callback ref, який компонент вішає на елемент реєстру. */
export type RegisterRef = (key: string) => (element: HTMLElement | null) => (() => void) | undefined;

export interface ElementRegistry {
  /** Ref для елемента з цим ключем: реєструє його при монтуванні й прибирає при розмонтуванні. */
  register: RegisterRef;
  /** Зареєстрований елемент або null, якщо його зараз немає на екрані. */
  get: (key: string) => HTMLElement | null;
  /**
   * Після наступного кадру (коли React уже відмалював новий вибір) переводить фокус на елемент і
   * докручує список до нього, не стрибаючи сторінкою. Елемента ще немає (спершу відкривається інший список) —
   * фокус чекає на нього, доки людина сама не перейде деінде.
   */
  focusLater: (key: string) => void;
}

function focusElement(element: HTMLElement) {
  element.focus({ preventScroll: true });
  element.scrollIntoView({ block: 'nearest' });
}

/**
 * Реєстр елементів списку за ключем: замість пошуку в DOM за id батьківський компонент тримає refs своїх
 * рядків і сам переводить на них фокус (J/K, 1–9).
 */
export function useElementRegistry(): ElementRegistry {
  const elements = useRef(new Map<string, HTMLElement>());
  /** Елемент, якого у свій кадр ще не було: `stop` знімає очікування. */
  const awaited = useRef<{ key: string; stop: () => void } | null>(null);
  const frame = useRef(0);

  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      awaited.current?.stop();
    },
    [],
  );

  const register = useCallback<RegisterRef>(
    (key) => (element) => {
      if (!element) return undefined;
      const map = elements.current;
      map.set(key, element);
      if (awaited.current?.key === key) {
        awaited.current.stop();
        focusElement(element);
      }
      // прибираємо лише свій елемент: новий рядок з тим самим ключем міг уже зареєструватися
      return () => {
        if (map.get(key) === element) map.delete(key);
      };
    },
    [],
  );

  const get = useCallback((key: string) => elements.current.get(key) ?? null, []);

  const focusLater = useCallback((key: string) => {
    cancelAnimationFrame(frame.current);
    awaited.current?.stop();
    frame.current = requestAnimationFrame(() => {
      const element = elements.current.get(key);
      if (element) {
        focusElement(element);
        return;
      }
      // фокус перейшов в інше місце чи людина кудись натиснула — вона вже зайнята іншим, фокус не забираємо
      const stop = () => {
        document.removeEventListener('focusin', stop);
        document.removeEventListener('pointerdown', stop, true);
        awaited.current = null;
      };
      document.addEventListener('focusin', stop);
      document.addEventListener('pointerdown', stop, true);
      awaited.current = { key, stop };
    });
  }, []);

  return { register, get, focusLater };
}
