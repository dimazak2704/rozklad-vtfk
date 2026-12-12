import { describe, expect, it } from 'vitest';
import { serverBusyFallbackPlugin } from './server-busy-plugin';

type Plugin = typeof serverBusyFallbackPlugin;

/** Так плагін потрапляє в sw.js: workbox-build пише кожну функцію текстом, без змінних модуля навколо. */
function asInSw<K extends keyof Plugin>(name: K): Plugin[K] {
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  return (new Function(`return (${serverBusyFallbackPlugin[name].toString()});`) as () => Plugin[K])();
}

describe('serverBusyFallbackPlugin (Service Worker)', () => {
  it('звичайну відповідь пропускає як є, і 404 теж (це відповідь, а не збій)', async () => {
    const ok = new Response('{"days":[]}', { status: 200 });
    expect(await asInSw('fetchDidSucceed')({ response: ok })).toBe(ok);
    const missing = new Response('', { status: 404 });
    expect(await asInSw('fetchDidSucceed')({ response: missing })).toBe(missing);
  });

  it.each([429, 500, 502, 503, 504])('відповідь %i стає збоєм мережі, щоб NetworkFirst узяв копію з кешу', async (status) => {
    const busy = new Response('{"type":"urn:rozklad:problem:too-many-requests"}', { status });
    await expect(asInSw('fetchDidSucceed')({ response: busy })).rejects.toThrow(String(status));
  });

  it('без копії в кеші сторінка отримує саму відповідь сервера, а не збій мережі', async () => {
    const busy = new Response('ліміт', { status: 429, headers: { 'Retry-After': '1' } });
    const failure = await asInSw('fetchDidSucceed')({ response: busy }).catch((error: unknown) => error);
    // так NetworkFirst загортає збій, коли кешу немає
    const noResponse = Object.assign(new Error('no-response'), { details: { error: failure } });

    const answered = await asInSw('handlerDidError')({ error: noResponse });
    expect(answered).toBe(busy);
    expect(answered?.status).toBe(429);
    expect(await asInSw('handlerDidError')({ error: failure })).toBe(busy);
  });

  it('справжній збій мережі лишається збоєм', async () => {
    expect(await asInSw('handlerDidError')({ error: new TypeError('Failed to fetch') })).toBeUndefined();
    expect(await asInSw('handlerDidError')({})).toBeUndefined();
  });
});
