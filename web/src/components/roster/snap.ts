/**
 * «Чип сідає на стовпець» (момент сторінки імпорту): чип ролі падає на 10 px згори й ледь пружинить. При першій
 * появі — по черзі зліва направо (крок 40 мс, не більше 6 кроків, як «Перша поява» в DESIGN §6), далі — лише чип,
 * чия роль змінилася. Лише transform і opacity; `prefers-reduced-motion` вимикає рух.
 */
export const SNAP_MS = 260;
export const SNAP_STEP_MS = 40;
export const SNAP_MAX_STEPS = 6;
const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';

const KEYFRAMES: Keyframe[] = [
  { transform: 'translateY(-10px) scale(0.92)', opacity: 0 },
  { transform: 'translateY(1px) scale(1.02)', opacity: 1, offset: 0.7 },
  { transform: 'none', opacity: 1 },
];

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Запускає посадку чипа; `step` — номер у черзі першої появи. Без Web Animations (jsdom) — нічого. */
export function snapChip(el: Element | null, step = 0): void {
  if (!el || typeof (el as HTMLElement).animate !== 'function' || prefersReducedMotion()) return;
  (el as HTMLElement).animate(KEYFRAMES, {
    duration: SNAP_MS,
    easing: EASE_OUT,
    delay: Math.min(step, SNAP_MAX_STEPS) * SNAP_STEP_MS,
    fill: 'backwards',
  });
}
