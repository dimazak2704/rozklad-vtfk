import { describe, expect, it, vi } from 'vitest';
import { sendWritesDirectly, SW_ROUTES_SOURCE } from './sw-routes';

/** Виконує сценарій так, як воркер: лише з тексту, без доступу до модуля. */
function installHandler(): (event: unknown) => void {
  const self = { addEventListener: vi.fn<(type: string, listener: (event: unknown) => void) => void>() };
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const run = new Function('self', SW_ROUTES_SOURCE) as (scope: unknown) => void;
  run(self);
  expect(self.addEventListener).toHaveBeenCalledWith('install', expect.any(Function));
  return self.addEventListener.mock.calls[0]![1];
}

describe('збереження йдуть повз Service Worker', () => {
  it('усі методи, що змінюють дані, ідуть у мережу; читання лишається воркеру', async () => {
    const addRoutes = vi.fn(() => Promise.resolve());
    const waitUntil = vi.fn<(done: Promise<unknown>) => void>();
    installHandler()({ addRoutes, waitUntil });
    expect(addRoutes).toHaveBeenCalledWith(
      ['POST', 'PUT', 'PATCH', 'DELETE'].map((requestMethod) => ({ condition: { requestMethod, urlPattern: '/api/*' }, source: 'network' })),
    );
    await expect(waitUntil.mock.calls[0]![0]).resolves.toBeUndefined();
  });

  it('браузер без addRoutes чи з відхиленим правилом усе одно встановлює воркер', async () => {
    const waitUntil = vi.fn<(done: Promise<unknown>) => void>();
    expect(() => sendWritesDirectly({ waitUntil })).not.toThrow();
    expect(waitUntil).not.toHaveBeenCalled();

    sendWritesDirectly({ addRoutes: () => Promise.reject(new TypeError('правило')), waitUntil });
    await expect(waitUntil.mock.calls[0]![0]).resolves.toBeUndefined();

    const broken = () => {
      throw new TypeError('правило');
    };
    expect(() => sendWritesDirectly({ addRoutes: broken, waitUntil })).not.toThrow();
  });
});
