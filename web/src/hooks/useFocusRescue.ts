import { useEffect, useRef, type RefObject } from 'react';

/**
 * Фокус, що «впав» на body, бо натиснута кнопка зникла чи стала недоступною (після «Надіслати прохання» замість варіантів
 * зʼявляється картка рішення, після «Скасувати рішення» — навпаки), повертається в цю область — на `fallback`.
 * Клавіатурний користувач лишається біля пари, яку вирішував, а не на початку сторінки.
 *
 * Спрацьовує лише тоді, коли фокус до того був саме в області: якщо людина клацнула деінде чи пішла
 * в інший розділ, фокус не чіпаємо.
 */
export function useFocusRescue(root: RefObject<HTMLElement | null>, fallback: RefObject<HTMLElement | null>): void {
  const inside = useRef(false);

  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      inside.current = Boolean(root.current?.contains(event.target as Node));
    };
    const onFocusOut = (event: FocusEvent) => {
      const target = event.target as Node;
      if (event.relatedTarget || !root.current?.contains(target)) return;
      // фокус пішов «у нікуди»: якщо елемент на місці й доступний — людина клацнула повз (не рятуємо);
      // якщо його прибрали з DOM чи вимкнули (кнопка рішення на час запиту) — це саме той випадок
      const disabled = target instanceof HTMLElement && target.matches(':disabled');
      if (disabled) {
        fallback.current?.focus({ preventScroll: true });
        return;
      }
      requestAnimationFrame(() => {
        if (target.isConnected) inside.current = false;
      });
    };
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
    };
  }, [root, fallback]);

  // після кожного оновлення області: кнопка, що мала фокус, могла щойно зникнути
  useEffect(() => {
    if (!inside.current) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    fallback.current?.focus({ preventScroll: true });
  });
}
