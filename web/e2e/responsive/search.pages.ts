import type { Page } from '@playwright/test';
import type { ResponsivePage } from './model';

/** Opens the command palette with Ctrl/⌘+K, types the query and waits for a result group. */
function openPalette(query: string, group: string) {
  return async (page: Page) => {
    await page.keyboard.press('ControlOrMeta+k');
    const dialog = page.getByRole('dialog', { name: 'Пошук і команди' });
    await dialog.getByRole('combobox').fill(query);
    await dialog.getByRole('group', { name: group }).waitFor();
    return dialog;
  };
}

/** Private search in the command palette (lane 3-6a, P-06): staff and student results open over their homes. */
export const pages: ResponsivePage[] = [
  {
    path: '/me',
    name: 'teacher-palette-search',
    role: 'TEACHER',
    heading: 'Мій розклад',
    dark: true,
    a11y: 'strict',
    open: { name: 'palette', run: openPalette('ко', 'Студенти') },
  },
  {
    path: '/s',
    name: 'student-palette-search',
    role: 'STUDENT',
    heading: 'Сьогодні',
    dark: true,
    a11y: 'strict',
    open: { name: 'palette', run: openPalette('ко', 'Мої дисципліни') },
  },
];
