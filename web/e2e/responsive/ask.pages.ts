import type { ResponsivePage } from './model';

const QUESTION = encodeURIComponent('хто має більше 20 год пропусків у 4КІ1 за жовтень');

/**
 * «Питання» (ask.routes.ts, lane 3-7b): поле питання з прикладами, фішки запиту й таблиця відповіді (список на
 * телефоні) мають вміщатися на 360 px; редактор фішки — у межах екрана.
 */
export const pages: ResponsivePage[] = [
  { path: '/me/ask', name: 'empty', role: 'TEACHER', heading: 'Питання', dark: true, a11y: 'strict' },
  {
    path: `/me/ask?q=${QUESTION}`,
    name: 'result',
    role: 'TEACHER',
    heading: 'Питання',
    dark: true,
    a11y: 'strict',
    open: {
      name: 'threshold-chip',
      run: async (page) => {
        await page.getByRole('button', { name: 'Поріг: більше 20. Змінити' }).click();
        return page.getByRole('dialog', { name: 'Поріг' });
      },
    },
  },
  // неповне питання: пунктирні фішки й уточнення
  { path: `/me/ask?q=${encodeURIComponent('як справи в 4КІ1')}`, name: 'unclear', role: 'TEACHER', heading: 'Питання', a11y: 'strict' },
];
