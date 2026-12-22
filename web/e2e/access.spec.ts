import { expect, test } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

// Dev-сервер компілює сторінки на льоту: перший запуск буває повільним
test.describe.configure({ timeout: 60_000 });

test.describe('Доступи (моки)', () => {
  test.beforeEach(async ({ page, isMobile }) => {
    await loginWithMockRoles(page, 'ADMIN');
    await page.goto('/admin/access');
    await expect(page.getByRole('heading', { level: 1, name: 'Доступи' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole(isMobile ? 'button' : 'rowheader', { name: /^Диспетчер Розкладу/ })).toBeVisible();
  });

  test('пункт меню веде на сторінку, список з ролями й станами', async ({ page, isMobile }) => {
    // на телефоні бічної панелі немає — розділи адмінки в меню
    if (!isMobile) await expect(page.getByRole('link', { name: 'Доступи' }).first()).toBeVisible();
    await expect(page.getByRole(isMobile ? 'list' : 'table', { name: 'Хто може увійти' }).getByText('Відкликано')).toBeVisible();
  });

  test('надати доступ викладачеві: посилання для пароля одразу після надання', async ({ page, isMobile }) => {
    await page.getByRole('button', { name: 'Надати доступ' }).click();
    const dialog = page.getByRole('dialog', { name: 'Надати доступ' });
    await dialog.getByRole('combobox', { name: /Викладач/ }).click();
    await page.keyboard.type('Колесник');
    await page.getByRole('option', { name: /Колесник/ }).first().click();
    await dialog.getByRole('textbox', { name: /E-mail/ }).fill('kolesnyk@vtc.vn.ua');
    await dialog.getByRole('button', { name: 'Надати доступ' }).click();
    await expect(dialog).toBeHidden();

    // посилання для пароля зʼявляється одразу: шукати його в меню рядка не треба
    const link = page.getByRole('dialog', { name: 'Доступ надано' });
    await expect(link.getByRole('textbox', { name: 'Посилання для пароля' })).toHaveValue(/\/password\/demo-password-\d+$/);
    await expect(link.getByRole('link', { name: 'Написати листа' })).toHaveAttribute('href', /^mailto:kolesnyk@vtc\.vn\.ua\?/);
    const url = await link.getByRole('textbox', { name: 'Посилання для пароля' }).inputValue();
    await link.getByRole('button', { name: 'Готово' }).click();
    await expect(page.getByRole(isMobile ? 'button' : 'row', { name: /kolesnyk@vtc\.vn\.ua/ })).toBeVisible();

    // людина відкриває посилання: задає пароль для входу за e-mail. Перехід усередині SPA — моки живуть у пам'яті сторінки
    await page.evaluate((path) => {
      window.history.pushState({}, '', path);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }, new URL(url).pathname);
    await expect(page.getByRole('heading', { level: 1, name: 'Новий пароль' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: /^Логін/ })).toHaveCount(0);
    await page.getByLabel(/^Пароль/).fill('Long-enough-pass-1');
    await page.getByLabel(/Повторіть пароль/).fill('Long-enough-pass-1');
    await page.getByRole('button', { name: 'Зберегти пароль' }).click();
    await expect(page.getByRole('status')).toContainText('Входьте за e-mail kolesnyk@vtc.vn.ua');
  });

  test('відкликати доступ: підтвердження пояснює наслідки', async ({ page, isMobile }) => {
    const row = isMobile ? page.getByRole('listitem').filter({ hasText: 'nepyivoda' }) : page.getByRole('row', { name: /nepyivoda/ });
    if (!isMobile) await row.hover();
    await row.getByRole('button', { name: /Дії/ }).click();
    await page.getByRole('menuitem', { name: 'Відкликати доступ' }).click();
    const confirm = page.getByRole('alertdialog');
    await expect(confirm).toContainText('коли працівник іде з коледжу');
    await confirm.getByRole('button', { name: 'Відкликати доступ' }).click();
    await expect(row.getByText('Відкликано')).toBeVisible();
  });
});
