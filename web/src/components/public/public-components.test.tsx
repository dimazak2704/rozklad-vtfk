import { renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes, useLocation } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { useFavoritesStore } from '@/stores/favorites';
import { ScheduleFinder } from './home/ScheduleFinder';
import { InviteForm } from './invite/InviteForm';
import { useDocumentTitle } from './useDocumentTitle';

function Location() {
  const location = useLocation();
  return <p data-testid="location">{decodeURIComponent(location.pathname)}</p>;
}

function renderFinder() {
  return renderWithProviders(
    <Routes>
      <Route path="*" element={<><ScheduleFinder /><Location /></>} />
    </Routes>,
  );
}

describe('ScheduleFinder', () => {
  it('«4ki1» знаходить групу, Enter відкриває її розклад', async () => {
    const user = userEvent.setup();
    renderFinder();
    const input = screen.getByRole('combobox', { name: /Знайти розклад/ });
    await user.type(input, '4ki1');
    const option = await screen.findByRole('option', { name: /4КІ1/ });
    expect(option).toHaveAttribute('aria-selected', 'true');
    expect(input).toHaveAttribute('aria-activedescendant', option.id);
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('location')).toHaveTextContent('/g/4КІ1');
  });

  it('стрілки ходять по результатах, Esc очищає поле', async () => {
    const user = userEvent.setup();
    renderFinder();
    const input = screen.getByRole('combobox', { name: /Знайти розклад/ });
    await user.type(input, 'кренц');
    const options = await screen.findAllByRole('option');
    expect(options[0]).toHaveTextContent('Кренцін');
    await user.keyboard('{ArrowUp}');
    expect(screen.getAllByRole('option').at(-1)).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{Escape}');
    expect(input).toHaveValue('');
  });

  it('перший Esc очищає текст, другий виводить фокус із поля на сторінку — і знову діє «/»', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <main id="main" tabIndex={-1}>
        <ScheduleFinder />
      </main>,
    );
    const input = screen.getByRole('combobox', { name: /Знайти розклад/ });
    await user.type(input, '4ki1');
    await user.keyboard('{Escape}');
    expect(input).toHaveValue('');
    expect(input).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(input).not.toHaveFocus();
    expect(document.getElementById('main')).toHaveFocus();
  });

  it('без збігів пояснює, що спробувати; поки поле порожнє — обране', async () => {
    useFavoritesStore.setState({ favorites: [{ type: 'GROUP', id: 'x', label: '2КІ1', url: '/g/2КІ1' }], recent: [] });
    const user = userEvent.setup();
    renderFinder();
    expect(screen.getByRole('link', { name: '2КІ1' })).toBeInTheDocument();
    await user.type(screen.getByRole('combobox', { name: /Знайти розклад/ }), 'жжжжж');
    expect(await screen.findByText(/Нічого не знайшли за «жжжжж»/)).toBeInTheDocument();
  });
});

describe('InviteForm', () => {
  it('перевіряє поля на клієнті й не надсилає некоректне', async () => {
    const user = userEvent.setup();
    renderWithProviders(<InviteForm token="demo" onAccepted={() => {}} onGone={() => {}} />);
    await user.type(screen.getByLabelText(/^Логін/), 'Ab');
    await user.type(screen.getByLabelText(/^Пароль/), 'parol-1');
    await user.type(screen.getByLabelText(/Повторіть пароль/), 'parol-12');
    await user.click(screen.getByRole('button', { name: 'Створити обліковий запис' }));
    expect(await screen.findByText('Щонайменше 3 символи')).toBeInTheDocument();
    expect(screen.getByText('Щонайменше 8 символів')).toBeInTheDocument();
    expect(screen.getByText('Паролі не збігаються')).toBeInTheDocument();
  });

  it('пароль із 8 символів має мати літеру, цифру й символ; кирилиця — теж літери', async () => {
    const user = userEvent.setup();
    const onAccepted = vi.fn();
    renderWithProviders(<InviteForm token="demo" onAccepted={onAccepted} onGone={() => {}} />);
    await user.type(screen.getByLabelText(/^Логін/), 'kolesnyk.a');
    const password = screen.getByLabelText(/^Пароль/);
    await user.type(password, 'Kvitucha');
    await user.type(screen.getByLabelText(/Повторіть пароль/), 'Kvitucha');
    await user.click(screen.getByRole('button', { name: 'Створити обліковий запис' }));
    expect(await screen.findByText('Додайте хоча б одну цифру')).toBeInTheDocument();

    await user.clear(password);
    await user.type(password, 'Kvitucha2026');
    await user.click(screen.getByRole('button', { name: 'Створити обліковий запис' }));
    expect(await screen.findByText('Додайте хоча б один символ, наприклад - ! _ або №')).toBeInTheDocument();

    await user.clear(password);
    await user.type(password, '2026-11-19');
    await user.click(screen.getByRole('button', { name: 'Створити обліковий запис' }));
    expect(await screen.findByText('Додайте хоча б одну літеру')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Вимоги до пароля' })).toHaveTextContent('щонайменше 8 символів — виконано');
    expect(onAccepted).not.toHaveBeenCalled();
  });

  it('зайнятий логін (409) показує під полем і лишає введене', async () => {
    const user = userEvent.setup();
    renderWithProviders(<InviteForm token="demo" onAccepted={() => {}} onGone={() => {}} />);
    await user.type(screen.getByLabelText(/^Логін/), 'krentsin');
    await user.type(screen.getByLabelText(/^Пароль/), 'secret-1234567');
    await user.type(screen.getByLabelText(/Повторіть пароль/), 'secret-1234567');
    await user.click(screen.getByRole('button', { name: 'Створити обліковий запис' }));
    expect(await screen.findByText('Цей логін уже зайнятий — оберіть інший')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Логін/)).toHaveValue('krentsin');
  });

  it('з e-mail поля «Логін» немає: рядок про вхід за адресою, на сервер іде лише пароль', async () => {
    const user = userEvent.setup();
    const accepted: string[] = [];
    let sent: unknown = null;
    server.use(
      http.post(apiPath('/public/invites/:token/accept'), async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({ username: 'mykhailo.krentsin.dispatcher' }, { status: 201 });
      }),
    );
    renderWithProviders(
      <InviteForm token="demo" email="mykhailo.krentsin+dispatcher@vtc.vn.ua" onAccepted={(u) => accepted.push(u)} onGone={() => {}} />,
    );
    expect(screen.queryByLabelText(/^Логін/)).not.toBeInTheDocument();
    expect(screen.getByText(/Входите за e-mail/)).toHaveTextContent(
      'Входите за e-mail mykhailo.krentsin+dispatcher@vtc.vn.ua і цим паролем.',
    );
    await user.type(screen.getByLabelText(/^Пароль/), 'secret-1234567');
    await user.type(screen.getByLabelText(/Повторіть пароль/), 'secret-1234567');
    await user.click(screen.getByRole('button', { name: 'Створити обліковий запис' }));
    await waitFor(() => expect(accepted).toEqual(['mykhailo.krentsin.dispatcher']));
    expect(sent).toEqual({ password: 'secret-1234567' });
  });

  it('без e-mail поле «Логін» лишається й перевіряється', async () => {
    const user = userEvent.setup();
    renderWithProviders(<InviteForm token="demo" email={null} onAccepted={() => {}} onGone={() => {}} />);
    expect(screen.queryByText(/Входите за e-mail/)).not.toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Пароль/), 'secret-1234567');
    await user.type(screen.getByLabelText(/Повторіть пароль/), 'secret-1234567');
    await user.click(screen.getByRole('button', { name: 'Створити обліковий запис' }));
    expect(await screen.findByText('Щонайменше 3 символи')).toBeInTheDocument();
  });

  it('успіх і прострочене запрошення (410) передає наверх', async () => {
    const user = userEvent.setup();
    const accepted: string[] = [];
    const gone: string[] = [];
    const { unmount } = renderWithProviders(
      <InviteForm token="demo" onAccepted={(u) => accepted.push(u)} onGone={(m) => gone.push(m)} />,
    );
    await user.type(screen.getByLabelText(/^Логін/), 'kolesnyk');
    await user.type(screen.getByLabelText(/^Пароль/), 'secret-1234567');
    await user.type(screen.getByLabelText(/Повторіть пароль/), 'secret-1234567');
    await user.click(screen.getByRole('button', { name: 'Створити обліковий запис' }));
    await waitFor(() => expect(accepted).toEqual(['kolesnyk']));
    unmount();

    server.use(http.post(apiPath('/public/invites/:token/accept'), () => problem({ status: 410, detail: 'Термін дії запрошення минув.' })));
    renderWithProviders(<InviteForm token="demo" onAccepted={(u) => accepted.push(u)} onGone={(m) => gone.push(m)} />);
    await user.type(screen.getByLabelText(/^Логін/), 'kolesnyk2');
    await user.type(screen.getByLabelText(/^Пароль/), 'secret-1234567');
    await user.type(screen.getByLabelText(/Повторіть пароль/), 'secret-1234567');
    await user.click(screen.getByRole('button', { name: 'Створити обліковий запис' }));
    await waitFor(() => expect(gone).toEqual(['Термін дії запрошення минув.']));
  });
});

describe('useDocumentTitle', () => {
  it('додає імʼя сайту до заголовка сторінки, а на головній не повторює його', () => {
    const { rerender } = renderHook(({ title }) => useDocumentTitle(title), { initialProps: { title: '4КІ1 — розклад групи' } });
    expect(document.title).toBe('4КІ1 — розклад групи — Розклад ВТФК');
    rerender({ title: 'Розклад ВТФК' });
    expect(document.title).toBe('Розклад ВТФК');
  });
});

describe('ScheduleFinder: «Нещодавно» на дотику', () => {
  it('коротке посилання («1ВЕ») має ціль більшу за текст: невидимий псевдоелемент і 44 px заввишки на дотику', () => {
    useFavoritesStore.setState({ favorites: [], recent: [{ type: 'GROUP', id: 'x', label: '1ВЕ', url: '/g/1ВЕ' }] });
    renderFinder();
    const link = screen.getByRole('link', { name: '1ВЕ' });
    expect(link).toHaveAttribute('data-target-link');
    for (const token of ['relative', 'pointer-coarse:min-h-11', 'before:absolute', 'before:-inset-x-1', 'before:-inset-y-1']) {
      expect(link.className.split(/\s+/)).toContain(token);
    }
  });
});
