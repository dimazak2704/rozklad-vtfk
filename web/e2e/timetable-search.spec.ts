import { expect, test } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

// Поле пошуку сітки веде набране, а не адреса: на слабкому компʼютері й під диктування адреса відстає від літер.
for (const { name, text, slowdown, pause } of [
  // кириличних клавіш Playwright не має: type вставляє такі літери текстом, як диктування чи екранна клавіатура
  { name: 'текст без подій клавіш', text: '4КІ2', slowdown: 4, pause: 100 },
  { name: 'клавіші на дуже повільному процесорі', text: '4ki2', slowdown: 6, pause: 60 },
]) {
  test(`пошук у сітці не губить літер: ${name}`, async ({ page, isMobile }) => {
    test.skip(isMobile, 'Сповільнення процесора перевіряємо на повній сітці');
    await loginWithMockRoles(page, 'ADMIN');
    await page.goto('/admin/timetable');
    await expect(page.getByRole('grid').first()).toBeVisible({ timeout: 30_000 });
    const field = page.getByRole('searchbox', { name: 'Пошук у сітці' });
    await field.click();

    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: slowdown });
    await page.keyboard.type(text, { delay: pause });
    await expect(field).toHaveValue(text);
    await expect.poll(() => new URL(page.url()).searchParams.get('q'), { timeout: 15_000 }).toBe(text);
    await expect(field).toHaveValue(text);
  });
}
