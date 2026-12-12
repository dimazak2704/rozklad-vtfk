import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { navFor } from './routes';
import { useNavContext } from './useNavContext';

const current = vi.hoisted(() => ({ roles: ['TEACHER'] as string[] }));
vi.mock('@/auth/useCurrentUser', () => ({ useCurrentUser: () => ({ roles: current.roles }) }));

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe('useNavContext', () => {
  it('куратор після завантаження /api/me бачить «Мою групу» (nav.when)', async () => {
    current.roles = ['TEACHER'];
    const { result } = renderHook(() => useNavContext(), { wrapper });
    expect(navFor('teacher', result.current).map((r) => r.id)).not.toContain('curator-home');
    await waitFor(() => expect(result.current.me?.extensions?.curatedGroups?.length).toBeGreaterThan(0));
    expect(navFor('teacher', result.current).map((r) => r.id)).toContain('curator-home');
  });

  it('без входу профіль не питаємо', () => {
    current.roles = [];
    const { result } = renderHook(() => useNavContext(), { wrapper });
    expect(result.current).toEqual({ roles: [], me: null });
  });
});
