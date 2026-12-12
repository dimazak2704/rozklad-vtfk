/** Розділи форми налаштувань і який з них зараз на екрані (для змісту `SettingsNav`). */
import { useCallback, useEffect, useRef, useState } from 'react';

export interface SettingsNavSection {
  /** id розділу форми (`<section id>`), до якого веде посилання. */
  id: string;
  label: string;
}

/** Розділи форми налаштувань у тому порядку, як вони йдуть на сторінці. */
export const SETTINGS_SECTIONS: readonly SettingsNavSection[] = [
  { id: 'changes', label: 'Заміни' },
  { id: 'orders', label: 'Розпорядження' },
  { id: 'schedule', label: 'Розклад' },
  { id: 'public', label: 'Публічний сайт' },
  { id: 'ai', label: 'ШІ' },
];

/**
 * Відступ зверху для «поточного» розділу: шапка (до 64 px) і липкий рядок розділів на телефоні й планшеті.
 * Розділ стає поточним, коли його верх заходить у верхні ~40 % екрана.
 */
const SPY_MARGIN = '-120px 0px -60% 0px';

export function reducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Скільки тиші в прокрутці означає, що плавна прокрутка до розділу закінчилася. */
const SCROLL_IDLE_MS = 150;
/** Якщо прокрутки не було зовсім (розділ уже на місці), вибір відпускаємо через стільки. */
const PIN_FALLBACK_MS = 1000;

/**
 * Який розділ зараз читають: перший у порядку сторінки з тих, що в смузі спостереження; внизу сторінки — останній.
 * Розділ, вибраний у змісті, лишається поточним, поки до нього їде прокрутка: інакше внизу сторінки «Публічний сайт»
 * одразу перемикався б на «ШІ», бо коротший за екран останній розділ уже видно.
 */
export function useActiveSection(ids: readonly string[]): [string | undefined, (id: string) => void] {
  const [active, setActive] = useState<string | undefined>(ids[0]);
  const pinned = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const key = ids.join(',');

  const release = useCallback((delay: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      pinned.current = null;
    }, delay);
  }, []);

  const select = useCallback(
    (id: string) => {
      pinned.current = id;
      setActive(id);
      release(PIN_FALLBACK_MS);
    },
    [release],
  );

  useEffect(() => {
    const order = key.split(',');
    const visible = new Set<string>();
    const update = (next: string | undefined) => {
      if (next && pinned.current === null) setActive(next);
    };
    const observer =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(
            (entries) => {
              for (const entry of entries) {
                if (entry.isIntersecting) visible.add(entry.target.id);
                else visible.delete(entry.target.id);
              }
              update(order.find((id) => visible.has(id)));
            },
            { rootMargin: SPY_MARGIN, threshold: 0 },
          );
    for (const id of order) {
      const element = document.getElementById(id);
      if (element) observer?.observe(element);
    }
    // останній розділ короткий і до верхньої смуги не доходить: долистали до кінця — він поточний
    const onScroll = () => {
      if (pinned.current !== null) {
        release(SCROLL_IDLE_MS);
        return;
      }
      const root = document.documentElement;
      if (window.innerHeight + window.scrollY >= root.scrollHeight - 2) update(order[order.length - 1]);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      observer?.disconnect();
      window.removeEventListener('scroll', onScroll);
    };
  }, [key, release]);

  useEffect(() => () => clearTimeout(timer.current), []);

  return [active, select];
}
