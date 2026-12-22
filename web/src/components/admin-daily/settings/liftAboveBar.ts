/** Air between a focused field and the sticky bar, the same 0.5 rem as the scroll margin in SettingsForm. */
const GAP = 8;

/**
 * Lifts a just-focused field above the sticky «Є незбережені зміни» bar.
 *
 * Chromium honours the form's scroll-margin when it scrolls a focused field into view, so the field already sits
 * above the bar and this does nothing. WebKit (Safari) ignores scroll-margin for focus scrolling and stops at the
 * window edge, under the bar (WCAG 2.4.11). Measured one frame later, after the browser's own scroll.
 */
export function liftAboveBar(target: EventTarget | null, bar: Element | null): void {
  if (!(target instanceof HTMLElement) || !bar || bar.contains(target)) return;
  requestAnimationFrame(() => {
    if (!target.isConnected || !bar.isConnected) return;
    const overlap = target.getBoundingClientRect().bottom + GAP - bar.getBoundingClientRect().top;
    if (overlap > 0) window.scrollBy({ top: overlap, behavior: 'instant' });
  });
}
