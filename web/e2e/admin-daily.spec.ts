import { expect, test, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

/**
 * Щоденна робота диспетчера на мок-API: відсутність → кандидат → згода викладача → розпорядження → публікація.
 * Годинник зафіксовано на понеділок 09.11.2026, 07:40 за Києвом — на цей день припадає демо-ранок мок-даних.
 * Мок-сервер типово без Telegram-бота, як курсова: прохання йде в кабінет і листом. Тести з ботом вмикають його
 * (`rozklad.mockBot = on`). Відповіді викладачів не імітуються самі (rozklad.mockTelegram = manual): тест надсилає
 * відповідь так, як вона доходить у core, — POST /api/internal/changes/{id}/reply.
 */
test.describe.configure({ timeout: 120_000 });

const NOW = new Date('2026-11-09T05:40:00Z');
const DAY = '2026-11-09';

async function openAsDispatcher(page: Page, path: string, { bot = false }: { bot?: boolean } = {}): Promise<void> {
  await loginWithMockRoles(page, 'ADMIN');
  await page.addInitScript((withBot) => {
    window.sessionStorage.setItem('rozklad.mockTelegram', 'manual');
    if (withBot) window.sessionStorage.setItem('rozklad.mockBot', 'on');
  }, bot);
  await page.clock.setFixedTime(NOW);
  await page.goto(path);
}

/** Відповідь викладача — так, як вона доходить у core. */
async function replyAsTeacher(page: Page, groupCode: string, decision: 'CONFIRM' | 'DECLINE'): Promise<void> {
  await page.evaluate(
    async ({ date, groupCode: code, decision: answer }) => {
      const list = (await (await fetch(`/api/admin/changes?date=${date}&status=PENDING_CONFIRMATION`)).json()) as Array<{
        id: string;
        group: { code: string };
        new: { teacher: { id: string } | null };
      }>;
      const change = list.find((c) => c.group.code === code);
      if (!change?.new.teacher) throw new Error(`Немає заміни в очікуванні для ${code}`);
      const response = await fetch(`/api/internal/changes/${change.id}/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ teacherId: change.new.teacher.id, decision: answer }),
      });
      if (!response.ok) throw new Error(`Відповідь отримала ${response.status}`);
    },
    { date: DAY, groupCode, decision },
  );
}

/**
 * Нова відсутність Погосяна (пари 6 і 7 у групах 2ВЕ і 2ЕА1) і прохання найкращому кандидату на першу пару.
 * Повертає прізвище кандидата.
 */
async function requestBestCandidate(page: Page): Promise<string> {
  await expect(page.getByRole('heading', { level: 1, name: 'Заміни' })).toBeVisible({ timeout: 30_000 });

  // 1. Нова відсутність: Погосян на весь день (пари 6 і 7 у групах 2ВЕ і 2ЕА1)
  await page.getByRole('button', { name: 'Додати відсутність' }).first().click();
  const form = page.getByRole('dialog', { name: 'Нова відсутність' });
  await form.getByRole('combobox', { name: 'Викладач' }).click();
  await page.getByPlaceholder('Прізвище, напр. «кренц»').fill('погосян');
  await page.getByRole('option', { name: 'Погосян' }).click();
  await expect(form.getByText('Потрібні рішення для 2')).toBeVisible();
  await form.getByRole('button', { name: 'Додати відсутність' }).click();
  await expect(form).toBeHidden();
  await expect(page.getByRole('heading', { level: 3, name: 'Погосян' })).toBeVisible();

  // 2. Перша пара відсутнього вже відкрита — обираємо викладача іншої дисципліни групи; вибір ще нічого не надсилає
  const lesson = page.getByRole('button', { name: /2ВЕ/ }).filter({ hasText: 'Потрібне рішення' });
  await expect(lesson).toHaveAttribute('aria-current', 'true');
  // мок працює в режимі CONFIRM: дія над обраним варіантом надсилає викладачу прохання
  const options = page.getByRole('list', { name: 'Варіанти' });
  // інша дисципліна групи стоїть першою (сервер ставить її вище за обʼєднання, перестановку й скасування)
  const best = options.locator('button[aria-pressed]').first();
  const title = (await best.locator('span.text-pretty').textContent()) ?? '';
  const candidate = title.split(' — ')[1] ?? '';
  expect(candidate).not.toBe('');
  await best.click();
  await expect(lesson).toContainText('Потрібне рішення');
  await options.getByRole('button', { name: 'Надіслати прохання' }).click();
  return candidate;
}

test.describe('щоденна робота диспетчера', () => {
  test.skip(({ isMobile }) => isMobile, 'Панель диспетчера розрахована на планшет і більше');

  test('відсутність → найкращий кандидат → згода в кабінеті → рядок у розпорядженні → публікація №36', async ({ page }) => {
    await openAsDispatcher(page, '/admin/changes');
    const candidate = await requestBestCandidate(page);

    // 3. Заміна чекає відповіді в кабінеті викладача (прохання пішло й листом); нагадати можна
    const decision = page.getByRole('region', { name: 'Рішення щодо пари' });
    await expect(decision.getByText('Чекаємо відповіді в кабінеті', { exact: false })).toBeVisible();
    await expect(decision.getByText('Чекає відповіді')).toBeVisible();
    await expect(decision.getByRole('button', { name: 'Нагадати', exact: true })).toBeVisible();
    await expect(decision.getByText(/Telegram/)).toHaveCount(0);

    // 4. Викладач погоджується — картка оновлюється наживо, зʼявляється тост
    await replyAsTeacher(page, '2ВЕ', 'CONFIRM');
    await expect(page.getByText(`${candidate} підтвердив заміну`)).toBeVisible({ timeout: 15_000 });
    // і бейдж стану, і остання зупинка історії кажуть «Підтверджено»
    await expect(decision.getByText('Підтверджено', { exact: true }).first()).toBeVisible();

    // 5. Рядок уже в чернетці розпорядження (перехід без перезавантаження: стан мок-API живе в сторінці)
    await decision.getByRole('link', { name: 'Переглянути чернетку' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Розпорядження' })).toBeVisible();
    const sheet = page.getByRole('article', { name: /Розпорядження № ____.*чернетка/ });
    const row = sheet.getByRole('row').filter({ hasText: '2ВЕ' });
    // у розпорядженні — коротке імʼя, як друкує коледж («Мельник», а не «Мельник Н.М.»)
    await expect(row).toContainText(candidate.split(' ')[0] ?? candidate);
    // інша дисципліна групи друкується як взаємна заміна
    await expect(row).toContainText('Зв.зам.');

    // 6. Публікація: діалог показує номер, після публікації — №36 у документі й файли
    await page.getByRole('button', { name: 'Опублікувати №36' }).click();
    const confirm = page.getByRole('dialog', { name: 'Опублікувати розпорядження?' });
    await expect(confirm.getByText('№36', { exact: true })).toBeVisible();
    await confirm.getByRole('button', { name: 'Опублікувати №36' }).click();
    await expect(page.getByText('Розпорядження №36 опубліковано')).toBeVisible();
    await expect(page.getByRole('article', { name: /Розпорядження №36 на 9\sлистопада 2026/ })).toBeVisible();

    const download = page.waitForEvent('download');
    // PDF — видима кнопка, решта форматів — у «⋯»
    await expect(page.getByRole('button', { name: 'Завантажити PDF' })).toBeVisible();
    await page.getByRole('button', { name: 'Ще дії' }).click();
    await page.getByRole('menuitem', { name: 'Завантажити DOCX' }).click();
    expect((await download).suggestedFilename()).toBe('Розпорядження №36 від 09.11.2026.docx');
  });

  test('панель: пара без рішення веде просто до її варіантів', async ({ page }) => {
    await openAsDispatcher(page, '/admin');
    await expect(page.getByRole('heading', { level: 1, name: 'Сьогодні' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/Вирішено \d+ з \d+/)).toBeVisible();
    const pair = page.getByRole('link').filter({ hasText: 'Потрібне рішення' }).first();
    await pair.click();
    await expect(page).toHaveURL(/\/admin\/changes\?.*lesson=/);
    await expect(page.getByRole('list', { name: 'Варіанти' })).toBeVisible();
  });

  test('з ботом: прохання йде в Telegram, і диспетчер це бачить', async ({ page }) => {
    await openAsDispatcher(page, '/admin/changes', { bot: true });
    await requestBestCandidate(page);
    const decision = page.getByRole('region', { name: 'Рішення щодо пари' });
    // кандидат мок-даних або привʼязав чат (чекаємо в Telegram), або ні (прохання не дійшло) — канал названо прямо
    await expect(decision.getByText(/Чекаємо відповіді в Telegram|не підключив Telegram/)).toBeVisible();
  });

  test('без бота сторінки Telegram немає: ні в меню, ні за прямою адресою', async ({ page }) => {
    await openAsDispatcher(page, '/admin/telegram');
    await expect(page.getByRole('heading', { level: 1, name: 'Такої сторінки немає' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Сповіщення' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Telegram', exact: true })).toHaveCount(0);
  });

  test('Telegram: код привʼязки чату групи з посиланням і QR', async ({ page }) => {
    await openAsDispatcher(page, '/admin/telegram', { bot: true });
    await expect(page.getByRole('heading', { level: 1, name: 'Telegram' })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Код привʼязки' }).click();
    const dialog = page.getByRole('dialog', { name: 'Новий код привʼязки' });
    await dialog.getByRole('combobox', { name: 'Група' }).click();
    await page.getByPlaceholder('Код групи, напр. «4ki1»').fill('4ki1');
    await page.getByRole('option', { name: /4КІ1/ }).first().click();
    await dialog.getByRole('button', { name: 'Створити код' }).click();
    const result = page.getByRole('dialog', { name: 'Код готовий' });
    await expect(result.getByRole('link', { name: /t\.me\/scheduler_vtfk_bot\?startgroup=/ })).toBeVisible();
    await expect(result.locator('svg title', { hasText: 'QR-код' })).toBeAttached();
  });

  test('налаштування: помилка біля поля, межі числа тримає саме поле, збереження', async ({ page }) => {
    await openAsDispatcher(page, '/admin/settings');
    await expect(page.getByRole('heading', { level: 1, name: 'Налаштування' })).toBeVisible({ timeout: 30_000 });
    const position = page.getByRole('textbox', { name: 'Посада підписанта' });
    await position.fill('');
    await position.blur();
    await expect(page.getByText('Вкажіть посаду підписанта')).toBeVisible();
    await position.fill('Заступник директора з навчальної роботи');
    // поле числа не пропускає значення поза межами: 2 хв стає мінімальними 5
    const timeout = page.getByRole('spinbutton', { name: 'Скільки чекати відповіді' });
    await timeout.fill('2');
    await timeout.blur();
    await expect(timeout).toHaveValue('5');
    await timeout.fill('20');
    await timeout.blur();
    await page.getByRole('button', { name: 'Зберегти' }).click();
    await expect(page.getByText('Змінено налаштування')).toBeVisible();
    await expect(page.getByText('Є незбережені зміни')).toBeHidden();
  });
});

test('панель на телефоні: без горизонтальної прокрутки', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Перевірка вузького екрана');
  await openAsDispatcher(page, '/admin');
  await expect(page.getByRole('heading', { level: 1, name: 'Сьогодні' })).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(800);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
