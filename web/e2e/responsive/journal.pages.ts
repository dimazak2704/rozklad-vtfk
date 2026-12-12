import { gradebookPath } from '../parity/support';
import type { ResponsivePage } from './model';

/** Gradebook (journal.routes.ts) on the demo «СТП» journal of 4КІ1. */
export const pages: ResponsivePage[] = [
  { path: '/me/journal', role: 'TEACHER', heading: 'Журнал', dark: true },
  { path: '/me/journal/settings', role: 'TEACHER', heading: 'Мої позначки й мітки' },
  {
    path: gradebookPath(),
    name: 'gradebook',
    role: 'TEACHER',
    heading: 'Сучасні технології проєктування',
    dark: true,
    landscape: true,
    // сітка 25 × 60 клітинок з картками-підказками: axe по ній перевищує тайм-аут; її доступність
    // перевіряють vitest-тести GradebookGrid (ролі grid/gridcell, підписи клітинок)
    a11yExclude: ['[role="grid"]'],
    open: {
      name: 'more-actions',
      run: async (page) => {
        await page.getByRole('button', { name: 'Ще дії з журналом' }).click();
        // мишею — меню біля «⋯», на телефоні з дотиком — шторка з тими самими діями (MoreMenu, lane 0b-6a)
        return page.getByRole('menu').or(page.getByRole('dialog'));
      },
    },
  },
  // «Інші журнали групи» відкрито: шухляда праворуч, на телефоні — шторка (хвиля 1f-2, lane 1-1b)
  {
    path: gradebookPath(),
    name: 'gradebook-group-drawer',
    role: 'TEACHER',
    heading: 'Сучасні технології проєктування',
    a11yExclude: ['[role="grid"]'],
    open: {
      name: 'group-gradebooks',
      run: async (page) => {
        await page.getByRole('button', { name: 'Ще дії з журналом' }).click();
        await page.getByRole('menuitem', { name: 'Інші журнали групи' }).or(page.getByRole('button', { name: 'Інші журнали групи' })).click();
        return page.getByRole('dialog', { name: /Журнали групи/ });
      },
    },
  },
  // розрахунок КП (lane 1-1b): діалог на широкому екрані, шторка знизу на телефоні
  {
    path: `${gradebookPath()}?range=kp1`,
    name: 'gradebook-kp-breakdown',
    role: 'TEACHER',
    heading: 'Сучасні технології проєктування',
    dark: true,
    a11yExclude: ['[role="grid"]'],
    open: {
      name: 'kp-breakdown',
      run: async (page) => {
        const grid = page.getByRole('grid');
        if (await grid.isVisible()) {
          await grid.locator('[role="gridcell"][data-kind="control-period"]').first().dblclick();
        } else {
          await page.getByRole('combobox', { name: 'Стовпець журналу' }).click();
          await page.getByRole('option', { name: /^КП1/ }).click();
          await page.getByRole('list', { name: 'Студенти: КП1' }).getByRole('button', { name: /Як вийшло$/ }).first().click();
        }
        const dialog = page.getByRole('dialog', { name: /^КП1: / });
        await dialog.getByTestId('kp-formula').waitFor();
        return dialog;
      },
    },
  },
  // куратор: «Моя група» (lane 2-1b) — журнали групи кураторства з посиланням на картку групи
  { path: '/me/journal?view=group', name: 'gradebooks-my-group', role: 'TEACHER', heading: 'Журнал', dark: true },
  // підсумки рядків, сортування за пропусками й щільний вигляд (J-08, lane 2-1b); на телефоні — список стовпця
  {
    path: `${gradebookPath()}?sort=absences-desc`,
    name: 'gradebook-summaries',
    role: 'TEACHER',
    heading: 'Сучасні технології проєктування',
    dark: true,
    landscape: true,
    a11yExclude: ['[role="grid"]'],
  },
  // коментар, який бачить студент (S-05, lane 2-1b): діалог коментаря з прапорцем
  {
    path: gradebookPath(),
    name: 'gradebook-public-comment',
    role: 'TEACHER',
    heading: 'Сучасні технології проєктування',
    a11yExclude: ['[role="grid"]'],
    open: {
      name: 'comment-dialog',
      run: async (page) => {
        const grid = page.getByRole('grid');
        // на телефоні коментар пишуть у шторці оцінки (lane 2-2): тут лише сітка
        if (!(await grid.isVisible())) return page.getByRole('list', { name: /^Студенти: / });
        await grid.locator('[role="gridcell"][tabindex="0"]').click();
        await page.keyboard.press('Shift+F2');
        return page.getByRole('dialog', { name: 'Коментар' });
      },
    },
  },
  // друк перевіряється й на телефоні (UI.md §6.3)
  { path: `${gradebookPath()}/print`, name: 'gradebook-print', role: 'TEACHER', heading: 'Сучасні технології проєктування, 4КІ1' },
];
