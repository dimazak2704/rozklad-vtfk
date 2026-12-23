import { expect, test, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

test.describe.configure({ timeout: 90_000 });

/**
 * Рішення, яке вже в опублікованому розпорядженні: диспетчер змінює його з картки пари, нове рішення йде у виправлення
 * того самого розпорядження. Стан моків живе в памʼяті сторінки, тож між розділами — лише посиланнями.
 */

// понеділок 9 листопада 2026, 07:40 за Києвом: розпорядження на сьогодні ще чернетка
const NOW = new Date('2026-11-09T05:40:00Z');

async function goTo(page: Page, section: 'Заміни' | 'Розпорядження', isMobile: boolean) {
  if (isMobile) await page.getByRole('button', { name: 'Меню розділів' }).click();
  await page.getByRole('navigation', { name: 'Розділи панелі диспетчера' }).getByRole('link', { name: section, exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: section })).toBeVisible();
}

/** Рядок пари відсутнього: на вузькому екрані спершу відкриваємо самого відсутнього. */
async function openLesson(page: Page, row: RegExp) {
  const lesson = page.getByRole('button', { name: row });
  const absent = page.getByRole('button', { name: /^Крисак/ });
  await expect(lesson.or(absent).first()).toBeVisible({ timeout: 15_000 });
  if (!(await lesson.isVisible())) await absent.click();
  await lesson.click();
  return page.getByRole('region', { name: 'Рішення щодо пари' });
}

test('«Змінити рішення» після публікації: нове рішення йде у виправлення, а скасовану пару можна повернути', async ({ page, isMobile }) => {
  await loginWithMockRoles(page, 'DISPATCHER');
  await page.clock.setFixedTime(NOW);
  await page.goto('/admin/orders?date=2026-11-09');
  await page.getByRole('button', { name: /^Опублікувати №36/ }).click({ timeout: 30_000 });
  const publish = page.getByRole('dialog', { name: 'Опублікувати розпорядження?' });
  await publish.getByRole('button', { name: /^Опублікувати/ }).click();
  await expect(publish).toBeHidden({ timeout: 15_000 });

  await goTo(page, 'Заміни', isMobile);
  const card = await openLesson(page, /1КІ2/);
  await expect(card).toContainText('У розпорядженні');
  await card.getByRole('button', { name: 'Змінити рішення' }).click();

  const dialog = page.getByRole('dialog', { name: 'Змінити рішення' });
  await expect(dialog).toHaveAccessibleDescription(/^1КІ2, .*нове рішення піде у виправлення\.$/);
  // групу, дату й пару вже задано: лишається сказати, що змінюємо
  await expect(dialog.getByRole('combobox', { name: /Група/ })).toHaveCount(0);
  const own = dialog.getByRole('radio', { name: /Ін\.мова/ });
  await expect(own).toBeChecked({ timeout: 15_000 });
  await expect(own).toContainText('Можаровська');
  if (isMobile) {
    await dialog.getByRole('combobox', { name: 'Що змінити' }).click();
    await page.getByRole('option', { name: 'Пари не буде' }).click();
    await expect(page.getByRole('listbox')).toHaveCount(0);
  } else {
    await dialog.getByRole('radio', { name: 'Пари не буде' }).click();
  }
  await dialog.getByRole('button', { name: 'Зберегти зміну' }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  await expect(card).toContainText(/Піде у виправлення\. У розпорядженні поки що: .*Можаровська/);

  if (isMobile) {
    const sheet = page.getByRole('dialog', { name: /1КІ2/ });
    await sheet.getByRole('button', { name: 'Закрити' }).click();
    await expect(sheet).toBeHidden();
  }
  await goTo(page, 'Розпорядження', isMobile);
  await page.getByRole('button', { name: /^Опублікувати виправлення №36/ }).click({ timeout: 15_000 });
  const correct = page.getByRole('dialog', { name: 'Опублікувати виправлення?' });
  await correct.getByRole('button', { name: /^Опублікувати/ }).click();
  await expect(correct).toBeHidden({ timeout: 15_000 });

  await goTo(page, 'Заміни', isMobile);
  const after = await openLesson(page, /1КІ2/);
  await expect(after).toContainText(/До виправлення було: .*Можаровська/);
  await after.getByRole('button', { name: 'Повернути пару' }).click();
  const back = page.getByRole('dialog', { name: 'Повернути пару' });
  await expect(back.getByRole('button', { name: /^2 пара/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(back.getByRole('combobox', { name: /Дисципліна/ })).toHaveText(/Ін\.мова/);

  // нічого не введено — закривається одразу, фокус повертається на кнопку картки
  await page.keyboard.press('Escape');
  await expect(back).toBeHidden();
  await expect(after.getByRole('button', { name: 'Повернути пару' })).toBeFocused();
});
