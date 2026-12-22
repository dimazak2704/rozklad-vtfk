import { onlineManager } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import NotificationsPage from './NotificationsPage';

const WAIT = { timeout: 10_000 };

/** Хто дивиться: типово адміністратор; диспетчер — без права змінювати систему. */
const viewer = vi.hoisted(() => ({ canManageSystem: true }));

vi.mock('@/auth/useCurrentUser', () => ({
  useCurrentUser: () => ({ status: 'authenticated', canManageSystem: viewer.canManageSystem }),
}));

afterEach(() => {
  viewer.canManageSystem = true;
});

/** Поточна адреса сторінки — щоб перевірити, що фільтри журналу живуть у ній. */
function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.search}</output>;
}

function renderPage(route = '/admin/notifications') {
  return renderWithProviders(
    <>
      <NotificationsPage />
      <LocationProbe />
    </>,
    { route },
  );
}

const search = () => new URLSearchParams(screen.getByTestId('location').textContent ?? '');

/** Мережі немає, поки виконується `check`; далі вона повертається, і запити йдуть самі. */
async function offline(check: () => Promise<void>) {
  onlineManager.setOnline(false);
  try {
    await check();
  } finally {
    act(() => onlineManager.setOnline(true));
  }
}

describe('без мережі', () => {
  it('«Мої листи»: пояснення замість силуетів, а з мережею все завантажується само', async () => {
    await offline(async () => {
      renderPage();
      expect(await screen.findByText(/Налаштування листів ще не завантажені/)).toBeInTheDocument();
      expect(screen.getByText('Стан пошти невідомий: немає звʼязку.')).toBeInTheDocument();
      expect(screen.getAllByText('Завантажиться, щойно відновиться звʼязок.')).toHaveLength(2);
      expect(screen.queryByText(/^Завантажуємо/)).not.toBeInTheDocument();
    });
    expect(await screen.findByRole('switch', { name: /Надсилати листи на пошту/ }, WAIT)).toBeInTheDocument();
    expect(await screen.findByText('mailpit:1025', undefined, WAIT)).toBeInTheDocument();
  });

  it('журнал листів', async () => {
    await offline(async () => {
      renderPage('/admin/notifications?tab=log');
      expect(await screen.findByText(/Журнал ще не завантажено/)).toBeInTheDocument();
    });
    await waitFor(() => expect(screen.getAllByRole('rowheader').length).toBeGreaterThan(0), WAIT);
  });
});

describe('«Мої листи»: поштовий сервер і останні листи поруч з перемикачами', () => {
  it('сервер, від кого, шифрування; скільки не надіслано — посиланням на відфільтрований журнал', async () => {
    renderPage();
    const aside = await screen.findByRole('complementary', { name: 'Поштовий сервер і останні листи' }, WAIT);
    expect(await within(aside).findByText('mailpit:1025', undefined, WAIT)).toBeInTheDocument();
    expect(within(aside).getByText('Від кого')).toBeInTheDocument();
    expect(within(aside).getByText(/лишаються в Mailpit/)).toBeInTheDocument();
    // під заголовком лише крапка стану, без сервера й адреси відправника
    expect(screen.getByText('Тестова пошта стенду')).toBeInTheDocument();
    expect(screen.getAllByText('mailpit:1025')).toHaveLength(1);

    const failed = await within(aside).findByRole('link', { name: /Не надіслано: 1\sлист/ }, WAIT);
    expect(failed).toHaveAttribute('href', '/admin/notifications?tab=log&status=FAILED');

    const recent = within(aside).getByRole('region', { name: 'Останні листи' });
    expect(await within(recent).findByText('Розклад згенеровано без конфліктів, штраф 35', undefined, WAIT)).toBeInTheDocument();
    expect(within(recent).getByText('Не надіслано')).toBeInTheDocument();
    expect(within(recent).getByRole('link', { name: 'Увесь журнал' })).toHaveAttribute('href', '/admin/notifications?tab=log');
  });

  it('усі листи дійшли — рядка «Не надіслано» немає', async () => {
    server.use(
      http.get(apiPath('/notify/email/deliveries'), ({ request }) =>
        new URL(request.url).searchParams.get('status') === 'FAILED'
          ? HttpResponse.json({ items: [], page: 0, size: 1, total: 0 })
          : undefined,
      ),
    );
    renderPage();
    const aside = await screen.findByRole('complementary', { name: 'Поштовий сервер і останні листи' }, WAIT);
    await within(aside).findByText('Розклад згенеровано без конфліктів, штраф 35', undefined, WAIT);
    expect(within(aside).queryByRole('link', { name: /Не надіслано/ })).not.toBeInTheDocument();
  });

  it('диспетчеру адреса змінюється в «Доступах» — посиланням, а не «зверніться до навчальної частини»', async () => {
    renderPage();
    const link = await screen.findByRole('link', { name: '«Доступах»' }, WAIT);
    expect(link).toHaveAttribute('href', '/admin/access');
    expect(screen.queryByText('Змінити адресу може лише навчальна частина.')).not.toBeInTheDocument();
  });

  it('посилання «Не надіслано» відкриває журнал уже з фільтром', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('link', { name: /Не надіслано: 1/ }, WAIT));
    const table = await screen.findByRole('table', { name: 'Журнал листів' }, WAIT);
    expect(await within(table).findByText(/535 5\.7\.8/, undefined, WAIT)).toBeInTheDocument();
    expect(within(table).queryByText('Розклад згенеровано без конфліктів, штраф 35')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Не надіслано' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('«Журнал листів»: фільтри в адресі', () => {
  it('стан з адреси після оновлення сторінки; є фільтр «Замінено новішим»', async () => {
    renderPage('/admin/notifications?tab=log&status=SUPERSEDED');
    const table = await screen.findByRole('table', { name: 'Журнал листів' }, WAIT);
    expect(await within(table).findByText('Замінено новішим', undefined, WAIT)).toBeInTheDocument();
    await waitFor(() => expect(within(table).queryByText('Розклад згенеровано без конфліктів, штраф 35')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Замінено новішим' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Усі' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('зайвий лист — не збій: свій спокійний стан, причина не червона й не рахується в «Не надіслано»', async () => {
    renderPage('/admin/notifications?tab=log&status=NOT_NEEDED');
    const table = await screen.findByRole('table', { name: 'Журнал листів' }, WAIT);
    const reason = await within(table).findByText('Неактуальне: заміна вже не чекає відповіді.', undefined, WAIT);
    expect(reason).not.toHaveClass('text-danger');
    expect(within(table).getByText('Не знадобився')).toBeInTheDocument();
    expect(within(table).queryByText('Не надіслано')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Не знадобився' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('зміна стану чи виду пише його в адресу й повертає на першу сторінку; «Усі» — прибирає', async () => {
    const user = userEvent.setup();
    renderPage('/admin/notifications?tab=log&page=1');
    await screen.findByRole('table', { name: 'Журнал листів' }, WAIT);

    await user.click(screen.getByRole('button', { name: 'Не надіслано' }));
    await waitFor(() => expect(search().get('status')).toBe('FAILED'));
    expect(search().get('page')).toBeNull();
    expect(search().get('tab')).toBe('log');

    await user.click(screen.getByRole('combobox', { name: 'Вид листа' }));
    await user.click(await screen.findByRole('option', { name: 'Відмова від заміни' }));
    await waitFor(() => expect(search().get('kind')).toBe('SUBSTITUTION_DECLINED'));
    expect(search().get('status')).toBe('FAILED');

    await user.click(screen.getByRole('button', { name: 'Усі' }));
    await waitFor(() => expect(search().get('status')).toBeNull());
    expect(search().get('kind')).toBe('SUBSTITUTION_DECLINED');
  });

  it('сторінки з адреси вже немає — показує наявні листи, а не «Листів ще не було»', async () => {
    renderPage('/admin/notifications?tab=log&page=99');
    const table = await screen.findByRole('table', { name: 'Журнал листів' }, WAIT);
    await waitFor(() => expect(search().get('page')).not.toBe('99'), WAIT);
    expect((await within(table).findAllByRole('rowheader', undefined, WAIT)).length).toBeGreaterThan(0);
    expect(screen.queryByText('Листів ще не було')).not.toBeInTheDocument();
  });

  it('невідомий стан в адресі — як «Усі», без помилки запиту', async () => {
    renderPage('/admin/notifications?tab=log&status=BOGUS&kind=NOPE');
    const table = await screen.findByRole('table', { name: 'Журнал листів' }, WAIT);
    expect(await within(table).findByText('Розклад згенеровано без конфліктів, штраф 35', undefined, WAIT)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Усі' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('combobox', { name: 'Вид листа' })).toHaveTextContent('Усі види');
  });

  it('на «Мої листи» фільтри журналу не тягнуться в адресу', async () => {
    const user = userEvent.setup();
    renderPage('/admin/notifications?tab=log&status=FAILED&kind=TEST&page=2');
    await user.click(await screen.findByRole('tab', { name: 'Мої листи' }, WAIT));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^$/));
  });

  it('на телефоні — рядок списку: тема, кому й коли, стан', async () => {
    renderPage('/admin/notifications?tab=log&status=FAILED');
    const list = await screen.findByRole('list', { name: 'Журнал листів' }, WAIT);
    const item = (await within(list).findByText(/^Відмова від заміни: Прокопчук/, undefined, WAIT)).closest('li') as HTMLElement;
    // причина окремим рядком і повністю: у підписі на два рядки вона обрізалася б
    const reason = within(item).getByText('535 5.7.8 Username and Password not accepted — перевірте пароль застосунку');
    expect(reason).toHaveClass('text-danger');
    expect(reason.closest('.line-clamp-2')).toBeNull();
    expect(within(item).getByText('Не надіслано')).toBeInTheDocument();
    expect(item).not.toHaveTextContent(/Коли:|Стан:/);
  });
});

describe('«Сповіщення» для диспетчера', () => {
  it('свої листи диспетчер вмикає й вимикає сам: запит PUT /notify/email/me іде, як в адміністратора', async () => {
    viewer.canManageSystem = false;
    const sent: unknown[] = [];
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'PUT' && new URL(request.url).pathname.endsWith('/notify/email/me')) sent.push(request.method);
    });
    const user = userEvent.setup();
    renderPage();
    const toggle = await screen.findByRole('switch', { name: /Відмова від заміни/ }, WAIT);
    expect(toggle).toBeEnabled();
    const before = toggle.getAttribute('aria-checked');
    await user.click(toggle);
    await waitFor(() => expect(sent.length).toBeGreaterThan(0), WAIT);
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).not.toBe(before), WAIT);
    server.events.removeAllListeners();
    // примітки «Лише перегляд» тут немає: свої листи — не система
    expect(screen.queryByText('Лише перегляд: змінювати може адміністратор.')).not.toBeInTheDocument();
  });

  it('адресу диспетчер не змінює: підказка каже, що це робить адміністратор', async () => {
    viewer.canManageSystem = false;
    renderPage();
    const link = await screen.findByRole('link', { name: '«Доступах»' }, WAIT);
    expect(link.parentElement).toHaveTextContent('Адресу змінює адміністратор у «Доступах».');
  });
});
