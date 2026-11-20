import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import type { Role } from '@/api/types';
import { forbiddenAudience } from '@/pages/system/forbiddenAudience';
import { RoleGate } from './RoleGate';

const current = vi.hoisted(() => ({ roles: ['TEACHER'] as string[] }));

vi.mock('./useCurrentUser', () => ({
  useCurrentUser: () => ({
    status: 'authenticated',
    user: { name: 'Т. Тестовий' },
    isTeacher: current.roles.includes('TEACHER'),
    hasRole: (...roles: string[]) => roles.some((role) => current.roles.includes(role)),
    signOut: vi.fn(),
  }),
}));

function renderGate(roles: readonly Role[], as: string[]) {
  current.roles = as;
  return render(
    <MemoryRouter>
      <RoleGate roles={roles}>
        <p>Вміст розділу</p>
      </RoleGate>
    </MemoryRouter>,
  );
}

describe('RoleGate: пояснення без потрібної ролі', () => {
  it('викладач у кабінеті студента бачить, що розділ для студентів, а не для диспетчерів', () => {
    renderGate(['STUDENT'], ['TEACHER']);
    expect(screen.getByRole('heading', { level: 1, name: 'Цей розділ для студентів' })).toBeInTheDocument();
    expect(screen.getByText(/це не студентський обліковий запис\. Якщо ви студент, увійдіть своїм\./)).toBeInTheDocument();
    expect(screen.queryByText('Вміст розділу')).not.toBeInTheDocument();
  });

  it('вкладка називає відмову, а не сторінку за воротами', () => {
    document.title = 'Сторінку не знайдено — Розклад ВТФК';
    renderGate(['STUDENT'], ['TEACHER']);
    expect(document.title).toBe('Немає доступу — Розклад ВТФК');
  });

  it('викладач у панелі диспетчера бачить, що розділ для диспетчерів', () => {
    renderGate(['ADMIN'], ['TEACHER']);
    expect(screen.getByRole('heading', { level: 1, name: 'Цей розділ для диспетчерів' })).toBeInTheDocument();
    expect(screen.getByText(/заступника директора/)).toBeInTheDocument();
  });

  it('з потрібною роллю показує вміст', () => {
    renderGate(['TEACHER', 'ADMIN'], ['TEACHER']);
    expect(screen.getByText('Вміст розділу')).toBeInTheDocument();
  });

  it('аудиторія розділу з ролей його RoleGate', () => {
    expect(forbiddenAudience(['STUDENT'])).toBe('student');
    expect(forbiddenAudience(['TEACHER', 'ADMIN'])).toBe('teacher');
    expect(forbiddenAudience(['ADMIN'])).toBe('admin');
    expect(forbiddenAudience(['ADMIN', 'STUDENT'])).toBe('admin');
  });
});
