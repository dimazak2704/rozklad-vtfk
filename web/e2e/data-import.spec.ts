import { expect, test, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

// Розбір і застосування в мок-API просуваються опитуванням (~1,2 с на крок)
test.describe.configure({ timeout: 90_000 });

/** Одруківки з таблиці розкладу (DOMAIN §10) і кандидат, з яким їх зіставляємо. */
const TYPOS: ReadonlyArray<readonly [raw: string, target: string]> = [
  ['Граболінська', 'Гарболінська'],
  ['Герасменко', 'Герасименко'],
  ['Інфом.', 'Інф.'],
  ['Вс.спц.', 'Вст.спц.'],
];

async function openImport(page: Page): Promise<void> {
  await loginWithMockRoles(page, 'ADMIN');
  await page.goto('/admin/import');
  await expect(page.getByRole('heading', { level: 1, name: 'Імпорт' })).toBeVisible({ timeout: 30_000 });
}

test.describe('імпорт', () => {
  test('a compact failure in the list keeps its full explanation in the job', async ({ page, isMobile }) => {
    await openImport(page);
    const file = page.getByText('навчальний-план-КІ.pdf', { exact: true }).filter({ visible: true }).first();
    await expect(file).toBeVisible();
    if (!isMobile) {
      const preview = page.getByTitle(/^Денний бюджет ШІ/);
      await preview.hover();
      await expect(preview).toHaveAttribute('title', /збільште бюджет у налаштуваннях\.$/);
    }
    await file.click();
    const review = page.getByRole('region', { name: 'Застосування імпорту' });
    const message = review.getByText(/^Денний бюджет ШІ.*збільште бюджет у налаштуваннях\.$/);
    await expect(message).toBeVisible();
    await expect(page.getByRole('heading', { name: 'навчальний-план-КІ.pdf' })).toBeVisible();

    // на вузькому екрані кнопка переходить під текст, а не стискає його в стовпчик з одного слова
    const retry = review.getByRole('link', { name: 'Завантажити файл ще раз' });
    const [text, button, panel] = await Promise.all([message.boundingBox(), retry.boundingBox(), review.boundingBox()]);
    if (!text || !button || !panel) throw new Error('панель застосування не відмалювалась');
    if (isMobile) {
      expect(button.y).toBeGreaterThanOrEqual(text.y + text.height);
      expect(text.width).toBeGreaterThan(panel.width / 2);
    }
  });

  test('завдання з помилкою відкривається з клавіатури, а «Усі імпорти» повертає фокус на нього', async ({ page }) => {
    await openImport(page);
    const name = 'навчальний-план-КІ.pdf';
    // на ноутбуці назва — посилання в рядку таблиці, на телефоні — кнопка-рядок списку
    const job = page.getByRole('link', { name, exact: true }).or(page.getByRole('button', { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) }));
    await expect(job).toBeVisible();

    // лише Tab: до завдання доходимо так само, як людина без миші
    for (let step = 0; step < 60 && !(await job.evaluate((node) => node === document.activeElement)); step++) {
      await page.keyboard.press('Tab');
    }
    await expect(job).toBeFocused();
    await page.keyboard.press('Enter');

    await expect(page).toHaveURL(/[?&]job=/);
    await expect(page.getByRole('heading', { level: 2, name })).toBeVisible();
    const review = page.getByRole('region', { name: 'Застосування імпорту' });
    await expect(review.getByText(/^Денний бюджет ШІ.*збільште бюджет у налаштуваннях\.$/)).toBeVisible();

    await page.getByRole('link', { name: /Усі імпорти/ }).focus();
    await page.keyboard.press('Enter');
    await expect(page).not.toHaveURL(/[?&]job=/);
    await expect(job).toBeFocused();
  });

  test('довга назва файла переноситься, а стан завдань лишається в кадрі', async ({ page }) => {
    await openImport(page);
    const name = 'розклад занять коледжу на перший семестр 2026-2027 навчального року — остаточна редакція після погодження.xlsx';
    await page.locator('input[type=file]').first().setInputFiles({ name, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from('PK') });
    await page.getByRole('button', { name: 'Завантажити й розібрати' }).click();
    await expect(page.getByRole('heading', { level: 2, name })).toBeVisible({ timeout: 15_000 });
    await page.getByRole('link', { name: /Усі імпорти/ }).click();
    const job = page.getByRole('link', { name, exact: true }).or(page.getByRole('button', { name: new RegExp(`^${name.slice(0, 40)}`) }));
    await expect(job).toBeVisible();
    // ні сторінка, ні рамка таблиці не гортаються вбік
    const wider = await job.evaluate((node) => {
      const sizes: number[] = [];
      for (let at: Element | null = node; at; at = at.parentElement) sizes.push(at.scrollWidth - at.clientWidth);
      return Math.max(...sizes.filter((extra) => extra > 1), 0);
    });
    expect(wider).toBe(0);
  });

  test('таблиця розкладу: файл → розбір → рішення щодо одруківок → застосування', async ({ page }) => {
    await openImport(page);
    await expect(page.getByRole('region', { name: 'Витрати ШІ сьогодні' })).toBeVisible();

    await page.locator('input[type="file"]').setInputFiles({
      name: 'Розклад 2025-2026 (ІІ).xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: Buffer.from('PK test workbook'),
    });
    await expect(page.getByText('Таблиця Excel — схоже на розклад занять')).toBeVisible();
    await page.getByRole('button', { name: 'Завантажити й розібрати' }).click();

    await expect(page.getByRole('heading', { level: 2, name: 'Розклад 2025-2026 (ІІ).xlsx' })).toBeVisible();
    await expect(page).toHaveURL(/job=/);
    const applyPanel = page.getByRole('region', { name: 'Застосування імпорту' });
    // завдання відкривається на вкладці «Рішення», тож панель лише коротко каже, що робити
    await expect(applyPanel).toContainText('Застосувати можна, коли виправите позначене нижче.', { timeout: 30_000 });

    // звіт показує й автоматично виправлений код групи
    await page.getByRole('tab', { name: /Звіт/ }).click();
    await page.getByRole('searchbox', { name: 'Пошук у звіті' }).fill('ІКІ1');
    await expect(page.getByRole('rowheader', { name: 'ІКІ1' })).toBeVisible();

    await page.getByRole('tab', { name: /Рішення/ }).click();
    for (const [, target] of TYPOS) {
      await page.getByRole('button', { name: `Так, це «${target}»` }).click();
    }
    const truncated = page.getByRole('listitem').filter({ hasText: '«Вс.»' });
    // у «Вс.» є схожі записи, тож «Створити» — у «⋯» рядка
    await truncated.getByRole('button', { name: 'Дії: «Вс.»' }).click();
    await page.getByRole('menuitem', { name: 'Створити дисципліну' }).click();
    await page.getByRole('button', { name: 'Зберегти рішення' }).click();
    await expect(applyPanel).toContainText('Готово до застосування');

    await applyPanel.getByRole('button', { name: 'Застосувати' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Застосувати' }).click();
    await expect(page.getByRole('region', { name: 'Результат імпорту' })).toContainText('Імпорт застосовано', { timeout: 30_000 });
    // «Так, це …» запамʼятовує написання: чотири одруківки — чотири псевдоніми, «Вс.» — новий запис;
    // core рахує і те, і те як нові записи каталогу, а версію — окремим рядком
    const result = page.getByRole('region', { name: 'Результат імпорту' });
    await expect(result).toContainText('Каталог: 5 нових записів.');
    // між числом і словом — нерозривний пробіл (countLabel), тому \s, а не пробіл
    await expect(result).toContainText(/Версія розкладу «.+»:\s\d+\sзанять\./);

    // написання з таблиці тепер — псевдонім у каталозі
    // переходимо посиланням, а не goto: перезавантаження сторінки скинуло б стан моків
    await page.getByRole('link', { name: 'Перевірити викладачів' }).click();
    await page.getByRole('searchbox', { name: 'Пошук викладача' }).fill('Грабол');
    // ім'я — основна дія рядка: на ноутбуці кнопка в заголовку рядка таблиці, на телефоні — кнопка-рядок списку
    await expect(page.getByRole('button', { name: /^Гарболінська/ })).toBeVisible({ timeout: 30_000 });
  });

  test('фото розпорядження: розпізнані рядки й примітки на аркуші', async ({ page }) => {
    await openImport(page);
    // на ноутбуці завдання — рядки таблиці, на телефоні — кнопки-рядки з назвою файла
    await page.getByRole('rowheader', { name: /розпорядження-35\.jpg/ }).or(page.getByRole('button', { name: /^розпорядження-35\.jpg/ })).click();
    await page.getByRole('tab', { name: 'Чернетка' }).click();
    const sheet = page.getByRole('article', { name: 'Розпізнане РОЗПОРЯДЖЕННЯ №35' });
    await expect(sheet).toContainText('ПОНЕДІЛОК - ЗНАМЕННИК');
    await expect(sheet.getByRole('rowheader', { name: '4КІ1' })).toBeVisible();
    await expect(sheet).toContainText('Групи 4КІ з 01.09.26р. по 31.10.26 навчаються – дистанційно.');

    // рядки прокручуються у своїй рамці, а не розтягують сторінку
    await page.getByRole('button', { name: 'Виправити рядки' }).click();
    await expect(page.getByRole('region', { name: 'Звірка рядків розпорядження' })).toBeVisible();
    // відʼємне число — місце під смугу прокрутки (scrollbar-gutter), коли система показує її завжди: з мишею чи у Windows
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });
});
