import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, useNavigate } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { useCloseOnNavigation } from './useCloseOnNavigation';

function setup() {
  const close = vi.fn();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={['/admin', '/admin/changes']} initialIndex={1}>
      {children}
    </MemoryRouter>
  );
  const { result } = renderHook(
    () => {
      useCloseOnNavigation(close);
      return useNavigate();
    },
    { wrapper },
  );
  return { close, go: (...args: [number] | [string, { replace?: boolean }?]) => act(async () => {
    if (typeof args[0] === 'number') await result.current(args[0]);
    else await result.current(args[0], args[1]);
  }) };
}

describe('useCloseOnNavigation', () => {
  it('при відкритті не закриває, а «Назад» і посилання закривають', async () => {
    const { close, go } = setup();
    expect(close).not.toHaveBeenCalled();
    await go(-1);
    expect(close).toHaveBeenCalledTimes(1);
    await go('/admin/settings');
    expect(close).toHaveBeenCalledTimes(2);
  });

  it('фільтр у тій самій адресі не закриває, а переадресація на іншу сторінку закриває', async () => {
    const { close, go } = setup();
    await go('/admin/changes?q=1', { replace: true });
    expect(close).not.toHaveBeenCalled();
    await go('/login', { replace: true });
    expect(close).toHaveBeenCalledTimes(1);
  });
});
