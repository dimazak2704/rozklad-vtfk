import { expect, test, type Locator, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

// Dev-сервер компілює сторінки на льоту: перший запуск буває повільним
test.describe.configure({ timeout: 90_000 });

/** «Нова зміна» з «Обліку годин» і звичайна: що видно, куди веде помилка, чи досяжне все над екранною клавіатурою. */

// понеділок 9 листопада 2026, 10:05 за Києвом — день, на якому відтворено рев'ю
const NOW = new Date('2026-11-09T08:05:00Z');

async function openFromAccounting(page: Page): Promise<Locator> {
  await loginWithMockRoles(page, 'DISPATCHER');
  await page.clock.setFixedTime(NOW);
  await page.goto('/admin/accounting');
  await page.getByRole('link', { name: /^Додати 2 пари: 2КІ1, ТОЕ/ }).click({ timeout: 30_000 });
  const dialog = page.getByRole('dialog', { name: 'Нова зміна' });
  await expect(dialog).toBeVisible();
  // група й дисципліна — з рядка обліку; викладач — з навантаження (без нього зберегти не можна)
  await expect(dialog.getByRole('combobox', { name: /Група/ })).toHaveText(/2КІ1/);
  await expect(dialog.getByRole('combobox', { name: /Дисципліна/ })).toHaveText(/ТОЕ/, { timeout: 15_000 });
  await expect(dialog.getByRole('combobox', { name: /Викладач/ })).not.toHaveText(/Оберіть/, { timeout: 15_000 });
  return dialog;
}

const submit = (dialog: Locator) => dialog.getByRole('button', { name: /^Додати (пару|\d+\sпари?)$/ });

test('з «Обліку годин»: коротко, скільки пар бракує; пояснення — за запитом; зайняті пари позначені', async ({ page }) => {
  const dialog = await openFromAccounting(page);
  const note = dialog.getByRole('note');
  await expect(note).toHaveText(/^Бракує 2\sпар\. На різні дні додайте їх окремо\.$/);
  // це й опис вікна для читача екрана
  await expect(dialog).toHaveAccessibleDescription(/^Бракує 2\sпар/);
  await expect(dialog.getByText(/Зміна без відсутності/)).toHaveCount(0);
  // підказка й вибір виду — одразу під заголовком, без прокрутки
  await expect(note).toBeInViewport({ ratio: 1 });

  const more = dialog.getByText('Як це працює');
  await expect(dialog.getByText(/Одна зміна — одна пара або кілька пар підряд/)).toBeHidden();
  await more.click();
  await expect(dialog.getByText(/Одна зміна — одна пара або кілька пар підряд/)).toBeVisible();

  // пари, які в групи вже є, позначені ще до збереження
  await expect(dialog.getByRole('button', { name: /^5 пара.*у групи вже/ })).toBeVisible();
});

test('бракує 2 пар: після першої форма лишається з тим самим, після другої закривається, а обидві пари — у «Інших змінах»', async ({ page }) => {
  const dialog = await openFromAccounting(page);
  await dialog.getByRole('button', { name: /^1 пара/ }).click();
  await submit(dialog).click();

  await expect(dialog.getByRole('note')).toHaveText(/^Додано 1\sпару\. Бракує ще 1\sпари: оберіть день і пару\.$/, { timeout: 15_000 });
  await expect(dialog.getByRole('combobox', { name: /Група/ })).toHaveText(/2КІ1/);
  await expect(dialog.getByRole('combobox', { name: /Дисципліна/ })).toHaveText(/ТОЕ/);
  await expect(dialog.getByRole('button', { name: /^1 пара/ })).toHaveAttribute('aria-pressed', 'false');
  // збережене не скасовується — кнопка вже не «Скасувати»
  await expect(dialog.getByRole('button', { name: 'Скасувати' })).toHaveCount(0);

  await expect(dialog.getByRole('combobox', { name: /Викладач/ })).not.toHaveText(/Оберіть/, { timeout: 15_000 });
  await dialog.getByRole('button', { name: /^2 пара/ }).click();
  await submit(dialog).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });

  const others = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Інші зміни' }) });
  await expect(others.getByText(/^2КІ1 · 1\sпара$/)).toBeVisible({ timeout: 15_000 });
  await expect(others.getByText(/^2КІ1 · 2\sпара$/)).toBeVisible();
});

test('звичайний вхід: довідка лише до вибраного виду, і вона змінюється разом із видом', async ({ page, isMobile }) => {
  await loginWithMockRoles(page, 'DISPATCHER');
  await page.clock.setFixedTime(NOW);
  await page.goto('/admin/changes');
  await expect(page.getByRole('heading', { level: 1, name: 'Заміни' })).toBeVisible({ timeout: 30_000 });
  if (isMobile) {
    await page.getByRole('button', { name: 'Ще дії' }).click();
    await page.getByRole('menuitem', { name: 'Нова зміна' }).click();
  } else {
    // з клавіатури: Safari не ставить фокус на кнопку від кліку, тож повернення фокуса перевіряємо так
    await page.getByRole('button', { name: 'Нова зміна' }).focus();
    await page.keyboard.press('Enter');
  }
  const dialog = page.getByRole('dialog', { name: 'Нова зміна' });
  // фокус — на виді зміни, з якого форма починається
  if (!isMobile) await expect(dialog.getByRole('radio', { name: 'Додаткова пара' })).toBeFocused();
  await expect(dialog).toHaveAccessibleDescription(/^Відпрацювання чи пара понад розклад/);
  await expect(dialog.getByText('Як це працює')).toHaveCount(0);

  if (isMobile) {
    await dialog.getByRole('combobox', { name: 'Що змінити' }).click();
    await page.getByRole('option', { name: 'Інший викладач' }).click();
    // список вибору ще згортається — Esc у цей момент закрив би його, а не вікно
    await expect(page.getByRole('listbox')).toHaveCount(0);
  } else {
    await dialog.getByRole('radio', { name: 'Інший викладач' }).click();
  }
  await expect(dialog).toHaveAccessibleDescription(/^Пару групи веде інший викладач.*додайте відсутність/);

  // нічого не введено — закривається одразу, фокус повертається туди, звідки відкрили
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  if (!isMobile) await expect(page.getByRole('button', { name: 'Нова зміна' })).toBeFocused();
});

test('введене не губиться мовчки: Esc і «Скасувати» питають, «Повернутися до форми» лишає вибір', async ({ page }) => {
  const dialog = await openFromAccounting(page);
  const pair = dialog.getByRole('button', { name: /^3 пара/ });
  await pair.click();
  await page.keyboard.press('Escape');
  const ask = page.getByRole('alertdialog', { name: 'Закрити без збереження?' });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Повернутися до форми' }).click();
  await expect(ask).toBeHidden();
  await expect(dialog).toBeVisible();
  await expect(pair).toHaveAttribute('aria-pressed', 'true');

  await dialog.getByRole('button', { name: 'Скасувати' }).click();
  await ask.getByRole('button', { name: 'Закрити' }).click();
  await expect(dialog).toBeHidden();
  // заготовка з обліку з адреси прибрана: оновлення сторінки не відкриє форму знову
  await expect(page).not.toHaveURL(/suggest=/);
});

/**
 * Екранна клавіатура зменшує видиму частину сторінки: імітуємо її низьким вікном (телефон 390 і 320 px з
 * клавіатурою — приблизно 470 і 330 px заввишки). Активне поле, помилка й головна дія мають лишатися видимими.
 */
for (const { width, height } of [
  { width: 390, height: 470 },
  { width: 320, height: 330 },
]) {
  test(`${width} px з клавіатурою: помилка, активне поле й «Додати пару» досяжні`, async ({ page, isMobile }) => {
    test.skip(!isMobile, 'шторка знизу й екранна клавіатура — лише на телефоні');
    await page.setViewportSize({ width, height });
    const dialog = await openFromAccounting(page);
    const action = submit(dialog);
    await expect(action).toBeInViewport({ ratio: 1 });

    // пару не обрано: помилку видно над підвалом, фокус — на номерах пар
    await action.click();
    await expect(dialog.getByText('Оберіть пару', { exact: true })).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole('button', { name: /^1 пара/ })).toBeFocused();
    await expect(action).toBeInViewport({ ratio: 1 });

    // текстове поле внизу форми: видно саме поле і кнопку під ним
    const note = dialog.getByRole('textbox', { name: /Примітка/ });
    await note.focus();
    await note.fill('Відпрацювання');
    await expect(note).toBeInViewport({ ratio: 1 });
    await expect(action).toBeInViewport({ ratio: 1 });

    // відмова сервера (у групи на 5 парі вже є заняття) внизу форми — прокручена у видиму частину
    await dialog.getByRole('button', { name: /^5 пара/ }).click();
    await action.click();
    const refusal = dialog.getByRole('alert');
    await expect(refusal).toContainText(/Група \S+ уже має 5\sпару/, { timeout: 15_000 });
    await expect(refusal).toBeInViewport();
    await expect(action).toBeInViewport({ ratio: 1 });
  });
}
