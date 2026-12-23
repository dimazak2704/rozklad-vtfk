import { onlineManager } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw';
import { useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MeDto } from '@/api/types';
import { teacherNamed, teacherRef } from '@/mocks/fixtures';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { useCommandStore } from '@/stores/commands';
import { renderWithProviders } from '@/test/render';
import { CommandPalette } from './CommandPalette';

// гість: сторінки панелі в палітрі не потрібні, а провайдер входу в тесті не піднімаємо
const signedIn = vi.hoisted(() => ({ roles: [] as string[] }));

vi.mock('@/auth/useCurrentUser', () => ({
  useCurrentUser: () => ({
    status: signedIn.roles.length > 0 ? 'authenticated' : 'anonymous',
    isTeacher: signedIn.roles.includes('TEACHER'),
    isOffice: signedIn.roles.some((role) => role !== 'TEACHER'),
    hasRole: (...wanted: string[]) => wanted.some((role) => signedIn.roles.includes(role)),
  }),
}));

/** Сторінки кабінету серед знайдених: у палітрі з публічної сторінки вони мають підказку «кабінет». */
const cabinetPages = () =>
  screen
    .queryAllByRole('option')
    .filter((option) => option.textContent?.endsWith('кабінет'))
    .map((option) => option.textContent?.replace('кабінет', ''));

function profile(teacher: MeDto['teacher']) {
  const asked = vi.fn();
  server.use(
    http.get(apiPath('/me'), () => {
      asked();
      return HttpResponse.json({ userId: 'u-1', username: 'testova', roles: ['TEACHER'], teacher } satisfies MeDto);
    }),
  );
  return asked;
}

function Address() {
  return <output aria-label="Адреса">{decodeURIComponent(useLocation().pathname)}</output>;
}

/** Відповіді на все, крім першого запиту, ще в дорозі: у списку лишається попередня. */
function answerOnly(query: string) {
  server.use(
    http.get(apiPath('/public/search'), ({ request }) =>
      new URL(request.url).searchParams.get('q') === query ? undefined : new Promise<Response>(() => {}),
    ),
  );
}

afterEach(() => {
  useCommandStore.getState().setOpen(false);
  signedIn.roles = [];
});

describe('CommandPalette', () => {
  it('групує результати пошуку за типом: викладач — під «Викладачі», а не під загальним «Розклад»', async () => {
    useCommandStore.getState().setOpen(true, 'Кренц');
    renderWithProviders(<CommandPalette />);
    const teachers = await screen.findByRole('group', { name: 'Викладачі' }, { timeout: 3000 });
    expect(within(teachers).getByRole('option', { name: /Кренцін/ })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Розклад' })).not.toBeInTheDocument();
  });

  it('повний код групи стоїть під «Групи»', async () => {
    useCommandStore.getState().setOpen(true, '4КІ1');
    renderWithProviders(<CommandPalette />);
    const groups = await screen.findByRole('group', { name: 'Групи' }, { timeout: 3000 });
    expect(within(groups).getAllByRole('option', { name: /4КІ1/ }).length).toBeGreaterThan(0);
  });

  it.each([
    ['4rs2', '4РС2'],
    ['4кт2', '4КТ2'],
  ])('одруківка «%s»: першою стоїть знайдена група, а %s, якої немає, не пропонується', async (typed, missing) => {
    useCommandStore.getState().setOpen(true, typed);
    renderWithProviders(<CommandPalette />);
    const groups = await screen.findByRole('group', { name: 'Групи' }, { timeout: 3000 });
    await waitFor(() => expect(within(groups).getByRole('option', { name: /4КІ2/ })).toBeInTheDocument());
    expect(screen.queryByText(missing)).not.toBeInTheDocument();
    expect(screen.queryByText('відкрити розклад групи')).not.toBeInTheDocument();
  });

  it('пошук упав: код групи, хай і невідомий, можна відкрити напряму', async () => {
    server.use(http.get(apiPath('/public/search'), () => HttpResponse.error()));
    useCommandStore.getState().setOpen(true, '4КТ2');
    renderWithProviders(<CommandPalette />);
    expect(await screen.findByRole('option', { name: /4КТ2.*відкрити розклад групи/ }, { timeout: 8000 })).toBeInTheDocument();
  }, 10_000);

  it('список результатів має українську назву, а не типову англійську «Suggestions»', async () => {
    useCommandStore.getState().setOpen(true, 'Кренц');
    renderWithProviders(<CommandPalette />);
    expect(await screen.findByRole('listbox', { name: 'Результати пошуку' })).toBeInTheDocument();
    expect(screen.queryByRole('listbox', { name: 'Suggestions' })).not.toBeInTheDocument();
  });

  it('диспетчер знаходить сторінки панелі, системні теж (вони відкриються лише для перегляду)', async () => {
    signedIn.roles = ['DISPATCHER'];
    useCommandStore.getState().setOpen(true, 'Заміни');
    // з публічної сторінки: заміни панелі мають підказку «диспетчер», публічні — ні
    renderWithProviders(<CommandPalette />, { route: '/' });
    const options = await screen.findAllByRole('option', { name: /Заміни/ }, { timeout: 3000 });
    expect(options.some((option) => option.textContent?.includes('диспетчер'))).toBe(true);
  });

  it.each([
    ['телеграм', 'Telegram'],
    ['користувачі', 'Доступи'],
    ['ролі', 'Доступи'],
    ['настройки', 'Налаштування'],
    ['параметри', 'Налаштування'],
    ['сьогодні', 'Сьогодні'],
    ['панель', 'Сьогодні'],
  ])('«%s» знаходить розділ «%s»', async (query, section) => {
    signedIn.roles = ['ADMIN'];
    const { setMockTelegram } = await import('@/mocks/features');
    setMockTelegram(true);
    useCommandStore.getState().setOpen(true, query);
    renderWithProviders(<CommandPalette />, { route: '/admin' });
    expect(await screen.findByRole('option', { name: new RegExp(`^${section}`) }, { timeout: 3000 })).toBeInTheDocument();
  });

  it('без ролі працівника сторінок панелі в палітрі немає', async () => {
    signedIn.roles = ['TEACHER'];
    useCommandStore.getState().setOpen(true, 'Заміни');
    renderWithProviders(<CommandPalette />, { route: '/' });
    const options = await screen.findAllByRole('option', { name: /Заміни/ }, { timeout: 3000 });
    expect(options.some((option) => option.textContent?.includes('диспетчер'))).toBe(false);
  });

  it('сторінки кабінету — лише повʼязаному з викладачем', async () => {
    signedIn.roles = ['ADMIN'];
    const asked = profile(teacherRef(teacherNamed('Кренцін')));
    useCommandStore.getState().setOpen(true, 'відсутн');
    renderWithProviders(<CommandPalette />, { route: '/' });
    await waitFor(() => expect(cabinetPages()).toContain('Мої відсутності'), { timeout: 3000 });
    expect(asked).toHaveBeenCalledOnce();
  });

  it('диспетчерові без викладача кабінет не пропонуємо, викладачеві без нього — лише «Мій розклад» з поясненням', async () => {
    signedIn.roles = ['DISPATCHER'];
    const asked = profile(null);
    useCommandStore.getState().setOpen(true, 'мо');
    const dispatcher = renderWithProviders(<CommandPalette />, { route: '/' });
    await waitFor(() => expect(asked).toHaveBeenCalledOnce());
    expect(cabinetPages()).toEqual([]);
    dispatcher.unmount();

    signedIn.roles = ['TEACHER'];
    useCommandStore.getState().setOpen(true, 'розклад');
    renderWithProviders(<CommandPalette />, { route: '/' });
    await waitFor(() => expect(asked).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(cabinetPages()).toEqual(['Мій розклад']));
  });

  it('гостя про профіль не питаємо', async () => {
    const asked = profile(null);
    useCommandStore.getState().setOpen(true, 'заміни');
    renderWithProviders(<CommandPalette />, { route: '/' });
    await screen.findAllByRole('option', { name: /Заміни/ }, { timeout: 3000 });
    expect(asked).not.toHaveBeenCalled();
  });

  it('диспетчер бачить і «Доступи»', async () => {
    signedIn.roles = ['DISPATCHER'];
    useCommandStore.getState().setOpen(true, 'Доступи');
    renderWithProviders(<CommandPalette />, { route: '/admin' });
    expect(await screen.findByRole('option', { name: /Доступи/ }, { timeout: 3000 })).toBeInTheDocument();
  });

  it('має видиму кнопку «Закрити пошук»: на телефоні список закриває весь екран', async () => {
    const user = userEvent.setup();
    useCommandStore.getState().setOpen(true);
    renderWithProviders(<CommandPalette />);
    await user.click(await screen.findByRole('button', { name: 'Закрити пошук' }));
    expect(useCommandStore.getState().open).toBe(false);
  });

  it('збій пошуку не видає за «нічого не знайшли» і дає спробувати ще раз', async () => {
    const user = userEvent.setup();
    let fail = true;
    server.use(
      http.get(apiPath('/public/search'), () => (fail ? problem({ status: 503, detail: 'Сервер недоступний' }) : undefined)),
    );
    useCommandStore.getState().setOpen(true, 'Кренц');
    renderWithProviders(<CommandPalette />);
    expect(await screen.findByText(/Пошук на сервері зараз недоступний/, {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.queryByText(/Нічого не знайшли/)).not.toBeInTheDocument();
    // показати нічого: порожній список під рядком про збій не лишає порожньої смуги
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole('button', { name: /Спробувати ще раз/ }));
    const teachers = await screen.findByRole('group', { name: 'Викладачі' }, { timeout: 3000 });
    expect(within(teachers).getByRole('option', { name: /Кренцін/ })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(/Пошук на сервері зараз недоступний/)).not.toBeInTheDocument());
  });

  it('швидкий Enter відкриває набране, а не перше з попереднього списку', async () => {
    const user = userEvent.setup();
    answerOnly('4К');
    useCommandStore.getState().setOpen(true, '4К');
    renderWithProviders(
      <>
        <CommandPalette />
        <Address />
      </>,
      { route: '/' },
    );
    expect(await screen.findByRole('option', { name: /^4КІ1/ }, { timeout: 3000 })).toBeInTheDocument();
    await user.type(screen.getByRole('combobox'), 'І2{Enter}');
    expect(screen.getByLabelText('Адреса')).toHaveTextContent('/g/4КІ2');
  });

  it('з попередньої відповіді лишається тільки те, що пасує до набраного, а з порожнім полем — нічого', async () => {
    const user = userEvent.setup();
    answerOnly('Кр');
    useCommandStore.getState().setOpen(true, 'Кр');
    renderWithProviders(<CommandPalette />, { route: '/' });
    const teachers = () => within(screen.getByRole('group', { name: 'Викладачі' })).getAllByRole('option').map((option) => option.textContent);
    await waitFor(() => expect(teachers().length).toBeGreaterThan(1), { timeout: 3000 });
    await user.type(screen.getByRole('combobox'), 'енц');
    expect(teachers()).toEqual([expect.stringContaining('Кренцін')]);
    await user.clear(screen.getByRole('combobox'));
    expect(screen.queryByRole('group', { name: 'Викладачі' })).not.toBeInTheDocument();
  });

  it('Enter, натиснутий раніше за відповідь, відкриває перше знайдене', async () => {
    const user = userEvent.setup();
    useCommandStore.getState().setOpen(true);
    renderWithProviders(
      <>
        <CommandPalette />
        <Address />
      </>,
      { route: '/' },
    );
    await user.type(await screen.findByRole('combobox'), 'Кренцін{Enter}');
    expect(screen.getByLabelText('Адреса')).toHaveTextContent('/');
    await waitFor(() => expect(screen.getByLabelText('Адреса')).toHaveTextContent(`/t/${teacherNamed('Кренцін').id}`), { timeout: 3000 });
  });

  it('…а якщо після Enter текст змінили, нікуди не веде', async () => {
    const user = userEvent.setup();
    useCommandStore.getState().setOpen(true);
    renderWithProviders(
      <>
        <CommandPalette />
        <Address />
      </>,
      { route: '/' },
    );
    await user.type(await screen.findByRole('combobox'), 'Кренцін{Enter}{Backspace}');
    expect(await screen.findByRole('option', { name: /Кренцін/ }, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByLabelText('Адреса').textContent).toBe('/');
  });

  it('під час повільного пошуку пише «Шукаємо…», а не показує порожній список', async () => {
    server.use(http.get(apiPath('/public/search'), () => new Promise<Response>(() => {})));
    useCommandStore.getState().setOpen(true, 'Кренц');
    renderWithProviders(<CommandPalette />);
    expect(await screen.findByText('Шукаємо «Кренц»…', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.queryByText(/Нічого не знайшли/)).not.toBeInTheDocument();
  });
});

describe('пошук без інтернету', () => {
  afterEach(() => onlineManager.setOnline(true));

  it('каже, що пошук недоступний, а не «Нічого не знайшли»', async () => {
    server.use(http.get(apiPath('/public/search'), () => HttpResponse.error()));
    onlineManager.setOnline(false);
    useCommandStore.getState().setOpen(true);
    renderWithProviders(<CommandPalette />);
    await userEvent.type(await screen.findByPlaceholderText('Група, викладач, аудиторія або сторінка'), 'Кренц');
    expect(await screen.findByText(/Пошук на сервері зараз недоступний/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Спробувати ще раз' })).toBeInTheDocument();
    expect(screen.queryByText(/Нічого не знайшли/)).not.toBeInTheDocument();
  });
});
