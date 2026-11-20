import { act, renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/errors';
import { server } from '@/mocks/server';
import { downloadFile, fetchFile, isIos, saveFile, useObjectUrl, type ObjectUrlState } from './files';

vi.mock('@/auth/userManager', () => ({ getAccessToken: vi.fn(() => Promise.resolve('token-1')) }));

const created: string[] = [];
const revoked: string[] = [];

function setMatchMedia(coarse: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: coarse && query === '(pointer: coarse)',
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}

function setNavigator(props: Partial<Record<'userAgent' | 'platform' | 'maxTouchPoints' | 'share' | 'canShare', unknown>>) {
  for (const [key, value] of Object.entries(props)) {
    Object.defineProperty(navigator, key, { configurable: true, value });
  }
}

const DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0';
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1';

beforeEach(() => {
  let n = 0;
  created.length = 0;
  revoked.length = 0;
  URL.createObjectURL = vi.fn(() => {
    const url = `blob:test/${++n}`;
    created.push(url);
    return url;
  });
  URL.revokeObjectURL = vi.fn((url: string) => void revoked.push(url));
  setMatchMedia(false);
  setNavigator({ userAgent: DESKTOP_UA, platform: 'Win32', maxTouchPoints: 0, share: undefined, canShare: undefined });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('fetchFile', () => {
  it('sends the bearer token and returns the blob, file name and headers', async () => {
    let auth: string | null = null;
    server.use(
      http.get('/api/admin/reports/jobs/j1/file', ({ request }) => {
        auth = request.headers.get('Authorization');
        return new HttpResponse('PK-docx', {
          headers: {
            'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'Content-Disposition': "attachment; filename*=UTF-8''%D0%A1%D0%BF%D0%B8%D1%81%D0%BE%D0%BA.docx",
            'X-Page-Count': '2',
          },
        });
      }),
    );
    const file = await fetchFile('/admin/reports/jobs/j1/file');
    expect(auth).toBe('Bearer token-1');
    expect(file.fileName).toBe('Список.docx');
    expect(file.headers.get('X-Page-Count')).toBe('2');
    expect(await file.blob.text()).toBe('PK-docx');
  });

  it('posts a JSON body', async () => {
    let body: unknown = null;
    server.use(
      http.post('/api/admin/reports/group-roster', async ({ request }) => {
        body = await request.json();
        return new HttpResponse('x', { status: 200 });
      }),
    );
    await fetchFile('/admin/reports/group-roster', { method: 'POST', query: { format: 'docx' }, body: { groupId: 'g1' } });
    expect(body).toEqual({ groupId: 'g1' });
  });

  it('turns a ProblemDetail into an ApiError with the Ukrainian detail and code', async () => {
    server.use(
      http.post('/api/admin/reports/group-roster', () =>
        HttpResponse.json(
          { status: 503, detail: 'Конвертер PDF зараз недоступний.', code: 'CONVERTER_UNAVAILABLE' },
          { status: 503, headers: { 'Content-Type': 'application/problem+json' } },
        ),
      ),
    );
    const error = await fetchFile('/admin/reports/group-roster', { method: 'POST' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(503);
    expect((error as ApiError).code).toBe('CONVERTER_UNAVAILABLE');
    expect((error as ApiError).message).toBe('Конвертер PDF зараз недоступний.');
  });

  it('reports a network failure and an abort as distinct kinds', async () => {
    server.use(http.get('/api/x', () => HttpResponse.error()));
    await expect(fetchFile('/x')).rejects.toMatchObject({ kind: 'network' });
    const controller = new AbortController();
    controller.abort();
    await expect(fetchFile('/x', { signal: controller.signal })).rejects.toMatchObject({ kind: 'aborted' });
  });
});

describe('useObjectUrl', () => {
  it('creates an object URL and revokes it on unmount', async () => {
    server.use(http.get('/api/p.png', () => new HttpResponse('png', { headers: { 'Content-Type': 'image/png', 'X-Page-Count': '3' } })));
    const { result, unmount } = renderHook(() => useObjectUrl('/p.png'));
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.url).toBe('blob:test/1'));
    expect(result.current.file?.headers.get('X-Page-Count')).toBe('3');
    expect(revoked).toEqual([]);
    unmount();
    expect(revoked).toEqual(['blob:test/1']);
  });

  it('revokes the previous URL when the address changes', async () => {
    server.use(http.get('/api/:name', () => new HttpResponse('png', { headers: { 'Content-Type': 'image/png' } })));
    const { result, rerender } = renderHook<ObjectUrlState, { url: string | null }>(({ url }) => useObjectUrl(url), { initialProps: { url: '/a.png' } });
    await waitFor(() => expect(result.current.url).toBe('blob:test/1'));
    rerender({ url: '/b.png' });
    await waitFor(() => expect(result.current.url).toBe('blob:test/2'));
    expect(revoked).toEqual(['blob:test/1']);
    rerender({ url: null });
    expect(revoked).toEqual(['blob:test/1', 'blob:test/2']);
    expect(result.current).toMatchObject({ url: null, loading: false, error: null });
  });

  it('keeps the error and loads again on retry', async () => {
    let calls = 0;
    server.use(
      http.get('/api/p.png', () => {
        calls += 1;
        return calls === 1 ? HttpResponse.json({ detail: 'Немає' }, { status: 503 }) : new HttpResponse('png');
      }),
    );
    const { result } = renderHook(() => useObjectUrl('/p.png'));
    await waitFor(() => expect(result.current.error).toBeInstanceOf(ApiError));
    expect(created).toEqual([]);
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.url).toBe('blob:test/1'));
    expect(result.current.error).toBeNull();
  });
});

describe('saveFile', () => {
  it('downloads through an <a download> link on a desktop and revokes the URL later', async () => {
    vi.useFakeTimers();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe('Список групи 4КІ1.docx');
      expect(this.href).toBe('blob:test/1');
    });
    await expect(saveFile(new Blob(['x']), 'Список групи 4КІ1.docx')).resolves.toBe('downloaded');
    expect(click).toHaveBeenCalledOnce();
    expect(document.querySelector('a[download]')).toBeNull();
    expect(revoked).toEqual([]);
    vi.advanceTimersByTime(10_000);
    expect(revoked).toEqual(['blob:test/1']);
  });

  it('opens the system share sheet with the file on a phone', async () => {
    setMatchMedia(true);
    const share = vi.fn(async () => {});
    setNavigator({ share, canShare: vi.fn(() => true) });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click');
    await expect(saveFile(new Blob(['x'], { type: 'application/pdf' }), 'Список.pdf')).resolves.toBe('shared');
    const [data] = share.mock.calls[0] as unknown as [ShareData];
    expect(data.files?.[0]?.name).toBe('Список.pdf');
    expect(data.files?.[0]?.type).toBe('application/pdf');
    expect(click).not.toHaveBeenCalled();
  });

  it('treats a dismissed share sheet as cancelled, without a download', async () => {
    setMatchMedia(true);
    setNavigator({ share: vi.fn(async () => Promise.reject(new DOMException('dismissed', 'AbortError'))), canShare: () => true });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click');
    await expect(saveFile(new Blob(['x']), 'a.pdf')).resolves.toBe('cancelled');
    expect(click).not.toHaveBeenCalled();
  });

  it('falls back to a download when the share sheet is refused (gesture expired)', async () => {
    setMatchMedia(true);
    setNavigator({ share: vi.fn(async () => Promise.reject(new DOMException('no gesture', 'NotAllowedError'))), canShare: () => true });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await expect(saveFile(new Blob(['x']), 'a.pdf')).resolves.toBe('downloaded');
    expect(click).toHaveBeenCalledOnce();
  });

  it('does not use the share sheet with a mouse even when the browser supports it', async () => {
    const share = vi.fn(async () => {});
    setNavigator({ share, canShare: () => true });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await expect(saveFile(new Blob(['x']), 'a.docx')).resolves.toBe('downloaded');
    expect(share).not.toHaveBeenCalled();
  });

  it('opens the blob in a new tab on iOS Safari without file sharing', async () => {
    setMatchMedia(true);
    setNavigator({ userAgent: IPHONE_UA, platform: 'iPhone', maxTouchPoints: 5 });
    const tab = { opener: {}, location: { href: '' }, document: { title: '' }, closed: false, close: vi.fn() };
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    await expect(saveFile(new Blob(['x']), 'a.xlsx')).resolves.toBe('opened');
    expect(open).toHaveBeenCalledWith('', '_blank');
    expect(tab.location.href).toBe('blob:test/1');
    expect(tab.opener).toBeNull();
  });

  it('downloads on iOS when the new tab is blocked', async () => {
    setNavigator({ userAgent: IPHONE_UA, platform: 'iPhone', maxTouchPoints: 5 });
    vi.spyOn(window, 'open').mockReturnValue(null);
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await expect(saveFile(new Blob(['x']), 'a.xlsx')).resolves.toBe('downloaded');
    expect(click).toHaveBeenCalledOnce();
  });
});

describe('isIos', () => {
  it('recognises an iPad that reports itself as a Mac', () => {
    expect(isIos({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 5 } as Navigator)).toBe(true);
    expect(isIos({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 0 } as Navigator)).toBe(false);
  });
});

describe('downloadFile', () => {
  it('uses the server file name and falls back to the given one', async () => {
    server.use(
      http.get('/api/f1', () => new HttpResponse('x', { headers: { 'Content-Disposition': 'attachment; filename="server.docx"' } })),
      http.get('/api/f2', () => new HttpResponse('x')),
    );
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
    await downloadFile('/f1', 'fallback.docx');
    await downloadFile('/f2', 'fallback.docx');
    expect(names).toEqual(['server.docx', 'fallback.docx']);
  });

  it('opens the iOS tab before the request and closes it when the request fails', async () => {
    setNavigator({ userAgent: IPHONE_UA, platform: 'iPhone', maxTouchPoints: 5 });
    const tab = { opener: {}, location: { href: '' }, document: { title: '' }, closed: false, close: vi.fn() };
    const order: string[] = [];
    vi.spyOn(window, 'open').mockImplementation(() => {
      order.push('open');
      return tab as unknown as Window;
    });
    server.use(
      http.get('/api/ok', () => {
        order.push('request');
        return new HttpResponse('x');
      }),
      http.get('/api/bad', () => HttpResponse.json({ detail: 'Помилка' }, { status: 500 })),
    );
    await expect(downloadFile('/ok', 'a.pdf')).resolves.toBe('opened');
    expect(order).toEqual(['open', 'request']);
    expect(tab.location.href).toBe('blob:test/1');

    await expect(downloadFile('/bad', 'a.pdf')).rejects.toBeInstanceOf(ApiError);
    expect(tab.close).toHaveBeenCalledOnce();
  });

  it('does not save into a tab the person already closed', async () => {
    setNavigator({ userAgent: IPHONE_UA, platform: 'iPhone', maxTouchPoints: 5 });
    const tab = { opener: {}, location: { href: '' }, document: { title: '' }, closed: true, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    server.use(http.get('/api/ok', () => new HttpResponse('x')));
    await expect(downloadFile('/ok', 'a.pdf')).resolves.toBe('cancelled');
    expect(created).toEqual([]);
  });
});
