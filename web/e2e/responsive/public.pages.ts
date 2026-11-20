import { mockId } from '../../src/mocks/ids';
import type { ResponsivePage } from './model';

/** Public site and sign-in pages (public.routes.ts). */
export const pages: ResponsivePage[] = [
  {
    path: '/',
    role: 'guest',
    heading: 'Знайти розклад',
    dark: true,
    open: {
      name: 'search',
      run: async (page) => {
        // на головній пошук уже в тілі сторінки; палітра відкривається клавішами на будь-якій ширині
        await page.keyboard.press('ControlOrMeta+k');
        return page.getByRole('dialog');
      },
    },
  },
  { path: '/g/4КІ1', name: 'group', role: 'guest', heading: /4КІ1\s*— розклад групи/, dark: true },
  { path: `/t/${mockId('teacher', 'Кренцін')}`, name: 'teacher', role: 'guest', heading: /Кренцін\s*—\s*розклад викладача/ },
  { path: `/r/${mockId('room', '308')}`, name: 'room', role: 'guest', heading: /308/ },
  { path: '/changes', role: 'guest', heading: /^Заміни/ },
  { path: '/bells', role: 'guest', heading: 'Дзвінки' },
  { path: '/about', role: 'guest', heading: 'Про систему' },
  // без стенда сторінка входу пояснює, що сервіс входу недоступний
  { path: '/login', role: 'guest', heading: 'Сторінка входу не відкрилася' },
  { path: '/invite/unknown-token', name: 'invite', role: 'guest', heading: 'Запрошення не знайдено' },
  { path: '/password/unknown-token', name: 'password', role: 'guest', heading: 'Новий пароль' },
  { path: '/no-such-page', name: 'not-found', role: 'guest', heading: 'Такої сторінки немає' },
  // сторінка показує силуети завантаження як зразок: вони не зникають
  { path: '/dev/kitchen-sink', name: 'kitchen-sink', role: 'guest', heading: 'Компоненти', dark: true, staysBusy: true },
];
