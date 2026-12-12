import { mockId } from '../../src/mocks/ids';
import { demoGradebookId } from '../parity/support';
import type { ResponsivePage } from './model';

/**
 * Roll call (attendance.routes.ts, lane 1-2b). The matrix clock is Thursday 19.11.2026 10:00: Кренцін has no pair
 * that day, so `/me/journal/now` shows the next one (Monday 30.11) read-only; the past pair of 10.11 is open for
 * writing and carries the bottom bar and the mark sheet.
 */
const PAST_PAIR = mockId('gradebook-column', `${demoGradebookId('СТП')}|2026-11-10|3|0`);

export const pages: ResponsivePage[] = [
  { path: '/me/journal/now', name: 'roll-call-next', role: 'TEACHER', heading: 'Перекличка', dark: true, a11y: 'strict' },
  {
    path: `/me/journal/now?columnId=${PAST_PAIR}`,
    name: 'roll-call',
    role: 'TEACHER',
    heading: 'Перекличка',
    dark: true,
    a11y: 'strict',
    // липка панель «Усі присутні» перекриває рядок над собою, і axe рахує видиму смужку того рядка як замалу ціль
    // (target-size); той самий список без панелі axe перевіряє в рядку roll-call-next вище
    a11yExclude: ['ul[aria-label^="Студенти"]'],
    open: {
      name: 'mark-sheet',
      run: async (page) => {
        await page.getByRole('button', { name: /^Інша позначка/ }).first().click();
        return page.getByRole('dialog');
      },
    },
  },
];
