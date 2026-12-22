/**
 * Після відповіді на запит унизу зʼявляється сповіщення з «Скасувати» (8 с). На телефоні воно могло лягти
 * на кнопки наступної картки, і відповісти на кілька запитів поспіль не вдавалося без прокрутки.
 * `--toast-reserve` (Toaster, toastClearance.ts) каже, скільки місця знизу займають сповіщення; щойно воно
 * відоме, картку підтягуємо над ним. Сповіщення монтується трохи пізніше за відповідь, тож чекаємо змінну,
 * але не довше `timeout`.
 */

const RESERVE_VAR = '--toast-reserve';

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Скільки пікселів низу `element` зайшло під сповіщення (0 — не зайшло або сповіщень немає). */
export function toastOverlap(element: HTMLElement, reserve: number, viewportHeight: number): number {
  if (!(reserve > 0)) return 0;
  const rect = element.getBoundingClientRect();
  // картка поза екраном — це вже не «під сповіщенням»: її прокручує фокус, а не ми
  if (rect.bottom <= 0 || rect.top >= viewportHeight) return 0;
  return Math.max(0, Math.ceil(rect.bottom - (viewportHeight - reserve)));
}

/** Тримає `element` над сповіщеннями знизу. Повертає скасування очікування. */
export function keepClearOfToast(element: HTMLElement, timeout = 1500): () => void {
  if (typeof document === 'undefined') return () => undefined;
  const root = document.documentElement;
  const settle = (): boolean => {
    const reserve = Number.parseFloat(root.style.getPropertyValue(RESERVE_VAR));
    if (!(reserve > 0)) return false;
    const overlap = toastOverlap(element, reserve, window.innerHeight);
    if (overlap > 0 && element.isConnected) window.scrollBy({ top: overlap, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    return true;
  };
  if (settle() || typeof MutationObserver === 'undefined') return () => undefined;
  const observer = new MutationObserver(() => {
    if (settle()) stop();
  });
  const timer = setTimeout(stop, timeout);
  function stop() {
    observer.disconnect();
    clearTimeout(timer);
  }
  observer.observe(root, { attributes: true, attributeFilter: ['style'] });
  return stop;
}
