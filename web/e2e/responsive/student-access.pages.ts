import { mockId } from '../../src/mocks/ids';
import type { ResponsivePage } from './model';

/** Student access (lane 1-3c): the account column and «Надати доступ групі» on /admin/students, the bot-link sign-in hint. */
export const pages: ResponsivePage[] = [
  {
    path: `/admin/students?group=${mockId('group', '4КІ1')}`,
    name: 'admin-students-access',
    role: 'ADMIN',
    heading: 'Студенти',
    dark: true,
    a11y: 'strict',
    open: {
      name: 'grant-group-access',
      run: async (page) => {
        await page.getByRole('button', { name: 'Надати доступ групі' }).click();
        const dialog = page.getByRole('dialog', { name: 'Доступ до кабінету: 4КІ1' });
        await dialog.getByRole('region', { name: 'Потрібна ваша увага' }).waitFor();
        return dialog;
      },
    },
  },
  {
    path: `/admin/students?group=${mockId('group', '4КІ1')}`,
    name: 'admin-student-card-access',
    role: 'ADMIN',
    heading: 'Студенти',
    dark: true,
    open: {
      // картка — модальна шторка (заголовок сторінки під нею прихований), тож відкриваємо її адресою після сторінки
      name: 'student-card',
      run: async (page) => {
        await page.goto(`/admin/students?group=${mockId('group', '4КІ1')}&student=${mockId('student', '4КІ1-0')}`);
        const access = page.getByRole('dialog').getByRole('region', { name: 'Доступ до кабінету' });
        await access.getByText('Користується').waitFor();
        // вміст шторки, не сама шторка: vaul малює праворуч від шторки справа `::after` шириною 200 % (заглушка
        // для перетягування), і scrollWidth самої шторки рахує його, хоча сторінка не прокручується
        return access.locator('xpath=..');
      },
    },
  },
  // посилання з бота (?from=tg) у звичайному браузері: підказка «відкрийте в браузері» поруч із «Увійти»
  { path: '/login?from=tg', name: 'login-from-telegram', role: 'guest', heading: 'Вхід до розкладу', dark: true, a11y: 'strict' },
];
