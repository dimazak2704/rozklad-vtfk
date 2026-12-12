import { expect, test, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

const DEMO_NOW = new Date('2026-11-19T08:00:00Z');

// Dev-сервер компілює сторінки на льоту: перший запуск буває повільним
test.describe.configure({ timeout: 60_000 });

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe('«Питання» (моки, A-02)', () => {
  test('питання → фішки → таблиця з іменами; правка порогу перераховує; Excel завантажується', async ({ page }) => {
    await page.clock.setFixedTime(DEMO_NOW);
    await loginWithMockRoles(page, 'TEACHER');
    await page.goto('/me/ask');
    const field = page.getByRole('textbox', { name: 'Що хочете дізнатися?' });
    await field.fill('хто має більше 20 год пропусків у 4КІ1 за жовтень', { timeout: 30_000 });
    await page.getByRole('button', { name: 'Запитати' }).click();
    await expect(page).toHaveURL(/\/me\/ask\?q=/);

    const chips = page.getByRole('list', { name: 'Частини питання' });
    await expect(chips.getByRole('button', { name: 'Група: 4КІ1. Змінити' })).toBeVisible();
    const sentence = page.getByRole('heading', { level: 2, name: /— більше 20 год\./ });
    await expect(sentence).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await chips.getByRole('button', { name: 'Поріг: більше 20. Змінити' }).click();
    const editor = page.getByRole('dialog', { name: 'Поріг' });
    await editor.getByRole('spinbutton', { name: 'Значення, год' }).fill('10');
    await editor.getByRole('button', { name: 'Застосувати' }).click();
    await expect(page.getByRole('heading', { level: 2, name: /— більше 10 год\./ })).toBeVisible();

    // на телефоні файл іде в системне меню «Поділитися» (Web Share), подію завантаження ловимо лише на компʼютері
    if (test.info().project.name !== 'desktop') return;
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Завантажити Excel' }).click();
    expect((await download).suggestedFilename()).toMatch(/^Питання 4КІ1 .*\.xlsx$/);
  });
});
