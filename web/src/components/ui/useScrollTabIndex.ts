import { useLayoutEffect, useState, type RefObject } from 'react';
import { isTruncated } from './Tooltip.helpers';

/**
 * `tabIndex` для області з прокруткою: 0, коли в ній є що гортати, бо інакше з клавіатури до решти рядків не
 * дістатися. Коли все вміщається, зайва зупинка Tab лише заважає.
 */
export function useScrollTabIndex(ref: RefObject<HTMLElement | null>): 0 | undefined {
  const [scrollable, setScrollable] = useState(false);

  useLayoutEffect(() => {
    const area = ref.current;
    if (!area) return;
    const measure = () => setScrollable(isTruncated(area));
    measure();
    // розмір міняється і в самої області (згорнутий блок розгорнули), і у вмісту (додалися рядки)
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    for (const child of area.children) observer.observe(child);
    return () => observer.disconnect();
  }, [ref]);

  return scrollable ? 0 : undefined;
}
