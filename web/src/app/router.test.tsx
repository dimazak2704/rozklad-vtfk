import { screen } from '@testing-library/react';
import { isValidElement, type ReactElement } from 'react';
import { createMemoryRouter, type RouteObject } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import type { Role } from '@/api/types';
import { RoleGate } from '@/auth/RoleGate';
import { renderWithProviders } from '@/test/render';
import { routeTree, whenRouterReady } from './router';
import { OFFICE_ROLES, TEACHER_ROLES } from './routes';

const signedIn = vi.hoisted(() => ({ roles: [] as string[] }));

vi.mock('@/auth/useCurrentUser', () => ({
  useCurrentUser: () => ({
    status: 'authenticated',
    hasRole: (...wanted: string[]) => wanted.some((role) => signedIn.roles.includes(role)),
  }),
}));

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

/** Ролі воріт RoleGate у дереві маршрутів: кабінет і панель. */
function gateRoles(): Array<readonly Role[]> {
  const children: RouteObject[] = routeTree[0]?.children ?? [];
  return children
    .map((child) => child.element)
    .filter((element): element is ReactElement<{ roles: readonly Role[] }> => isValidElement(element) && element.type === RoleGate)
    .map((element) => element.props.roles);
}

describe('ворота розділів', () => {
  it('кабінет — TEACHER_ROLES, панель — OFFICE_ROLES (з диспетчером)', () => {
    expect(gateRoles()).toEqual([TEACHER_ROLES, OFFICE_ROLES]);
    expect(OFFICE_ROLES).toEqual(['ADMIN', 'DISPATCHER']);
  });

  it('диспетчер проходить у панель', () => {
    signedIn.roles = ['DISPATCHER'];
    renderWithProviders(<RoleGate roles={OFFICE_ROLES}>Панель диспетчера</RoleGate>);
    expect(screen.getByText('Панель диспетчера')).toBeInTheDocument();
  });

  it('диспетчер проходить і в кабінет', () => {
    signedIn.roles = ['DISPATCHER'];
    renderWithProviders(<RoleGate roles={TEACHER_ROLES}>Мій розклад</RoleGate>);
    expect(screen.getByText('Мій розклад')).toBeInTheDocument();
  });

  it('лише викладач — у панель не пускає: пояснення замість сторінки', () => {
    signedIn.roles = ['TEACHER'];
    renderWithProviders(<RoleGate roles={OFFICE_ROLES}>Панель диспетчера</RoleGate>);
    expect(screen.queryByText('Панель диспетчера')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Цей розділ для диспетчерів' })).toBeInTheDocument();
  });
});
