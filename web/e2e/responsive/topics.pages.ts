import { demoGradebookId } from '../parity/support';
import type { ResponsivePage } from './model';

const planPath = () => `/me/journal/${demoGradebookId('СТП')}/plan`;

/** План тем журналу (topics.routes.ts, lane 2-1c) на демо-журналі «СТП» 4КІ1. */
export const pages: ResponsivePage[] = [
  { path: planPath(), name: 'topic-plan', role: 'TEACHER', heading: 'План тем', dark: true, a11y: 'strict' },
  // «Теми пар»: бічна панель праворуч, на телефоні — шторка знизу з темами-привидами
  {
    path: planPath(),
    name: 'topic-plan-lesson-log',
    role: 'TEACHER',
    heading: 'План тем',
    dark: true,
    a11y: 'strict',
    open: {
      name: 'lesson-log',
      run: async (page) => {
        await page.getByRole('button', { name: 'Теми пар' }).click();
        const panel = page.getByRole('dialog', { name: 'Теми пар' });
        await panel.getByTestId('ghost-topic').first().waitFor();
        return panel;
      },
    },
  },
  // «Вставити з тематичного плану»: діалог на широкому екрані, шторка на телефоні
  {
    path: planPath(),
    name: 'topic-plan-paste',
    role: 'TEACHER',
    heading: 'План тем',
    a11y: 'strict',
    open: {
      name: 'paste',
      run: async (page) => {
        await page.getByRole('button', { name: 'Ще дії' }).click();
        await page.getByRole('menuitem', { name: 'Вставити з тематичного плану' }).or(page.getByRole('button', { name: 'Вставити з тематичного плану' })).click();
        return page.getByRole('dialog', { name: 'Вставити з тематичного плану' });
      },
    },
  },
];
