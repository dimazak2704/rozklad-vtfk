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

test('settings keep edits when navigating sections and reset both sections together', async ({ page, isMobile }) => {
  await loginWithMockRoles(page, 'ADMIN');
  await page.goto('/admin/settings');
  const nav = page.getByRole('navigation', { name: 'Розділи налаштувань' });
  const openSection = async (name: string) => {
    if (isMobile) {
      await nav.getByRole('combobox').click();
      await page.getByRole('option', { name, exact: true }).click();
    } else {
      await nav.getByRole('link', { name, exact: true }).click();
    }
    await expect(page.getByRole('heading', { name, level: 2, exact: true })).toBeInViewport();
  };
  await openSection('Розпорядження');
  const position = page.getByRole('textbox', { name: 'Посада підписанта' });
  const previousPosition = await position.inputValue();
  await position.fill('Виконувач обов’язків директора');
  await openSection('Публічний сайт');
  const college = page.getByRole('textbox', { name: 'Назва коледжу' });
  const previousName = await college.inputValue();
  await college.fill('Назва для перевірки');
  await expect(position).toHaveValue('Виконувач обов’язків директора');
  await expect(page.getByRole('button', { name: 'Зберегти' })).toBeInViewport();
  await page.getByRole('button', { name: 'Скасувати зміни' }).click();
  await expect(position).toHaveValue(previousPosition);
  await expect(college).toHaveValue(previousName);
  await expect(page.getByText('Є незбережені зміни')).toBeHidden();
});

test('orders archive keeps the query and draft notes across switches', async ({ page }) => {
  await loginWithMockRoles(page, 'DISPATCHER');
  await page.clock.setFixedTime(NOW);
  await page.goto('/admin/orders?date=2026-11-09');
  const archive = page.getByRole('radio', { name: 'Архів' });
  const documentTab = page.getByRole('radio', { name: 'Документ' });
  const search = page.getByPlaceholder('Номер, група, прізвище чи дисципліна');
  await page.getByRole('button', { name: 'Додати примітку' }).click();
  const note = page.getByRole('textbox', { name: 'Примітка 1' });
  await note.fill('Практика у спортзалі');
  await archive.click();
  await expect(page.getByRole('button', { name: /Опублікувати/ })).toHaveCount(0);
  await search.fill('35');
  await documentTab.click();
  await expect(note).toHaveValue('Практика у спортзалі');
  await archive.click();
  await expect(search).toHaveValue('35');
  // документ з архіву примітки не чіпає: вони чекають у своєму документі, тож і питати немає про що
  await page.locator('#archive').getByText('№35', { exact: true }).first().click({ timeout: 10_000 });
  await expect(documentTab).toBeChecked();
  await expect(page.getByText(/Документ з архіву/)).toBeVisible();
  await expect(note).toHaveCount(0);
  await expect(page.getByText('Там є незбережені примітки.')).toBeVisible();
  await page.goBack();
  await expect(archive).toBeChecked();
  await expect(search).toHaveValue('35');
  await documentTab.click();
  await page.getByRole('button', { name: /^До понеділка/ }).click();
  await expect(note).toHaveValue('Практика у спортзалі');
});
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
    await expect(page.getByText(`Заміну підтверджено: ${candidate}`)).toBeVisible({ timeout: 15_000 });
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
    const system = page.getByRole('button', { name: 'Система', exact: true });
    await expect(system).toHaveAttribute('aria-expanded', 'false');
    await system.click();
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

/** 10:05 за Києвом: 1М (3 пара) чекає відповіді вже 20 хв після строку, 3Ф (4 пара) Крисак — без рішення. */
const MID_MORNING = new Date('2026-11-09T08:05:00Z');

/** Варіанти пари: бічна колонка на широкому екрані, шторка з назвою пари на телефоні. */
function decisionArea(page: Page, isMobile: boolean) {
  return isMobile ? page.getByRole('dialog', { name: '3Ф (1 п/г), 4 пара' }) : page.getByRole('complementary', { name: 'Рішення' });
}

test.describe('заміни о 10:05: Крисак → 3Ф → 4 пара', () => {
  test.beforeEach(async ({ page }) => {
    await loginWithMockRoles(page, 'DISPATCHER');
    await page.addInitScript(() => window.sessionStorage.setItem('rozklad.mockTelegram', 'manual'));
    await page.clock.setFixedTime(MID_MORNING);
  });

  test('обʼєднання: дія окремо від «хто й де», обґрунтування — за «Чому цей варіант», з клавіатури', async ({ page, isMobile }) => {
    await page.goto(`/admin/changes?date=${DAY}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Заміни' })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: /^Крисак Л\. В\./ }).first().click();
    await page.getByRole('button', { name: /3Ф/ }).filter({ hasText: 'Потрібне рішення' }).click();
    const area = decisionArea(page, isMobile);
    const list = area.getByRole('list', { name: 'Варіанти' });
    const best = list.getByRole('button', { pressed: true });
    await expect(best).toHaveAccessibleName(/^Найкращий варіант Обʼєднати підгрупи Харченко О\.\s?А\.\s*· ауд\. 16$/, { timeout: 15_000 });
    // прізвище — один раз: ні в назві, ні реченням сервера в рядку
    await expect(best.getByText('Харченко', { exact: false })).toHaveCount(1);
    const reason = list.getByText(/уже веде Ін\.мова для 2 підгрупи — візьме обидві/);
    await expect(reason).toBeHidden();

    // Tab з обраного рядка — «Чому цей варіант», Enter відкриває обґрунтування; фокус видно
    await best.focus();
    await page.keyboard.press('Tab');
    const why = list.getByText('Чому цей варіант');
    await expect(why).toBeFocused();
    expect(await why.evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe('none');
    await page.keyboard.press('Enter');
    await expect(reason).toBeVisible();
    // розклад дня, причина в розпорядженні й єдина дія лишаються
    await expect(list.getByRole('button', { name: 'Розклад дня' })).toBeVisible();
    await expect(list.getByText(/^Причина:/)).toBeVisible();
    await expect(list.getByRole('button', { name: 'Надіслати прохання' })).toHaveCount(1);
    await expect(area.getByText('Теж підходить')).toBeVisible();
  });

  test('«Сьогодні»: прострочене прохання — один рядок без дубля загальним сповіщенням', async ({ page }) => {
    await page.goto(`/admin?date=${DAY}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Сьогодні' })).toBeVisible({ timeout: 30_000 });
    const overdue = page.getByRole('link').filter({ hasText: /Чекає відповіді · прострочено/ });
    await expect(overdue).toHaveCount(1);
    await expect(overdue).toContainText('1М');
    await expect(page.getByText(/довше встановленого часу|понад строк/)).toHaveCount(0);
    // інші сповіщення лишаються
    await expect(page.getByRole('list', { name: 'Інші повідомлення' })).toContainText('Не опубліковано');
  });
});

test('повільний сервер і три пари поспіль: дія й причина — для останньої обраної пари', async ({ page, isMobile }) => {
  test.skip(isMobile, 'На телефоні пару обирають у шторці по одній');
  await loginWithMockRoles(page, 'DISPATCHER');
  await page.addInitScript(() => window.sessionStorage.setItem('rozklad.mockTelegram', 'manual'));
  await page.clock.setFixedTime(MID_MORNING);
  // кожна відповідь мок-API — за 1,5 с
  await page.goto(`/admin/changes?date=${DAY}&mockDelay=1500`);
  await expect(page.getByRole('heading', { level: 1, name: 'Заміни' })).toBeVisible({ timeout: 30_000 });
  const lessons = page.locator('main');
  await page.getByRole('button', { name: /^Масловата Д\. Р\./ }).first().click();
  await lessons.getByRole('button', { name: /2Ф/ }).filter({ hasText: 'Потрібне рішення' }).click({ timeout: 30_000 });
  await lessons.getByRole('button', { name: /2ОБ/ }).filter({ hasText: 'Потрібне рішення' }).click();
  // інший відсутній: на широкому екрані обирається його перша пара без рішення — 3Ф
  await page.getByRole('button', { name: /^Крисак Л\. В\./ }).first().click();

  const area = page.getByRole('complementary', { name: 'Рішення' });
  // шапка — одразу про останню пару; поки варіанти їдуть, кнопок жодної пари немає
  await expect(area.getByRole('heading', { name: 'Варіанти для 3Ф (1 п/г), 4 пара' })).toBeVisible();
  await expect(area.getByText('Підбираємо варіанти…')).toBeAttached();
  await expect(area.getByRole('button', { name: 'Надіслати прохання' })).toHaveCount(0);

  const best = area.getByRole('list', { name: 'Варіанти' }).getByRole('button', { pressed: true });
  await expect(best).toContainText('Обʼєднати підгрупи', { timeout: 15_000 });
  // попередні відповіді вже прийшли й нічого не підмінили
  await page.waitForTimeout(1_600);
  await expect(area.getByRole('heading', { name: 'Варіанти для 3Ф (1 п/г), 4 пара' })).toBeVisible();
  await expect(best).toContainText(/Харченко О\.\s?А\./);
  await area.getByRole('button', { name: 'Надіслати прохання' }).click();
  await expect(page.getByText(/^Запропоновано Харченко О\.\s?А\. на обидві підгрупи — 3Ф, 4\sпара$/)).toBeVisible({ timeout: 15_000 });
});
