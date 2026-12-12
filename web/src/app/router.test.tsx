import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type { AuthContextProps } from 'react-oidc-context';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { AuthStateContext } from '@/auth/auth-state';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { routeTree, whenRouterReady } from './router';

/** Access-токен з пласким полем `roles`, як його видає сервіс входу (підпис інтерфейс не перевіряє). */
function accessToken(roles: string[]): string {
  const encode = (value: object) =>
    btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${encode({ alg: 'RS256' })}.${encode({ sub: 'student-1', roles })}.signature`;
}

/**
 * Справжнє дерево маршрутів і справжній useCurrentUser: ролі приходять лише з токена, тож тест ловить
 * роль, яку розбір токена відкидає (тести воріт і макета підставляють ролі в обхід розбору).
 */
function renderAs(roles: string[], path: string) {
  const auth = {
    isLoading: false,
    isAuthenticated: true,
    user: {
      access_token: accessToken(roles),
      profile: { sub: 'student-1', preferred_username: 'student1', name: 'Олена Тестова' },
    },
    error: undefined,
  } as unknown as AuthContextProps;
  const router = createMemoryRouter(routeTree, { initialEntries: [path] });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={queryClient}>
      <AuthStateContext.Provider value={{ auth, loading: false, error: null }}>
        <TooltipProvider>
          <RouterProvider router={router} />
        </TooltipProvider>
      </AuthStateContext.Provider>
    </QueryClientProvider>,
  );
  return router;
}

describe('кабінет студента в справжньому роутері', () => {
  it('студент із токеном STUDENT потрапляє в кабінет, а не на вхід чи 403', async () => {
    const router = renderAs(['STUDENT'], '/s');
    // макет кабінету — лінива частина коду; її перший імпорт у тестовому середовищі буває довшим за секунду
    expect(await screen.findByRole('navigation', { name: 'Кабінет студента' }, { timeout: 10_000 })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/s');
    expect(screen.queryByRole('heading', { name: 'Цей розділ для студентів' })).not.toBeInTheDocument();
  });

  it('викладач у кабінеті студента: 403 і вкладка «Немає доступу», а не «Сторінку не знайдено»', async () => {
    renderAs(['TEACHER'], '/s/grades');
    expect(await screen.findByRole('heading', { level: 1, name: 'Цей розділ для студентів' }, { timeout: 10_000 })).toBeInTheDocument();
    expect(document.title).toBe('Немає доступу — Розклад ВТФК');
  });
});

/** Лінивий маршрут, код якого «приходить», коли тест викличе `load()`. */
function lazyPage() {
  let load: () => void = () => undefined;
  const loaded = new Promise<void>((resolve) => {
    load = resolve;
  });
  const router = createMemoryRouter([
    {
      path: '/',
      lazy: async () => {
        await loaded;
        return { Component: () => null };
      },
    },
  ]);
  return { router, load };
}

describe('whenRouterReady', () => {
  it('чекає, доки завантажиться код першої сторінки', async () => {
    const { router, load } = lazyPage();
    let ready = false;
    const waiting = whenRouterReady(router).then(() => {
      ready = true;
    });

    await Promise.resolve();
    expect(ready).toBe(false);

    load();
    await waiting;
    expect(router.state.initialized).toBe(true);
    router.dispose();
  });

  it('роутер уже готовий — не чекає', async () => {
    const router = createMemoryRouter([{ path: '/', Component: () => null }]);

    await expect(whenRouterReady(router)).resolves.toBeUndefined();
    router.dispose();
  });

  it('код сторінки не завантажився — однаково рендеримо: помилку покаже сторінка помилки маршруту', async () => {
    const router = createMemoryRouter([
      {
        path: '/',
        lazy: () => Promise.reject(new Error('chunk failed')),
      },
    ]);

    await whenRouterReady(router);

    expect(router.state.initialized).toBe(true);
    expect(router.state.errors).not.toBeNull();
    router.dispose();
  });
});
