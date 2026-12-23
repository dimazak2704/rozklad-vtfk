import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { createMemoryRouter, Link, Outlet, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { PopFocus } from './RootLayout';

function Shell() {
  return (
    <>
      <PopFocus />
      <a href="#main">Перейти до вмісту</a>
      <main id="main" tabIndex={-1}>
        <Outlet />
      </main>
    </>
  );
}

function setup(ownFocus = false) {
  const router = createMemoryRouter(
    [
      {
        element: <Shell />,
        children: [
          { path: '/changes', element: <Link to="/g/4КІ1">4КІ1</Link> },
          // сторінка, що сама повертає фокус на запис, з якого переходили
          { path: '/g/:code', element: ownFocus ? <button autoFocus>Пара</button> : <p>Розклад групи</p> },
        ],
      },
    ],
    { initialEntries: ['/changes'] },
  );
  // StrictMode, як у main.tsx: подвійний запуск ефекту на першому завантаженні не має ставити фокус
  render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>,
  );
  return router;
}

const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

describe('PopFocus', () => {
  it('після «Назад» фокус — на вмісті сторінки, а не на body', async () => {
    const user = userEvent.setup();
    const router = setup();
    await user.click(screen.getByRole('link', { name: '4КІ1' }));
    screen.getByText('Розклад групи');
    (document.activeElement as HTMLElement | null)?.blur();
    await act(() => router.navigate(-1));
    await waitFor(() => expect(screen.getByRole('main')).toHaveFocus());
  });

  it('звичайний перехід і перше завантаження фокус не чіпають', async () => {
    const user = userEvent.setup();
    setup();
    await act(frames);
    expect(document.body).toHaveFocus();
    await user.click(screen.getByRole('link', { name: '4КІ1' }));
    (document.activeElement as HTMLElement | null)?.blur();
    await act(frames);
    expect(document.body).toHaveFocus();
  });

  it('фокус, який сторінка поставила сама, не забирає', async () => {
    const router = setup(true);
    await act(() => router.navigate('/g/4КІ1'));
    await act(() => router.navigate(-1));
    await act(() => router.navigate(1));
    await act(frames);
    expect(screen.getByRole('button', { name: 'Пара' })).toHaveFocus();
  });
});
