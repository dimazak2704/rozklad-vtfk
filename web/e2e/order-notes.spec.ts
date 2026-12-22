import { expect, test, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

/**
 * На одну дату буває кілька документів: опубліковане розпорядження й чернетка його виправлення. Примітка, яку пишуть у
 * чернетку, лишається в ній, поки її не збережуть чи явно не приберуть, і ніколи не потрапляє в сусідній документ.
 * Стан моків живе в памʼяті сторінки, тож переходимо меню, а не `goto`.
 */
test.describe.configure({ timeout: 120_000 });

const NOTE = 'Практика у спортзалі';

async function openSection(page: Page, name: 'Заміни' | 'Розпорядження', isMobile: boolean): Promise<void> {
  if (isMobile) await page.getByRole('button', { name: 'Меню розділів' }).click();
  await page.getByRole('navigation', { name: 'Розділи панелі диспетчера' }).getByRole('link', { name: new RegExp(`^${name}`) }).click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
}

/** №36 опубліковано, після нього підтверджено ще одну заміну: на понеділок є документ і чернетка його виправлення. */
async function publishedWithCorrection(page: Page, isMobile: boolean): Promise<void> {
  await loginWithMockRoles(page, 'ADMIN');
  await page.clock.setFixedTime(new Date('2026-11-09T08:05:00Z'));
  await page.goto('/admin/orders?date=2026-11-09');
  await page.getByRole('button', { name: /^Опублікувати №36/ }).click({ timeout: 30_000 });
  const publish = page.getByRole('dialog', { name: 'Опублікувати розпорядження?' });
  await publish.getByRole('button', { name: /^Опублікувати/ }).click();
  await expect(publish).toBeHidden();

  await openSection(page, 'Заміни', isMobile);
  await page.getByRole('button', { name: /^Крисак Л\. В\./ }).first().click();
  await page.getByRole('button', { name: /3 пара\s*1М/ }).click();
  await page.getByRole('button', { name: 'Підтвердити за викладача' }).click();
  await expect(page.getByRole('region', { name: 'Рішення щодо пари' })).toContainText('Підтверджено');
  if (isMobile) await page.getByRole('dialog').getByRole('button', { name: 'Закрити' }).click();
  await openSection(page, 'Розпорядження', isMobile);
}

const documents = (page: Page) => page.getByRole('group', { name: 'Документи на цю дату' });
const lastNote = (page: Page) => page.getByRole('textbox', { name: /^Примітка \d+$/ }).last();

test('примітка у «Виправленні №36» переживає перехід до «Розпорядження №36» і назад, а зберігається лише у своєму документі', async ({ page, isMobile }) => {
  await publishedWithCorrection(page, isMobile);
  const correction = documents(page).getByRole('button', { name: /^Виправлення №36/ });
  const published = documents(page).getByRole('button', { name: /^Розпорядження №36/ });
  await expect(correction).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Додати примітку' }).click();
  await lastNote(page).fill(NOTE);

  await published.click();
  await expect(published).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('main').getByText(NOTE)).toHaveCount(0);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);

  await correction.click();
  await expect(correction).toHaveAttribute('aria-pressed', 'true');
  await expect(lastNote(page)).toHaveValue(NOTE);

  await page.getByRole('button', { name: 'Зберегти примітки' }).click();
  await expect(page.getByRole('button', { name: 'Зберегти примітки' })).toHaveCount(0);
  await published.click();
  await expect(published).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('main').getByText(NOTE)).toHaveCount(0);
  await correction.click();
  await expect(lastNote(page)).toHaveValue(NOTE);
});

test('із сусіднього документа «Назад» питає про незбережену примітку; «Залишитися» її не втрачає', async ({ page, isMobile }) => {
  await publishedWithCorrection(page, isMobile);
  await page.getByRole('button', { name: 'Додати примітку' }).click();
  await lastNote(page).fill(NOTE);
  await documents(page).getByRole('button', { name: /^Розпорядження №36/ }).click();
  await expect(page.getByRole('main').getByText(NOTE)).toHaveCount(0);

  await page.goBack();
  const ask = page.getByRole('alertdialog', { name: 'Піти без збереження?' });
  await expect(ask).toContainText('Виправлення №36');
  await ask.getByRole('button', { name: 'Залишитися' }).click();
  await expect(ask).toBeHidden();
  await documents(page).getByRole('button', { name: /^Виправлення №36/ }).click();
  await expect(lastNote(page)).toHaveValue(NOTE);
});
