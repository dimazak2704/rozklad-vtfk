import { expect, type Locator, type Page } from '@playwright/test';
import { mockId } from '../../src/mocks/ids';
import type { ResponsivePage } from './model';

/** Демо-завдання імпорту з моку (src/mocks/handlers/import.ts, seedJobs). */
const importJob = (key: string) => `/admin/import?job=${mockId('import-job', key)}`;

/** Вкладка «Чернетка» завдання імпорту — там прев’ю, яке на телефоні перебудовується (M-01). */
async function openDraft(page: Page): Promise<Locator> {
  await page.getByRole('tab', { name: /Чернетка/ }).click();
  return page.getByRole('tabpanel');
}

/**
 * DEC-18: на телефоні широкий інструмент починається зі зведення; кнопка відкриває повний вигляд. Ширше кнопки
 * немає — тоді перевіряємо сторінку як є.
 */
function openOnPhone(button: string | RegExp): (page: Page) => Promise<Locator> {
  return async (page) => {
    const open = page.getByRole('button', { name: button });
    if (!(await open.isVisible())) return page.getByRole('main');
    await open.click();
    return page.getByRole('main');
  };
}

/** Dispatcher panel (admin.routes.ts). */
export const pages: ResponsivePage[] = [
  { path: '/admin', role: 'ADMIN', heading: 'Сьогодні', dark: true },
  { path: '/admin/changes', role: 'ADMIN', heading: 'Заміни', dark: true },
  { path: '/admin/orders', role: 'ADMIN', heading: 'Розпорядження' },
  // M-01 / DEC-18: телефон — зведення версії, сітка по днях кнопкою
  { path: '/admin/timetable', role: 'ADMIN', heading: 'Базовий розклад', dark: true, open: { name: 'grid', run: openOnPhone('Переглянути сітку по днях') } },
  // M-01 / DEC-18: телефон — хід і результат, параметри кнопкою
  { path: '/admin/generation', role: 'ADMIN', heading: 'Генератор розкладу', dark: true, open: { name: 'params', run: openOnPhone('Показати параметри') } },
  { path: '/admin/load', role: 'ADMIN', heading: 'Навантаження' },
  { path: '/admin/accounting', role: 'ADMIN', heading: 'Облік годин' },
  { path: '/admin/import', role: 'ADMIN', heading: 'Імпорт' },
  // M-01: чернетки імпорту — розклад (один день на телефоні), фото розпорядження (три колонки), програма
  { path: importJob('timetable-2025-26'), name: 'admin-import-timetable', role: 'ADMIN', heading: 'Імпорт', open: { name: 'draft', run: openDraft } },
  {
    path: importJob('order-35-photo'),
    name: 'admin-import-order',
    role: 'ADMIN',
    heading: 'Імпорт',
    open: {
      name: 'editor',
      run: async (page) => {
        await openDraft(page);
        // звірка рядків: на телефоні картка на рядок, ширше — таблиця в своїй прокрутці
        await page.getByRole('button', { name: 'Виправити рядки' }).click();
        return page.getByRole('region', { name: 'Звірка рядків розпорядження' });
      },
    },
  },
  { path: importJob('program-economics'), name: 'admin-import-program', role: 'ADMIN', heading: 'Імпорт', open: { name: 'draft', run: openDraft } },
  { path: '/admin/catalog/groups', role: 'ADMIN', heading: /Довідники: Групи/ },
  { path: '/admin/catalog/teachers', role: 'ADMIN', heading: /Довідники: Викладачі/ },
  { path: '/admin/catalog/rooms', role: 'ADMIN', heading: /Довідники: Аудиторії/ },
  { path: '/admin/catalog/disciplines', role: 'ADMIN', heading: /Довідники: Дисципліни/ },
  { path: '/admin/catalog/structure', role: 'ADMIN', heading: /Довідники: Структура коледжу/ },
  { path: '/admin/students', role: 'ADMIN', heading: 'Студенти' },
  { path: '/admin/students/paste', role: 'ADMIN', heading: 'Вставити список групи' },
  { path: '/admin/calendar', role: 'ADMIN', heading: 'Календар' },
  { path: '/admin/period-kinds', role: 'ADMIN', heading: 'Види періодів' },
  // сторінка є лише з ботом (`feature: 'telegram'`); мок-сервер типово без нього
  { path: '/admin/telegram', role: 'ADMIN', heading: 'Telegram', mockBot: true },
  { path: '/admin/notifications', role: 'ADMIN', heading: 'Сповіщення' },
  { path: '/admin/settings', role: 'ADMIN', heading: 'Налаштування' },
  { path: '/admin/access', role: 'ADMIN', heading: 'Доступи' },
  // wave 0b
  {
    path: '/admin/journals',
    role: 'ADMIN',
    heading: 'Журнали',
    dark: true,
    a11y: 'strict',
    open: {
      name: 'filters',
      run: async (page) => {
        // вужче 768 px фільтри ховаються за кнопкою «Фільтри» (FilterSheet), ширше — рядок полів над списком
        const button = page.getByRole('button', { name: /^Фільтри/ });
        if (!(await button.isVisible())) return page.getByRole('main');
        await button.click();
        return page.getByRole('dialog');
      },
    },
  },
  {
    path: '/admin/documents',
    role: 'ADMIN',
    heading: 'Документи',
    dark: true,
    a11y: 'strict',
    open: {
      name: 'group-roster',
      run: async (page) => {
        // на телефоні параметри відкриваються шторкою знизу, ширше — панеллю поруч зі списком
        await page.getByRole('button', { name: /Список групи/ }).first().click();
        // шторка зʼявляється з анімацією: на телефоні чекаємо її, а не беремо main, який вона робить aria-hidden
        if ((page.viewportSize()?.width ?? 0) < 768) {
          const sheet = page.getByRole('dialog', { name: 'Список групи' });
          await expect(sheet).toBeVisible();
          return sheet;
        }
        return page.getByRole('main');
      },
    },
  },
  { path: '/admin/ai', role: 'ADMIN', heading: 'ШІ', dark: true, a11y: 'strict' },
];
