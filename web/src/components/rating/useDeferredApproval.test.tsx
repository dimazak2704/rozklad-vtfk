import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClaimDto } from '@/api/rating';
import { notify } from '@/components/ui';
import { useDeferredApproval } from './useDeferredApproval';

const claim = (id: string) => ({ id, version: 0 }) as ClaimDto;

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useDeferredApproval', () => {
  it('hides the claim at once and sends it only after the undo window', async () => {
    const send = vi.fn(() => Promise.resolve());
    const { result } = renderHook(() => useDeferredApproval(send, 100));
    act(() => result.current.approve(claim('a'), 'Погоджено'));
    expect(result.current.hidden.has('a')).toBe(true);
    expect(send).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('undo cancels the request and shows the claim again; a second tap is ignored', () => {
    const undo = vi.spyOn(notify, 'undo');
    const send = vi.fn(() => Promise.resolve());
    const { result } = renderHook(() => useDeferredApproval(send, 100));
    act(() => result.current.approve(claim('a'), 'Погоджено'));
    act(() => result.current.approve(claim('a'), 'Погоджено'));
    expect(undo).toHaveBeenCalledTimes(1);
    act(() => {
      undo.mock.calls[0]![1].onUndo();
    });
    expect(result.current.hidden.has('a')).toBe(false);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('brings the claim back and reports when the server refuses', async () => {
    const error = vi.spyOn(notify, 'error');
    const failure = new Error('409');
    const { result } = renderHook(() => useDeferredApproval(() => Promise.reject(failure), 100));
    act(() => result.current.approve(claim('a'), 'Погоджено'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(result.current.hidden.has('a')).toBe(false);
    expect(error).toHaveBeenCalledWith(failure, 'Заявку не погоджено');
  });

  it('sends what is still waiting when the page unmounts', () => {
    const send = vi.fn(() => Promise.resolve());
    const { result, unmount } = renderHook(() => useDeferredApproval(send, 100));
    act(() => result.current.approve(claim('a'), 'Погоджено'));
    unmount();
    expect(send).toHaveBeenCalledWith(claim('a'));
    vi.advanceTimersByTime(200);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
