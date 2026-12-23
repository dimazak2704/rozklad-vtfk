import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { resetClock } from '@/lib/clock';
import { server } from '@/mocks/server';
import { resetMockStores } from '@/mocks/store';

// Файли з `// @vitest-environment node` (скрипти) не мають DOM — заглушки лише для jsdom
const hasDom = typeof window !== 'undefined';

// Мок-API (src/mocks): запит без обробника — помилка тесту, а не тихий похід у мережу
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  server.resetHandlers();
  resetMockStores();
  // годинник застосунку (переведений час стенда) — справжній у кожному тесті
  resetClock();
});
afterAll(() => server.close());

// sonner прибирає закрите сповіщення таймером на 200 мс і не знімає його разом зі сторінкою. Якщо файл на цьому
// закінчився, таймер спрацьовує вже без window, і прогін падає, хоч усі тести пройшли. Тож такий файл його дочікується.
const TOAST_REMOVAL_MS = 250;
const realSetTimeout = setTimeout;
let toastShown = false;
afterAll(async () => {
  if (toastShown) await new Promise((resolve) => realSetTimeout(resolve, TOAST_REMOVAL_MS));
});

afterEach(() => {
  if (!hasDom) return;
  toastShown ||= document.querySelector('[data-sonner-toast]') !== null;
  cleanup();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

if (hasDom) {
  // jsdom не має matchMedia, ResizeObserver, scrollIntoView — Radix і наші хуки їх викликають.
  // matchMedia — звичайна функція, а не vi.fn: vi.spyOn(window, 'matchMedia') тоді створює окремий шпигун, який
  // restoreAllMocks знімає. Шпигун на самому vi.fn лишав підмінену реалізацію в наступних тестах файлу.
  // Після кожного тесту повертаємо типову, хоч би тест підмінив її присвоєнням.
  if (!window.matchMedia) {
    const defaultMatchMedia = (query: string): MediaQueryList =>
      ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList;
    Object.defineProperty(window, 'matchMedia', { writable: true, configurable: true, value: defaultMatchMedia });
    afterEach(() => {
      window.matchMedia = defaultMatchMedia;
    });
  }

  class ResizeObserverStub {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  if (!('ResizeObserver' in window)) {
    Object.defineProperty(window, 'ResizeObserver', { writable: true, value: ResizeObserverStub });
  }

  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = function scrollIntoView() {};
  }
  if (!Element.prototype.hasPointerCapture) {
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.releasePointerCapture = () => {};
  }
}
