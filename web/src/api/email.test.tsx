import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { useEmailPreferences, useUpdateEmailPreferences } from './email';
import { notifyPreferenceKeys } from './notify-preferences';

vi.mock('@/auth/userManager', () => ({ getAccessToken: () => Promise.resolve(null) }));

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const hook = renderHook(() => ({ prefs: useEmailPreferences(), update: useUpdateEmailPreferences() }), { wrapper });
  return { client, hook };
}

describe('useUpdateEmailPreferences', () => {
  it('кілька швидких натискань ідуть по черзі з новою версією й не ловлять власний 409', async () => {
    const { client, hook } = setup();
    await waitFor(() => expect(hook.result.current.prefs.data).toBeDefined());
    const errors = vi.fn();

    act(() => {
      hook.result.current.update.mutate({ enabled: false }, { onError: errors });
      hook.result.current.update.mutate({ enabled: true }, { onError: errors });
      hook.result.current.update.mutate({ enabled: false }, { onError: errors });
    });

    await waitFor(() => expect(client.isMutating()).toBe(0));
    expect(errors).not.toHaveBeenCalled();
    expect(hook.result.current.prefs.data?.enabled).toBe(false);
    expect(hook.result.current.prefs.data?.version).toBe(3);
  });

  it('після збереження перечитує спільні налаштування сповіщень', async () => {
    const { client, hook } = setup();
    await waitFor(() => expect(hook.result.current.prefs.data).toBeDefined());
    const spy = vi.spyOn(client, 'invalidateQueries');

    await act(() => hook.result.current.update.mutateAsync({ enabled: false }));

    expect(spy.mock.calls.map(([filters]) => filters?.queryKey)).toContainEqual(notifyPreferenceKeys.all);
  });
});
