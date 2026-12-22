import { useCallback } from 'react';
import { toastOverlap } from '@/components/teacher/clear-of-toast';
import { TOAST_RESERVE_VAR } from '@/components/ui/toastClearance';

/**
 * Callback-ref для кнопки дії: сповіщення про попереднє рішення висить унизу 8 с і лягало на «Призначити» наступної
 * пари, а на його місці під рукою опинялось «Скасувати». Коли кнопка заходить під сповіщення (воно зʼявилося, блок
 * над кнопкою розгорнувся, шторка виїхала), прокручуємо до неї; скільки лишити знизу, каже її `scroll-margin-bottom`.
 * Прокрутку самого диспетчера не чіпаємо.
 */
export function useClearOfToast() {
  return useCallback((button: HTMLElement | null) => {
    if (!button) return undefined;
    const root = document.documentElement;
    const settle = () => {
      const reserve = Number.parseFloat(root.style.getPropertyValue(TOAST_RESERVE_VAR));
      if (toastOverlap(button, reserve, window.innerHeight) > 0) button.scrollIntoView({ block: 'nearest' });
    };
    const toasts = new MutationObserver(settle);
    toasts.observe(root, { attributes: true, attributeFilter: ['style'] });
    const block = new ResizeObserver(settle);
    block.observe(button.parentElement ?? button);
    const sheet = button.closest('[role="dialog"]');
    sheet?.addEventListener('animationend', settle);
    return () => {
      toasts.disconnect();
      block.disconnect();
      sheet?.removeEventListener('animationend', settle);
    };
  }, []);
}
