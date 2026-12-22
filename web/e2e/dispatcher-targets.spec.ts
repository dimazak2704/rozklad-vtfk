import { expect, test, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

// Dev-сервер компілює сторінки на льоту: перший запуск буває повільним
test.describe.configure({ timeout: 90_000 });

/** Ранок з рев'ю: понеділок, 9 листопада, 10:05 за Києвом. О 10:01 Паламарчуку пішло прохання на 4КІ2, 4 пару. */
const NOW = new Date('2026-11-09T08:05:00Z');
const LOAD = { timeout: 30_000 };

const feed = (page: Page) => page.getByRole('list', { name: 'Останні дії' });
/** Пункт стрічки за часом і текстом (між числом і «пара» — нерозривний пробіл). */
const event = (page: Page, text: RegExp) => feed(page).getByRole('link', { name: text });
/** Обраний рядок пари (Playwright не фільтрує роль за aria-current — беремо атрибут). */
const selectedRow = (page: Page, group?: string) => {
  const rows = page.locator('button[aria-current="true"]');
  return group ? rows.filter({ hasText: group }) : rows;
};
const REQUEST_4KI2 = /^10:01.*Прохання підтвердити.*4КІ2, 4\s+пара/;
const DECLINE_4KI1 = /^09:34.*Відмова.*4КІ1, 2\s+пара/;

async function openDashboard(page: Page): Promise<void> {
  await page.goto('/admin');
  await expect(event(page, REQUEST_4KI2)).toBeVisible(LOAD);
}

/**
 * Відкрита саме ця пара: на комп'ютері — обраний рядок у списку пар і заголовок колонки рішення, на телефоні —
 * шторка з назвою пари. Чужої пари (3Ф — перша проблема дня) не обрано.
 */
async function expectLessonOpen(page: Page, isMobile: boolean, group: string, pair: number): Promise<void> {
  const title = new RegExp(`^${group}, ${pair}\\s+пара$`);
  if (isMobile) {
    const sheet = page.getByRole('dialog', { name: title });
    await expect(sheet).toBeVisible(LOAD);
    await expect(sheet.getByRole('heading', { name: title })).toBeVisible();
  } else {
    const row = selectedRow(page, group);
    await expect(selectedRow(page)).toHaveCount(1, LOAD);
    await expect(row).toBeVisible(LOAD);
    await expect(row).toContainText(`${pair} пара`);
    await expect(page.getByRole('heading', { level: 3, name: new RegExp(`^(Варіанти для )?${group}(\\s\\(\\d п/г\\))?, ${pair}\\s+пара$`) })).toBeVisible();
    await expect(row).toBeInViewport();
  }
  await expect(selectedRow(page, '3Ф')).toHaveCount(0);
}

test.describe('Диспетчер: подія веде саме до своєї пари (моки)', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(NOW);
    await loginWithMockRoles(page, 'DISPATCHER');
  });

  test('10:01 «Прохання підтвердити» → 4КІ2, 4 пара; «Назад» і повторне відкриття — та сама пара', async ({ page, isMobile }) => {
    await openDashboard(page);
    await event(page, REQUEST_4KI2).click();
    await expectLessonOpen(page, isMobile, '4КІ2', 4);
    // дія в колонці — над рішенням саме цієї пари (прохання вже надіслано — тож нагадати, а не надіслати нове)
    const decision = isMobile ? page.getByRole('dialog', { name: /^4КІ2, 4\s+пара$/ }) : page.getByRole('complementary', { name: 'Рішення' });
    await expect(decision.getByRole('button', { name: 'Нагадати' })).toBeVisible();
    await expect(decision.getByRole('button', { name: 'Надіслати прохання' })).toHaveCount(0);

    await page.goBack();
    await expect(event(page, REQUEST_4KI2)).toBeVisible(LOAD);
    await event(page, REQUEST_4KI2).click();
    await expectLessonOpen(page, isMobile, '4КІ2', 4);
  });

  test('09:34 «Відмова» → 4КІ1, 2 пара з варіантами саме для неї', async ({ page, isMobile }) => {
    await openDashboard(page);
    await event(page, DECLINE_4KI1).click();
    await expectLessonOpen(page, isMobile, '4КІ1', 2);
  });

  test('швидко A → «Назад» → B: на екрані лише B', async ({ page, isMobile }) => {
    await openDashboard(page);
    // A не встигає завантажитися: одразу назад і до B
    await event(page, DECLINE_4KI1).click();
    // перехід SPA вже в історії (інакше «Назад» вийшов би зі сторінки), а пари A ще не завантажено
    await page.waitForURL(/\/admin\/changes\?.*lesson=/);
    await page.goBack();
    await event(page, REQUEST_4KI2).click();
    await expectLessonOpen(page, isMobile, '4КІ2', 4);
    await expect(page.getByRole('heading', { name: /4КІ1, 2\s+пара/ })).toHaveCount(0);
    await expect(selectedRow(page, '4КІ1')).toHaveCount(0);
  });

  test('застаріле посилання: пояснення й дорога до дня, без рішення чужої пари', async ({ page, isMobile }) => {
    await page.goto('/admin/changes?date=2026-11-09&lesson=00000000-0000-0000-0000-000000000000');
    const notice = page.getByRole('status', { name: 'Цієї пари вже немає серед замін' });
    await expect(notice).toBeVisible(LOAD);
    await expect(selectedRow(page)).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Надіслати прохання' })).toHaveCount(0);

    await notice.getByRole('button', { name: 'Показати цей день' }).click();
    await expect(notice).toHaveCount(0);
    if (isMobile) {
      // телефон: звичний перший рівень — список відсутніх
      await expect(page.getByRole('button', { name: /Крисак Л\.\sВ\./ })).toBeVisible();
    } else {
      // комп'ютер: звичний автовибір першої проблеми дня
      await expect(selectedRow(page, '3Ф')).toBeVisible();
    }
  });

  test('застаріле посилання на вузькому телефоні (320 px): сторінка не ширша за екран, кнопка — в межах пояснення', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'лише вузький екран');
    await page.setViewportSize({ width: 320, height: 640 });
    // середа: найдовша назва дня тижня в підписах
    await page.goto('/admin/changes?date=2026-11-11&lesson=00000000-0000-0000-0000-000000000000');
    const notice = page.getByRole('status', { name: 'Цієї пари вже немає серед замін' });
    await expect(notice).toBeVisible(LOAD);
    const [card, button] = [await notice.boundingBox(), await notice.getByRole('button').boundingBox()];
    expect(button!.x + button!.width).toBeLessThanOrEqual(card!.x + card!.width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  });

  test('пара й чужа зміна в одній адресі: відкрито пару з адреси, про зміну сказано', async ({ page, isMobile }) => {
    await openDashboard(page);
    const { lesson, foreign } = await page.evaluate(async () => {
      const list = (await (await fetch('/api/admin/changes?date=2026-11-09&status=PENDING_CONFIRMATION')).json()) as Array<{
        id: string;
        originalLessonId: string;
        group: { code: string };
      }>;
      const of = (code: string) => list.find((change) => change.group.code === code);
      return { lesson: of('4КІ2')?.originalLessonId, foreign: of('1М')?.id };
    });
    await page.goto(`/admin/changes?date=2026-11-09&lesson=${lesson}&change=${foreign}`);
    await expectLessonOpen(page, isMobile, '4КІ2', 4);
    await expect(page.getByText('Посилання застаріло: зміна з нього стосується іншої пари. Відкрито пару з посилання.')).toBeVisible();
    await expect(selectedRow(page, '1М')).toHaveCount(0);
  });

  test('змінено лише аудиторію: пара відсутнього без викладача, і єдина дія — скасувати цю зміну', async ({ page, isMobile }) => {
    await page.goto('/admin/changes?date=2026-11-09');
    const row = page.getByRole('button', { name: /3Ф/ });
    if (isMobile) await page.getByRole('button', { name: /Крисак Л\.\sВ\./ }).click(LOAD);
    await expect(row).toContainText('Потрібне рішення', LOAD);
    await page.evaluate(async () => {
      const date = '2026-11-09';
      const get = async <T,>(path: string) => (await (await fetch(`/api${path}`)).json()) as T;
      const absences = await get<Array<{ id: string; teacher: { shortName: string } }>>(`/admin/absences?from=${date}&to=${date}`);
      const absence = absences.find((a) => a.teacher.shortName.startsWith('Крисак'));
      type Affected = { date: string; lesson: { id: string; pair: number; group: { id: string; code: string }; room: { id: string } | null } };
      const items = await get<Affected[]>(`/admin/absences/${absence?.id}/affected`);
      const lesson = items.find((item) => item.date === date && item.lesson.group.code === '3Ф')?.lesson;
      const rooms = await get<Array<{ id: string }>>('/public/rooms');
      const response = await fetch('/api/admin/changes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'ROOM_CHANGE',
          date,
          groupId: lesson?.group.id,
          pairFrom: lesson?.pair,
          originalLessonId: lesson?.id,
          newRoomId: rooms.find((room) => room.id !== lesson?.room?.id)?.id,
          absenceId: absence?.id,
          reasonCode: 'OTHER',
          reasonText: 'Ремонт',
        }),
      });
      if (!response.ok) throw new Error(`Заміна аудиторії отримала ${response.status}: ${await response.text()}`);
    });

    await expect(row).toContainText('змінено лише аудиторію', LOAD);
    if (isMobile) await row.click();
    const card = page.getByRole('region', { name: 'Рішення щодо пари' });
    await expect(card.getByRole('alert')).toContainText('Скасуйте заміну аудиторії, щоб обрати рішення для пари.');
    await expect(page.getByRole('list', { name: 'Варіанти' })).toHaveCount(0);
    await card.getByRole('button', { name: 'Скасувати заміну аудиторії' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Скасувати рішення' }).click();
    await expect(page.getByRole('list', { name: 'Варіанти' })).toBeVisible(LOAD);
  });

  test('викладач додаткових пар відсутній: ні «Заміни», ні «Сьогодні» не кажуть, що все вирішено', async ({ page }) => {
    const date = '2026-11-12';
    await page.goto(`/admin/changes?date=${date}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Заміни' })).toBeVisible(LOAD);
    await page.evaluate(async (day) => {
      const call = async <T,>(path: string, body?: object): Promise<T> => {
        const init = body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined;
        const response = await fetch(`/api${path}`, init);
        if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
        return (await response.json()) as T;
      };
      const teacher = (await call<Array<{ id: string; shortName: string }>>('/public/teachers')).find((t) => t.shortName.startsWith('Алексєєнко'));
      const group = (await call<Array<{ id: string; code: string }>>('/public/groups')).find((g) => g.code === '1ЕА1');
      const sick = { teacherId: teacher?.id, dateFrom: day, dateTo: day, pairs: null, reasonCategory: 'SICK_LEAVE' };
      type Affected = { lesson: { id: string; pair: number; subgroup: number; discipline: { id: string }; group: { id: string } } };
      // дисципліна додаткових пар — з його власної: відсутність спершу лише «на пробу»
      const probe = await call<{ id: string }>('/admin/absences', sick);
      const own = await call<Affected[]>(`/admin/absences/${probe.id}/affected`);
      await fetch(`/api/admin/absences/${probe.id}`, { method: 'DELETE' });
      const extra = await call<{ id: string }>('/admin/changes', {
        kind: 'ADDITIONAL',
        date: day,
        pairFrom: 6,
        pairTo: 7,
        groupId: group?.id,
        newTeacherId: teacher?.id,
        newDisciplineId: own[0]?.lesson.discipline.id,
        reasonCode: 'OTHER',
        reasonText: 'Додаткова пара',
      });
      await call(`/admin/changes/${extra.id}/confirm`, {});
      const absence = await call<{ id: string }>('/admin/absences', sick);
      for (const { lesson } of own) {
        await call('/admin/changes', {
          kind: 'CANCEL',
          date: day,
          pairFrom: lesson.pair,
          groupId: lesson.group.id,
          subgroup: lesson.subgroup,
          originalLessonId: lesson.id,
          absenceId: absence.id,
          reasonCode: 'ABSENT',
        });
      }
    }, date);

    await expect(page.getByText('замінник відсутній, скасуйте зміну')).toBeVisible(LOAD);
    // дві власні пари скасовано, дві додаткові лишилися невирішеними
    const progress = page.getByRole('progressbar', { name: 'Вирішено пар' });
    await expect(progress).toHaveAttribute('aria-valuenow', '2');
    await expect(progress).toHaveAttribute('aria-valuemax', '4');
    await expect(page.getByRole('list', { name: 'Відсутні викладачі' })).toContainText('перевірте «Інші зміни»');
    await expect(page.getByText(/ус[іе] (пари )?вирішено/i)).toHaveCount(0);

    // перехід без перезавантаження: стан моків живе в памʼяті сторінки, а пункт меню веде на сьогоднішню дату
    await page.evaluate((day) => {
      history.pushState({}, '', `/admin?date=${day}`);
      dispatchEvent(new PopStateEvent('popstate'));
    }, date);
    await expect(page.getByText(/^Замінник відсутній: 1ЕА1, 6–7\s+пари\. Скасуйте цю зміну\.$/)).toBeVisible(LOAD);
    await expect(page.getByRole('link', { name: 'Усі заміни' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'До розпорядження' })).toHaveCount(0);
    await expect(page.getByText(/ус[іе] (пари )?вирішено/i)).toHaveCount(0);
  });
});
