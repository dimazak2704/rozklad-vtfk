import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { NoTeacher } from './NoTeacher';

const viewer = vi.hoisted(() => ({ canManageSystem: false, isOffice: false }));
vi.mock('@/auth/useCurrentUser', () => ({ useCurrentUser: () => viewer }));

describe('кабінет без викладача: хто це виправить і куди йти далі', () => {
  beforeEach(() => Object.assign(viewer, { canManageSystem: false, isOffice: false }));

  it('викладача шле до адміністратора: повʼязує лише він', () => {
    renderWithProviders(<NoTeacher why="Побажання стосуються конкретного викладача." />);
    expect(
      screen.getByText('Побажання стосуються конкретного викладача. Попросіть адміністратора повʼязати ваш обліковий запис.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Розклад коледжу' })).toHaveAttribute('href', '/');
  });

  it('диспетчер сам цього не зробить — та сама порада й шлях до панелі', () => {
    viewer.isOffice = true;
    renderWithProviders(<NoTeacher />);
    expect(screen.getByText('Попросіть адміністратора повʼязати ваш обліковий запис.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'До панелі диспетчера' })).toHaveAttribute('href', '/admin');
  });

  it('адміністратора веде одразу в «Доступи»', () => {
    Object.assign(viewer, { canManageSystem: true, isOffice: true });
    renderWithProviders(<NoTeacher />);
    expect(screen.queryByText(/Попросіть/)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Відкрити «Доступи»' })).toHaveAttribute('href', '/admin/access');
  });
});
