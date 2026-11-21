import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { AuthContext, type AuthContextProps } from 'react-oidc-context';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { routeTree } from './router';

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
      <AuthContext.Provider value={auth}>
        <TooltipProvider>
          <RouterProvider router={router} />
        </TooltipProvider>
      </AuthContext.Provider>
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
