import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

/** Тривалість проявлення варіантів іншої пари: коротко, лише щоб око помітило, що вміст змінився. */
export const OPTIONS_FADE_MS = 140;
const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';

/** Що зараз у блоці варіантів: чия пара і чи її вміст уже готовий (а не силует завантаження). */
export interface OptionsView {
  lessonId: string;
  ready: boolean;
}

/**
 * Чи проявляти блок: лише коли готовий вміст іншої пари, ніж показаний востаннє (`lastReady`), — одразу з кешу
 * чи після силуету завантаження. Перший показ, сам силует і живі оновлення тієї ж пари — без руху.
 */
export function shouldFadeOptions(lastReady: string | undefined, next: OptionsView): boolean {
  return next.ready && lastReady !== undefined && lastReady !== next.lessonId;
}

function reducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Новий вміст блоку варіантів проявляється (opacity, Web Animations API) — без перемонтування, без затримки
 * й без впливу на клавіатуру: кнопки нової пари доступні з першого кадру. Без вподобання руху — нічого.
 */
export function useOptionsFade<T extends HTMLElement>(lessonId: string, ready: boolean): RefObject<T | null> {
  const ref = useRef<T | null>(null);
  const lastReady = useRef<string | undefined>(undefined);
  const running = useRef<Animation | null>(null);

  useLayoutEffect(() => {
    const fade = shouldFadeOptions(lastReady.current, { lessonId, ready });
    if (ready) lastReady.current = lessonId;
    const el = ref.current;
    if (!fade || !el || typeof el.animate !== 'function' || reducedMotion()) return;
    running.current?.cancel();
    running.current = el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: OPTIONS_FADE_MS, easing: EASE_OUT });
  }, [lessonId, ready]);

  useEffect(() => () => running.current?.cancel(), []);

  return ref;
}
