import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Role } from '@/api/types';
import { forbiddenAudience } from '@/pages/system/forbiddenAudience';
import { notify } from '@/components/ui/toast';
import { RoleGate, STUDENT_GATE_TOAST_ID } from './RoleGate';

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

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

/** Ворота на справжньому шляху й маршрут /s поруч: куди веде Navigate, видно з адреси. */
function renderAt(path: string, roles: readonly Role[], as: string[]) {
  current.roles = as;
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/s" element={<Where />} />
        <Route
          path="*"
          element={
            <RoleGate roles={roles}>
              <p>Вміст розділу</p>
            </RoleGate>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

describe('RoleGate: студент у розділі персоналу', () => {
  afterEach(() => vi.restoreAllMocks());

  it('кабінет викладача: повертає в /s з тостом «Цей розділ для викладачів», без сторінки 403', () => {
    const info = vi.spyOn(notify, 'info');
    renderAt('/me/journal', ['TEACHER', 'ADMIN'], ['STUDENT']);
    expect(screen.getByTestId('where')).toHaveTextContent('/s');
    expect(screen.queryByText('Вміст розділу')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    expect(info).toHaveBeenCalledWith('Цей розділ для викладачів', expect.objectContaining({ id: STUDENT_GATE_TOAST_ID }));
  });

  it('панель диспетчера: теж у /s, тост називає диспетчерів', () => {
    const info = vi.spyOn(notify, 'info');
    renderAt('/admin', ['ADMIN'], ['STUDENT']);
    expect(screen.getByTestId('where')).toHaveTextContent('/s');
    expect(info).toHaveBeenCalledWith('Цей розділ для диспетчерів', expect.objectContaining({ description: 'Повернули вас у кабінет студента.' }));
  });

  it('увійшов без жодної ролі: не в /s і без тосту, а пояснення 403', () => {
    const info = vi.spyOn(notify, 'info');
    renderAt('/admin', ['ADMIN'], []);
    expect(screen.queryByTestId('where')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Цей розділ для диспетчерів' })).toBeInTheDocument();
    expect(info).not.toHaveBeenCalled();
  });

  it('студент у своєму кабінеті бачить вміст', () => {
    renderAt('/s/grades', ['STUDENT'], ['STUDENT']);
    expect(screen.getByText('Вміст розділу')).toBeInTheDocument();
  });
});
