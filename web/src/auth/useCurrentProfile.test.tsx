import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { curatedGroupsOf, studentOf } from '@/api/me';
import type { MeProfile } from '@/app/routes/model';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { useCurrentProfile } from './useCurrentProfile';

const current = vi.hoisted(() => ({ status: 'authenticated', roles: ['STUDENT'] as string[] }));

vi.mock('./useCurrentUser', () => ({
  useCurrentUser: () => ({
    status: current.status,
    user: current.status === 'authenticated' ? { name: 'Тест', username: 'student1' } : null,
    roles: current.roles,
    isAdmin: current.roles.includes('ADMIN'),
    isTeacher: current.roles.includes('TEACHER'),
    isStudent: current.roles.includes('STUDENT'),
    hasRole: (...roles: string[]) => roles.some((r) => current.roles.includes(r)),
  }),
}));

const GROUP = '7d1b3c1e-0000-4000-8000-000000000001';
const STUDENT: MeProfile = {
  userId: 'a0000000-0000-4000-8000-000000000101',
  username: 'student1',
  roles: ['STUDENT'],
  teacher: null,
  extensions: { student: { id: 's-1', groupId: GROUP, groupCode: '4КІ1', subgroups: [2, 1, 1, 0] } },
};

function renderProfile(as: 'authenticated' | 'anonymous', roles: string[], me?: MeProfile | Response) {
  current.status = as;
  current.roles = roles;
  const calls = { count: 0 };
  server.use(
    http.get(apiPath('/me'), () => {
      calls.count += 1;
      return me instanceof Response ? me : HttpResponse.json(me);
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const view = renderHook(() => useCurrentProfile(), {
    wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  return { ...view, calls };
}

describe('useCurrentProfile', () => {
  it('студент: група й підгрупи з extensions.student, підгрупи без повторів і нуля', async () => {
    const { result } = renderProfile('authenticated', ['STUDENT'], STUDENT);
    expect(result.current.profilePending).toBe(true);
    await waitFor(() => expect(result.current.student).not.toBeNull());
    expect(result.current.student).toEqual({ id: 's-1', groupId: GROUP, groupCode: '4КІ1', subgroups: [1, 2] });
    expect(result.current.isStudent).toBe(true);
    expect(result.current.isCurator).toBe(false);
    expect(result.current.curatedGroups).toEqual([]);
  });

  it('студент без розширення (core ще не привʼязав) — student null, без помилки', async () => {
    const { result } = renderProfile('authenticated', ['STUDENT'], { ...STUDENT, extensions: undefined });
    await waitFor(() => expect(result.current.profilePending).toBe(false));
    expect(result.current.student).toBeNull();
    expect(result.current.profileError).toBeNull();
  });

  it('куратор — похідна роль з extensions.curatedGroups; студентом викладач не стає', async () => {
    const teacher: MeProfile = {
      userId: 'u-2',
      username: 'krentsin',
      roles: ['TEACHER'],
      extensions: { curatedGroups: [{ id: GROUP, code: '4КІ1' }], student: STUDENT.extensions?.student },
    };
    const { result } = renderProfile('authenticated', ['TEACHER'], teacher);
    await waitFor(() => expect(result.current.isCurator).toBe(true));
    expect(result.current.curatedGroups).toEqual([{ id: GROUP, code: '4КІ1' }]);
    expect(result.current.student).toBeNull();
  });

  it('помилка профілю видна, а повтор питає сервер ще раз', async () => {
    const { result, calls } = renderProfile('authenticated', ['STUDENT'], problem({ status: 503, detail: 'Сервіс недоступний' }));
    await waitFor(() => expect(result.current.profileError).not.toBeNull());
    expect(result.current.student).toBeNull();
    result.current.refetchProfile();
    await waitFor(() => expect(calls.count).toBe(2));
  });

  it('гість /api/me не питає', () => {
    const { result, calls } = renderProfile('anonymous', [], STUDENT);
    expect(result.current.profilePending).toBe(false);
    expect(result.current.me).toBeNull();
    expect(calls.count).toBe(0);
  });
});

describe('розбір розширень профілю', () => {
  it('неповний студент (без групи) — не студент', () => {
    const broken = { ...STUDENT, extensions: { student: { id: 's-1', groupCode: '4КІ1', subgroups: [1] } } } as unknown as MeProfile;
    expect(studentOf(broken)).toBeNull();
    expect(studentOf(null)).toBeNull();
  });

  it('підгрупи не масивом — порожньо (весь день групи), а не падіння', () => {
    const odd = { ...STUDENT, extensions: { student: { id: 's-1', groupId: GROUP, groupCode: '4КІ1', subgroups: null } } } as unknown as MeProfile;
    expect(studentOf(odd)?.subgroups).toEqual([]);
  });

  it('кураторські групи без id чи коду відкидаються', () => {
    const me = { ...STUDENT, extensions: { curatedGroups: [{ id: GROUP, code: '4КІ1' }, { code: 'X' }, null] } } as unknown as MeProfile;
    expect(curatedGroupsOf(me)).toEqual([{ id: GROUP, code: '4КІ1' }]);
    expect(curatedGroupsOf(undefined)).toEqual([]);
  });
});
