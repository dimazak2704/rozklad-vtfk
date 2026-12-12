import type { ResponsivePage } from './model';

/** Dispatcher panel (admin.routes.ts). */
export const pages: ResponsivePage[] = [
  { path: '/admin', role: 'ADMIN', heading: 'Сьогодні', dark: true },
  { path: '/admin/changes', role: 'ADMIN', heading: 'Заміни', dark: true },
  { path: '/admin/orders', role: 'ADMIN', heading: 'Розпорядження' },
  { path: '/admin/timetable', role: 'ADMIN', heading: 'Базовий розклад' },
  { path: '/admin/generation', role: 'ADMIN', heading: 'Генератор розкладу' },
  { path: '/admin/load', role: 'ADMIN', heading: 'Навантаження' },
  { path: '/admin/accounting', role: 'ADMIN', heading: 'Облік годин' },
  { path: '/admin/import', role: 'ADMIN', heading: 'Імпорт' },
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
        const sheet = page.getByRole('dialog');
        return (await sheet.isVisible().catch(() => false)) ? sheet : page.getByRole('main');
      },
    },
  },
  { path: '/admin/ai', role: 'ADMIN', heading: 'ШІ', dark: true, a11y: 'strict' },
];
