import { expect, test, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

// Спільна оболонка: пошук і команди, недоступні й неіснуючі сторінки, меню користувача.
// Dev-сервер компілює сторінки на льоту: перший запуск буває повільним
test.describe.configure({ timeout: 90_000 });

/** Понеділок, 9 листопада 2026, 10:05 за Києвом. */
const NOW = new Date('2026-11-09T08:05:00Z');

const PLACEHOLDER = 'Група, викладач, аудиторія або сторінка';

/** Кнопка, що відкриває пошук: поле в шапці на широкому екрані, іконка — вужче. */
function searchTrigger(page: Page, isMobile: boolean) {
  return isMobile ? page.getByRole('button', { name: 'Пошук розкладу' }) : page.getByRole('button', { name: /Група, викладач, аудиторія/ });
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(NOW);
});

test.describe('пошук і команди', () => {
  test('видима кнопка «Закрити пошук» закриває вікно й повертає фокус на кнопку пошуку', async ({ page, isMobile }) => {
    await page.goto('/changes');
    const trigger = searchTrigger(page, isMobile);
    await expect(trigger).toBeVisible({ timeout: 30_000 });
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: 'Пошук і команди' });
    await expect(dialog.getByPlaceholder(PLACEHOLDER)).toBeFocused();
    const close = dialog.getByRole('button', { name: 'Закрити пошук' });
    // кнопку видно без наведення і вона цілком у вікні — і на телефоні, де список займає весь екран
    await expect(close).toBeInViewport({ ratio: 1 });
    await close.click();
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test('пошук веде на розклад викладача; «Назад» повертає на сторінку, з якої шукали, «Вперед» — знову до нього', async ({ page, isMobile }) => {
    await page.goto('/changes');
    await searchTrigger(page, isMobile).click();
    await page.getByPlaceholder(PLACEHOLDER).fill('Кренцін');
    const teachers = page.getByRole('group', { name: 'Викладачі' });
    await teachers.getByRole('option', { name: /Кренцін/ }).click();
    await expect(page).toHaveURL(/\/t\//);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Кренцін');
    await page.goBack();
    await expect(page).toHaveURL(/\/changes$/);
    await expect(page.getByRole('dialog', { name: 'Пошук і команди' })).toBeHidden();
    await page.goForward();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Кренцін');
  });

  test('збій пошуку не видає за «нічого не знайшли»: пояснення й «Спробувати ще раз»', async ({ page, isMobile }) => {
    await page.goto('/changes?mockError=503&mockErrorPath=/public/search');
    await searchTrigger(page, isMobile).click();
    await page.getByPlaceholder(PLACEHOLDER).fill('Кренц');
    const dialog = page.getByRole('dialog', { name: 'Пошук і команди' });
    await expect(dialog.getByText('Пошук на сервері зараз недоступний.', { exact: false })).toBeVisible({ timeout: 15_000 });
    await expect(dialog.getByText(/Нічого не знайшли/)).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Спробувати ще раз' })).toBeVisible();
    // повний код групи відкривається й без пошуку на сервері
    await page.getByPlaceholder(PLACEHOLDER).fill('4КІ1');
    await dialog.getByRole('option', { name: /4КІ1/ }).first().click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/4КІ1\s*—\s*розклад групи/);
  });
});

test.describe('недоступні й неіснуючі сторінки', () => {
  test('викладач у панелі диспетчера: пояснення, шлях до свого розкладу і «Немає доступу» у вкладці', async ({ page }) => {
    await loginWithMockRoles(page, 'TEACHER');
    await page.goto('/admin/changes');
    await expect(page.getByRole('heading', { name: 'Цей розділ для диспетчерів' })).toBeVisible({ timeout: 30_000 });
    await expect(page).toHaveTitle('Немає доступу — Розклад ВТФК');
    await page.getByRole('link', { name: 'До мого розкладу' }).click();
    await expect(page).toHaveURL(/\/me$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Мій розклад');
  });

  test('неіснуюча сторінка панелі: «Знайти сторінку» відкриває пошук, і він веде до розділу панелі', async ({ page }) => {
    await loginWithMockRoles(page, 'DISPATCHER');
    await page.goto('/admin/oblik');
    await expect(page.getByRole('heading', { name: 'Такої сторінки немає' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Знайдіть потрібну сторінку пошуком.', { exact: false })).toBeVisible();
    await page.getByRole('button', { name: 'Знайти сторінку' }).click();
    await page.getByPlaceholder(PLACEHOLDER).fill('облік');
    await page.getByRole('option', { name: /Облік годин/ }).click();
    await expect(page).toHaveURL(/\/admin\/accounting$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Облік годин/);
  });
});

test.describe('меню користувача', () => {
  test('з кабінету є шлях до публічного розкладу на будь-якій ширині; «Назад» повертає в кабінет', async ({ page }) => {
    await loginWithMockRoles(page, 'TEACHER');
    await page.goto('/me/absences');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Мої відсутності', { timeout: 30_000 });
    const header = page.getByRole('navigation', { name: 'Кабінет викладача' }).getByRole('link', { name: 'Розклад коледжу' });
    await page.getByRole('button', { name: /^Обліковий запис/ }).click();
    const item = page.getByRole('menuitem', { name: 'Розклад коледжу' });
    await expect(page.getByRole('menu')).toBeVisible();
    if ((page.viewportSize()?.width ?? 0) >= 1024) {
      // від 1024 px посилання стоїть у шапці, і меню його не дублює
      await expect(item).toHaveCount(0);
      await page.keyboard.press('Escape');
      await header.click();
    } else {
      await item.click();
    }
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Знайти розклад');
    await page.goBack();
    await expect(page).toHaveURL(/\/me\/absences$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Мої відсутності');
  });
});
