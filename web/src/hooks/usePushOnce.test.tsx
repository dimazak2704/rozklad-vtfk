import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider, useSearchParams } from 'react-router';
import { describe, expect, it } from 'vitest';
import { usePushOnce } from './usePushOnce';

/** Кнопка «відкрити запис 35» — новий запис історії ?order=35, як у архіві розпоряджень чи на кроці углиб. */
function Opener() {
  const [params, setParams] = useSearchParams();
  const shouldPush = usePushOnce(params.toString());
  const open = () => {
    const next = new URLSearchParams(params);
    next.set('order', '35');
    if (shouldPush(next.toString())) setParams(next);
  };
  return (
    <>
      <p>адреса: {params.toString() || 'порожня'}</p>
      <button type="button" onClick={open}>№35</button>
      {/* подвійний клік, коли роутер ще не перемалював сторінку: обидва натискання в одному обробнику */}
      <button
        type="button"
        onClick={() => {
          open();
          open();
        }}
      >
        Двічі
      </button>
    </>
  );
}

function setup() {
  const router = createMemoryRouter([{ path: '/orders', element: <Opener /> }], { initialEntries: ['/start', '/orders?view=archive'], initialIndex: 1 });
  render(<RouterProvider router={router} />);
  return router;
}

describe('usePushOnce', () => {
  it('подвійний клік до перемальовування додає один запис, і перше «Назад» повертає до архіву', async () => {
    const user = userEvent.setup();
    const router = setup();
    await user.click(screen.getByRole('button', { name: 'Двічі' }));
    expect(router.state.location.search).toBe('?view=archive&order=35');
    await act(() => router.navigate(-1));
    expect(router.state.location.search).toBe('?view=archive');
  });

  it('другий клік уже на відкритому записі історії не додає', async () => {
    const user = userEvent.setup();
    const router = setup();
    await user.click(screen.getByRole('button', { name: '№35' }));
    await user.click(screen.getByRole('button', { name: '№35' }));
    await act(() => router.navigate(-1));
    expect(router.state.location.search).toBe('?view=archive');
    await act(() => router.navigate(-1));
    expect(router.state.location.pathname).toBe('/start');
  });

  it('після «Назад» той самий крок углиб знову додає запис', async () => {
    const user = userEvent.setup();
    const router = setup();
    await user.click(screen.getByRole('button', { name: '№35' }));
    await act(() => router.navigate(-1));
    await user.click(screen.getByRole('button', { name: '№35' }));
    expect(router.state.location.search).toBe('?view=archive&order=35');
    await act(() => router.navigate(-1));
    expect(router.state.location.search).toBe('?view=archive');
  });
});
