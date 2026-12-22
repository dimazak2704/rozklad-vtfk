import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { qk } from '@/api/queryKeys';
import { routeById } from '@/app/routes';
import { setMockTelegram } from '@/mocks/features';
import { renderWithProviders } from '@/test/render';
import PrivacyPage, { PRIVACY_REVISION } from './PrivacyPage';

describe('PrivacyPage', () => {
  it('links the contents to all the policy sections without hiding the document', () => {
    renderWithProviders(<PrivacyPage />);
    const links = screen.getByRole('navigation', { name: 'Зміст політики' }).querySelectorAll('a');
    expect(links.length).toEqual(screen.getAllByRole('heading', { level: 2 }).length);
    for (const link of links) {
      const target = document.getElementById(link.hash.slice(1));
      expect(target).toBeVisible();
      expect(target?.textContent).toBe(link.textContent);
    }
  });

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
    expect(PRIVACY_REVISION).toBe('22.12.2026');
    expect(screen.getByText('Редакція від 22.12.2026')).toBeInTheDocument();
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

  it('про імʼя викладача в розкладі каже за обох налаштувань: коротко чи повністю', () => {
    renderWithProviders(<PrivacyPage />);
    // «Показувати повні імена викладачів» на сторінці «Налаштування»
    expect(screen.getByRole('region', { name: 'Облікові записи викладачів і диспетчерів' })).toHaveTextContent(
      'Імʼя викладача видно в публічному розкладі: прізвище з ініціалами, як на паперовому, або повністю, якщо так вирішив коледж.',
    );
  });

  it('сесія входу, ШІ, облікові записи й дані в браузері описані так, як працює сервер', () => {
    renderWithProviders(<PrivacyPage />);
    // AUTH_SESSION_IDLE і AUTH_SESSION_MAX сервера (compose.prod.yml), а не типові значення для розробки
    const cookies = screen.getByRole('region', { name: 'Cookies і дані в браузері' });
    expect(cookies).toHaveTextContent('до 1 години без активності й не довше 10 годин');
    expect(cookies).toHaveTextContent('останню причину відсутності');
    expect(cookies).toHaveTextContent('журнал останніх дій диспетчера');
    expect(screen.getByRole('region', { name: 'Розпізнавання документів (ШІ)' })).toHaveTextContent('з файлу Excel — текст його таблиць');
    const accounts = screen.getByRole('region', { name: 'Облікові записи викладачів і диспетчерів' });
    expect(accounts).toHaveTextContent('створює лише адміністратор');
    expect(accounts).not.toHaveTextContent('створює диспетчер');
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
