import type { DayPickerProps } from 'react-day-picker';

/**
 * Календар у спливному вікні: сітка на всю ширину вікна з рівними стовпцями, а на дотику день і стрілки — ціль 44 px.
 * Сім стовпців по 44 px — це 308 px: на телефоні від 342 px вони вміщаються, на 320 px день — сьома частина вікна
 * (~41 px). 2.125rem — поля вікна від краю екрана (`max-w` у PopoverContent), його рамка й відступи `p-2`.
 */
const TOUCH = {
  month_caption: 'pointer-coarse:h-11',
  nav: 'pointer-coarse:h-11',
  button_previous: 'pointer-coarse:size-11',
  button_next: 'pointer-coarse:size-11',
  month_grid: 'w-full',
  day_button: 'pointer-coarse:m-0 pointer-coarse:size-[min(2.75rem,calc((100vw-2.125rem)/7))]',
} as const;

/** Додає до класів календаря ширину вікна й розміри для пальця. */
export function withTouchSizes(classNames: DayPickerProps['classNames'] = {}): NonNullable<DayPickerProps['classNames']> {
  const sized = { ...classNames };
  for (const slot of Object.keys(TOUCH) as Array<keyof typeof TOUCH>) sized[slot] = `${classNames[slot] ?? ''} ${TOUCH[slot]}`.trim();
  return sized;
}
