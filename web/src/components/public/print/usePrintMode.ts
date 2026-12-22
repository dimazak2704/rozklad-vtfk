import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { loadedQrCode, loadQrCode } from '../qr-code';

/** Що друкувати: тиждень (A4 альбомно) або табличку з QR-кодом на двері (A4 книжково). */
export type PrintMode = 'week' | 'door';

/** Скільки друк чекає на бібліотеку QR-кодів: без неї аркуш теж придатний, лише з адресою замість коду. */
const QR_WAIT_MS = 3000;

/**
 * Друк сторінки розкладу. За замовчуванням (і для Ctrl+P) друкується тиждень; табличка на двері —
 * лише за явним вибором, після друку аркуш повертається до тижня. `page` — адреса сторінки, коли той самий компонент
 * показує то одного викладача, то іншого: перехід між ними теж скасовує друк, що чекає.
 */
export function usePrintMode(page?: string): { mode: PrintMode; print: (mode: PrintMode) => void } {
  const [mode, setMode] = useState<PrintMode>('week');
  // що надрукувати, коли завантажиться бібліотека: повторний клік лише змінює вибір, а вихід зі сторінки скасовує друк
  const waiting = useRef<PrintMode | null>(null);
  useEffect(
    () => () => {
      waiting.current = null;
    },
    [page],
  );
  const print = useCallback((requested: PrintMode) => {
    const show = (next: PrintMode) => {
      waiting.current = null;
      // аркуш має бути в DOM до того, як браузер зробить знімок сторінки для друку
      flushSync(() => setMode(next));
      window.addEventListener('afterprint', () => setMode('week'), { once: true });
      window.print();
    };
    if (loadedQrCode()) {
      show(requested);
      return;
    }
    const alreadyWaiting = waiting.current !== null;
    waiting.current = requested;
    if (alreadyWaiting) return;
    const timeout = new Promise((resolve) => window.setTimeout(resolve, QR_WAIT_MS));
    void Promise.race([loadQrCode().catch(() => undefined), timeout]).then(() => {
      if (waiting.current !== null) show(waiting.current);
    });
  }, []);
  return { mode, print };
}
