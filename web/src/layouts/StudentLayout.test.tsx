import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { StudentLayout } from './StudentLayout';

const live = vi.hoisted(() => ({ useLiveConnection: vi.fn() }));
vi.mock('@/api/live', async (importOriginal) => ({ ...(await importOriginal<object>()), useLiveConnection: live.useLiveConnection }));

vi.mock('@/auth/useCurrentUser', () => ({
  useCurrentUser: () => ({
    status: 'authenticated',
    user: { name: 'Олена Тестова', username: 'student1' },
    roles: ['STUDENT'],
    isAdmin: false,
    isTeacher: false,
    isDevBypass: false,
    hasRole: (...roles: string[]) => roles.includes('STUDENT'),
    signOut: () => undefined,
  }),
}));

function renderAt(path: string) {
  return renderWithProviders(
    <Routes>
      <Route element={<StudentLayout />}>
        <Route path="/s/*" element={<h1>Сторінка студента</h1>} />
      </Route>
    </Routes>,
    { route: path },
  );
}

describe('StudentLayout', () => {
  it('відкриває потік подій кабінету: дзвіночок студента оновлюється одразу (inbox.changed)', () => {
    renderAt('/s');
    expect(live.useLiveConnection).toHaveBeenCalledWith(true);
  });

  it('шапка кабінету студента, вміст сторінки й нижні вкладки, без підвалу сайту', () => {
    renderAt('/s');
    expect(screen.getByRole('heading', { name: 'Сторінка студента' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Кабінет студента' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Основні розділи' })).toBeInTheDocument();
    expect(screen.queryByRole('contentinfo')).not.toBeInTheDocument();
    // знак веде на головну кабінету, а «Розклад коледжу» — на публічний розклад
    expect(screen.getByRole('link', { name: 'Розклад коледжу' })).toHaveAttribute('href', '/');
  });

  it('вміст тримає місце під нижніми вкладками й вирізом екрана', () => {
    renderAt('/s/grades');
    const main = screen.getByRole('main');
    expect(main).toHaveAttribute('id', 'main');
    expect(main.className).toContain('pb-[calc(var(--tabbar-height)+env(safe-area-inset-bottom)+1.5rem)]');
    expect(main.className).toContain('ps-[max(var(--page-gutter),env(safe-area-inset-left))]');
    expect(main.className).toContain('pe-[max(var(--page-gutter),env(safe-area-inset-right))]');
  });
});
