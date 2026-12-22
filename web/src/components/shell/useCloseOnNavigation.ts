import { useEffect, useRef } from 'react';
import { NavigationType, useLocation, useNavigationType } from 'react-router';

/**
 * Закриває меню чи панель, коли змінилась адреса: «Назад» і «Вперед» браузера, посилання, пошук. Власних
 * записів в історію оверлеї не додають. Заміна параметрів тієї самої сторінки (фільтр таблиці) — не перехід.
 */
export function useCloseOnNavigation(close: () => void): void {
  const { key, pathname } = useLocation();
  const type = useNavigationType();
  const seen = useRef({ key, pathname });

  useEffect(() => {
    const previous = seen.current;
    if (previous.key === key) return;
    seen.current = { key, pathname };
    if (type === NavigationType.Replace && previous.pathname === pathname) return;
    close();
  }, [key, pathname, type, close]);
}
