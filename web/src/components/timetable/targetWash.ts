/**
 * «Де я?» після явного переходу (конфлікт → пара в сітці, «До конфліктів» → рядок списку): ціль коротко
 * тонується й згасає (motion.css, `[data-wash]`). Лише ціль і лише раз — не на оновлення даних, рендер
 * чи наведення. Фокус ставить викликач одразу: клавіатура не чекає ні прокрутки, ні анімації.
 */

/** Атрибут, який вмикає тонування в motion.css. React його не знає, тож ререндер його не стирає. */
export const WASH_ATTRIBUTE = 'data-wash';
/** Тривалість згасання в motion.css (450–650 мс). */
export const WASH_MS = 560;
/** Скільки кадрів поспіль ціль має стояти на місці, щоб прокрутка (чи виїзд шторки) вважалась завершеною. */
const STILL_FRAMES = 3;
/** Довше не чекаємо: плавна прокрутка чи шторка, що застрягла, не мають відкладати підказку назавжди. */
const MAX_FRAMES = 90;

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Ціль уже виділена рухом: тонування не нашаровуємо (напр., пара щойно «приземлилась» після перетягування). */
function alreadyHighlighted(element: HTMLElement): boolean {
  if (element.hasAttribute(WASH_ATTRIBUTE)) return true;
  // лише CSS-анімації: перехід кольору від щойно поставленого вибору — не «друге виділення»
  if (typeof element.getAnimations !== 'function' || typeof CSSAnimation === 'undefined') return false;
  return element.getAnimations().some((animation) => animation instanceof CSSAnimation && animation.playState === 'running');
}

/**
 * Чекає, поки ціль перестане рухатись (прокрутка сторінки, списку чи виїзд шторки), і тоді коротко тонує її.
 * Без вподобання руху — нічого: зміну показують фокус, вибір і текст. Повертає скасування очікування.
 */
export function washWhenSettled(element: HTMLElement): () => void {
  if (prefersReducedMotion() || alreadyHighlighted(element)) return () => undefined;
  let frame = 0;
  let frames = 0;
  let still = 0;
  let last: { top: number; left: number } | null = null;

  const finish = () => element.removeAttribute(WASH_ATTRIBUTE);
  const start = () => {
    if (!element.isConnected || alreadyHighlighted(element)) return;
    element.setAttribute(WASH_ATTRIBUTE, '');
    const onEnd = (event: AnimationEvent) => {
      if (event.target !== element || event.animationName !== 'target-wash') return;
      element.removeEventListener('animationend', onEnd);
      finish();
    };
    element.addEventListener('animationend', onEnd);
    // запас на випадок, коли animationend не прийде (ціль сховали посеред згасання)
    setTimeout(() => {
      element.removeEventListener('animationend', onEnd);
      finish();
    }, WASH_MS + 250);
  };

  const tick = () => {
    if (!element.isConnected) return;
    const rect = element.getBoundingClientRect();
    const moved = last === null || rect.top !== last.top || rect.left !== last.left;
    last = { top: rect.top, left: rect.left };
    still = moved ? 0 : still + 1;
    frames += 1;
    if (still >= STILL_FRAMES || frames >= MAX_FRAMES) start();
    else frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);

  // скасовує лише очікування: уже почате згасання доходить само (обрізане посередині тонування блимнуло б)
  return () => cancelAnimationFrame(frame);
}
