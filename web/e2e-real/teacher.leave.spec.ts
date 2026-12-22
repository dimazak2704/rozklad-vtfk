import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { addDays, apiAs, getJson, isWeekday, login, publicMeta } from './support/real';

/**
 * Дія викладача, що ще чекає «Скасувати» (8 с), доходить до сервера, навіть якщо сторінку одразу перезавантажити чи
 * піти з сайту. Справжню причину втрати видно лише в зібраному сайті: у Chromium запит сторінки, що закривається,
 * губився б у service worker, якби збереження не йшли повз нього (`src/api/sw-routes.ts`). Vite воркера не має.
 */
test.skip(!process.env.REAL_BASE_URL, 'потрібен зібраний сайт: REAL_BASE_URL=http://localhost:8088');

interface Absence {
  id: string;
  dateFrom: string;
  dateTo: string;
  status: 'ACTIVE' | 'CANCELLED';
}

/** Чинні відсутності викладача: видалені сервер лишає в списку зі станом CANCELLED. */
async function mine(teacher: APIRequestContext): Promise<Absence[]> {
  return (await getJson<Absence[]>(teacher, '/api/me/absences')).filter(({ status }) => status === 'ACTIVE');
}

/** Нова відсутність на вільний день за кілька тижнів. Тест сам її й видаляє. */
async function freshAbsence(teacher: APIRequestContext): Promise<Absence> {
  const { today } = await publicMeta(teacher);
  const taken = await mine(teacher);
  for (let shift = 21; shift < 90; shift += 1) {
    const date = addDays(today, shift);
    if (!isWeekday(date) || taken.some((absence) => absence.dateFrom <= date && date <= absence.dateTo)) continue;
    const response = await teacher.post('/api/me/absences', { data: { dateFrom: date, dateTo: date, reasonCategory: 'PERSONAL' } });
    expect(response.status(), await response.text()).toBe(201);
    return (await response.json()) as Absence;
  }
  throw new Error('У викладача немає вільного дня на найближчі місяці: перезаповніть стенд (reset-data, seed)');
}

const LEAVE: ReadonlyArray<[string, (page: Page) => Promise<unknown>]> = [
  ['перезавантажили', (page) => page.reload()],
  ['перейшли на інший сайт', (page) => page.goto('about:blank')],
];

for (const [how, leave] of LEAVE) {
  test(`видалили відсутність і одразу ${how} — сервер її видалив`, async ({ page }) => {
    const teacher = await apiAs('TEACHER');
    const absence = await freshAbsence(teacher);
    try {
      await login(page, 'TEACHER', '/me/absences');
      // саме той стан, у якому запит губився: воркер уже керує сторінкою
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 30_000 });

      const row = page.locator(`[data-absence-id="${absence.id}"]`);
      await row.getByRole('button', { name: /^Видалити відсутність/ }).click();
      await expect(row).toHaveCount(0);
      await leave(page);

      // набагато раніше, ніж минуло б вікно «Скасувати»: дію надіслав саме вихід зі сторінки
      await expect.poll(async () => (await mine(teacher)).some(({ id }) => id === absence.id), { timeout: 5_000 }).toBe(false);
    } finally {
      await teacher.delete(`/api/me/absences/${absence.id}`);
      await teacher.dispose();
    }
  });
}
