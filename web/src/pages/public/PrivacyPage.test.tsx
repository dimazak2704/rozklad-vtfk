import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { qk } from '@/api/queryKeys';
import { routeById } from '@/app/routes';
import { setMockTelegram } from '@/mocks/features';
import { renderWithProviders } from '@/test/render';
import PrivacyPage, { PRIVACY_REVISION } from './PrivacyPage';

describe('PrivacyPage', () => {
  it('публічний маршрут /privacy без ролей: сторінку відкривають без входу (екран згоди Google теж)', async () => {
    const route = routeById('privacy')!;
    expect(route.path).toBe('/privacy');
    expect(route.layout).toBe('public');
    expect(route.roles).toBeUndefined();
    expect(route.feature).toBeUndefined();
    const { default: Page } = await route.page();
    renderWithProviders(<Page />, { route: '/privacy' });
    expect(screen.getByRole('heading', { level: 1, name: 'Політика конфіденційності' })).toBeInTheDocument();
  });

  it('має дату редакції й розділи про те, що справді зберігає система', () => {
    renderWithProviders(<PrivacyPage />);
    expect(PRIVACY_REVISION).toBe('07.12.2026');
    expect(screen.getByText('Редакція від 07.12.2026')).toBeInTheDocument();
    for (const name of ['Журнал входів', 'Cookies і дані в браузері', 'Розпізнавання документів (ШІ)', 'Де зберігаються дані', 'Ваші права']) {
      expect(screen.getByRole('region', { name })).toBeInTheDocument();
    }
    // строки з коду: LoginAttemptRetention (90 днів), app.mail.retention (30), BACKUP_KEEP_DAYS (14)
    expect(screen.getByRole('region', { name: 'Журнал входів' })).toHaveTextContent('старші за 90 днів');
    expect(screen.getByRole('region', { name: 'Листи' })).toHaveTextContent('30 днів');
    expect(screen.getByRole('region', { name: 'Де зберігаються дані' })).toHaveTextContent('Sweden Central');
    expect(screen.getByRole('region', { name: 'Де зберігаються дані' })).toHaveTextContent('На самому сервері копії зберігаються 14 днів');
    // email_message зберігає тему й текст листа, а не лише адресу
    expect(screen.getByRole('region', { name: 'Листи' })).toHaveTextContent('тема, текст');
    // nginx за Caddy не пише адрес відвідувачів
    expect(screen.getByRole('region', { name: 'Якщо ви просто дивитеся розклад' })).toHaveTextContent('не IP-адреси відвідувачів');
    // видалення облікового запису в продукті немає: лише вимкнення, повне видалення — вручну
    const rights = screen.getByRole('region', { name: 'Ваші права' });
    expect(rights).toHaveTextContent('Кнопки видалення облікового запису в сервісі немає');
    expect(rights).not.toHaveTextContent('через 14 днів');
    // жодної особистої адреси: звертатися через навчальну частину чи відповіддю на лист
    expect(document.body.textContent).not.toMatch(/@[\w-]+\.\w+/);
  });

  it('без бота каже, що в Telegram нічого не надсилається', async () => {
    const { queryClient } = renderWithProviders(<PrivacyPage />);
    await waitFor(() => expect(queryClient.getQueryData(qk.public.meta())).toBeDefined());
    expect(screen.getByRole('region', { name: 'Telegram-бот' })).toHaveTextContent('Зараз бот вимкнений');
  });

  it('з ботом описує, що зберігається для привʼязаних чатів', async () => {
    setMockTelegram(true);
    renderWithProviders(<PrivacyPage />);
    const bot = screen.getByRole('region', { name: 'Telegram-бот' });
    await waitFor(() => expect(bot).toHaveTextContent('@username акаунта Telegram'));
    // особисті підписки «Моя група» без облікового запису
    expect(bot).toHaveTextContent('Моя група');
    expect(bot).toHaveTextContent('заблокуйте бота');
    expect(bot).not.toHaveTextContent('Зараз бот вимкнений');
  });
});
