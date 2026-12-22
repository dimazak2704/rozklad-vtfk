import { screen, waitFor, within } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeDto } from '@/api/types';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { TeacherLayout } from './TeacherLayout';

const signedIn = vi.hoisted(() => ({ isTeacher: true, isOffice: false }));

vi.mock('@/api/live', () => ({ useLiveConnection: () => undefined }));
vi.mock('@/auth/useCurrentUser', () => ({
  useCurrentUser: () => ({
    status: 'authenticated',
    user: { name: 'Марія Тестова', username: 'testova' },
    isAdmin: false,
    isDispatcher: signedIn.isOffice,
    isOffice: signedIn.isOffice,
    isTeacher: signedIn.isTeacher,
    isDevBypass: false,
    hasRole: () => true,
  }),
}));

const CABINET = ['Мій розклад', 'Відсутності', 'Побажання', 'Сповіщення'];
const tabs = () => within(screen.getByRole('navigation', { name: 'Основні розділи' }));
const tabNames = () => tabs().getAllByRole('link').map((link) => link.textContent);

function profile(teacher: MeDto['teacher']) {
  server.use(
    http.get(apiPath('/me'), () => HttpResponse.json({ userId: 'u-1', username: 'testova', roles: ['TEACHER'], teacher } satisfies MeDto)),
  );
}

beforeEach(() => {
  signedIn.isTeacher = true;
  signedIn.isOffice = false;
});

describe('розділи кабінету — лише повʼязаному з викладачем', () => {
  it('повʼязаний викладач бачить усі розділи кабінету', () => {
    renderWithProviders(<TeacherLayout />, { route: '/me' });
    expect(tabNames()).toEqual(CABINET);
    expect(screen.getByRole('navigation', { name: 'Кабінет викладача' })).toBeInTheDocument();
  });

  it('без викладача замість них — розділи сайту: відсутності й побажання подавати нікому', async () => {
    profile(null);
    renderWithProviders(<TeacherLayout />, { route: '/me' });
    await waitFor(() => expect(tabNames()).toEqual(['Розклад', 'Заміни', 'Аудиторії', 'Дзвінки']));
    expect(screen.queryByRole('navigation', { name: 'Кабінет викладача' })).toBeNull();
    expect(screen.getByRole('navigation', { name: 'Розділи сайту' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Відсутності' })).toBeNull();
    // жоден розділ сайту не вдає поточного: людина на сторінці кабінету
    expect(tabs().getAllByRole('link').filter((link) => link.hasAttribute('aria-current'))).toHaveLength(0);
  });

  it('диспетчер без викладача не бачить розділів кабінету навіть на мить, поки вантажиться профіль', () => {
    signedIn.isTeacher = false;
    signedIn.isOffice = true;
    profile(null);
    renderWithProviders(<TeacherLayout />, { route: '/me' });
    expect(tabNames()).not.toContain('Відсутності');
  });
});
