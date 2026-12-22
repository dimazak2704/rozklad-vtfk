import { useCallback, useLayoutEffect, useRef } from 'react';
import { useLocation } from 'react-router';

/**
 * Крок углиб з новим записом історії — але не двічі тим самим. Подвійний клік чи швидкий подвійний дотик
 * інакше додає два однакові записи: перше «Назад» лишає людину на тому самому місці, а кнопки, що повертають
 * через navigate(-1) («Усі відсутні», закриття шторки), здаються мертвими.
 *
 * `currentSearch` — рядок параметрів адреси, яку зараз показує сторінка. Повертає перевірку: `true` — цей
 * рядок варто додати в історію; `false` — адреса вже така або перехід на неї щойно пішов (роутер ще не
 * встиг перемалювати сторінку, а другий клік уже прийшов).
 */
export function usePushOnce(currentSearch: string): (nextSearch: string) => boolean {
  const { key } = useLocation();
  const current = useRef(currentSearch);
  const pending = useRef<string | null>(null);
  useLayoutEffect(() => {
    current.current = currentSearch;
  });
  // будь-яка нова адреса (зокрема «Назад» до попереднього рівня) — знову можна йти углиб тим самим кроком
  useLayoutEffect(() => {
    pending.current = null;
  }, [key]);

  return useCallback((nextSearch: string) => {
    const next = normalize(nextSearch);
    if (next === normalize(current.current) || next === pending.current) return false;
    pending.current = next;
    return true;
  }, []);
}

function normalize(search: string): string {
  return new URLSearchParams(search).toString();
}
