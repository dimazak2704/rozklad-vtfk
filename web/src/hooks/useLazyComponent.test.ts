import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useLazyComponent } from './useLazyComponent';

const Panel = () => null;

describe('useLazyComponent', () => {
  it('нічого не вантажить, доки компонент не потрібен; потім — один раз і лишає його', async () => {
    const load = vi.fn(() => Promise.resolve(Panel));
    const { result, rerender } = renderHook(({ wanted }) => useLazyComponent(load, wanted), { initialProps: { wanted: false } });
    expect(load).not.toHaveBeenCalled();
    expect(result.current.Component).toBeNull();

    rerender({ wanted: true });
    await waitFor(() => expect(result.current.Component).toBe(Panel));
    rerender({ wanted: false });
    expect(result.current.Component).toBe(Panel);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('збій завантаження — `failed`, а не помилка, що зламала б усю сторінку', async () => {
    const load = vi.fn(() => Promise.reject(new Error('Failed to fetch dynamically imported module')));
    const { result } = renderHook(() => useLazyComponent(load, true));
    await waitFor(() => expect(result.current.failed).toBe(true));
    expect(result.current.Component).toBeNull();
    await act(() => Promise.resolve());
    expect(load).toHaveBeenCalledTimes(1);
  });
});
