import { expect, test, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

test.describe.configure({ timeout: 90_000 });

/** Чи перетинаються сповіщення й хоч одна кнопка нижнього ряду вікна. */
async function expectButtonsFree(page: Page, names: readonly string[]): Promise<void> {
  const toast = page.locator('[data-sonner-toast]').first();
  await expect(toast).toBeVisible();
  const dialog = page.locator('[role="dialog"], [role="alertdialog"]');
  await expect(dialog).toBeVisible();
  // сповіщення й вікно зʼявляються з рухом: чекаємо, доки стануть на місце
  await page.waitForTimeout(600);
  const card = await toast.boundingBox();
  for (const name of names) {
    const button = await dialog.getByRole('button', { name, exact: true }).boundingBox();
    if (!card || !button) throw new Error(`Не видно сповіщення чи кнопки «${name}»`);
    const apart =
      card.y + card.height <= button.y || card.y >= button.y + button.height || card.x + card.width <= button.x || card.x >= button.x + button.width;
    expect(apart, `${name}: ${JSON.stringify({ card, button })}`).toBe(true);
    expect(card.y).toBeGreaterThanOrEqual(0);
  }
}

test('сповіщення про пару не накриває кнопок діалогу «Додати пару»', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Гаряча клавіша й бічна панель — для десктопа');
  await loginWithMockRoles(page, 'ADMIN');
  // невисоке вікно: форма займає його майже все, і ряд її кнопок — біля самого низу
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto('/admin/timetable?q=4КІ2');
  await page.locator('[data-lesson-id]').first().click();
  await page.getByRole('button', { name: 'Закріпити' }).click();
  await expect(page.locator('[data-sonner-toast]')).toBeVisible();
  await page.keyboard.press('n');
  await expectButtonsFree(page, ['Скасувати', 'Додати пару']);
});

test('телефон: сповіщення «Додано відсутність» не накриває підтвердження її скасування', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Шторка знизу — лише на телефоні');
  await loginWithMockRoles(page, 'ADMIN');
  await page.clock.install({ time: new Date('2026-11-09T08:05:00Z') });
  await page.goto('/admin/changes');
  await page.getByRole('button', { name: 'Додати відсутність' }).first().click();
  const form = page.getByRole('dialog');
  await form.getByRole('combobox').first().click();
  await page.getByRole('option', { name: /Бурбела/ }).click();
  await form.getByRole('button', { name: /^(Додати|Зберегти)/ }).last().click();
  await expect(page.locator('[data-sonner-toast]')).toContainText('Додано відсутність');
  await page.getByRole('button', { name: /^Дії з відсутністю: Бурбела/ }).click();
  await page.getByRole('menuitem', { name: /на місці/ }).click();
  await expectButtonsFree(page, ['Скасувати відсутність']);
});
