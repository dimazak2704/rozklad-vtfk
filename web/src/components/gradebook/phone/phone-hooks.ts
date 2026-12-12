import { useEffect, useRef, useState, type TouchEvent } from 'react';
import type { CellShown } from './phone-shared';
import { swipeDirection } from './phone-model';

/** Рядок для читача екрана: «5, «н» — відсутній, ще не записано». */
export function cellSpoken({ entry, mark, label, pending, failed }: CellShown): string {
  const parts: string[] = [];
  if (entry?.grade !== null && entry?.grade !== undefined) parts.push(String(entry.grade));
  if (mark) parts.push(`«${mark.code}» — ${mark.meaning}`);
  if (parts.length === 0) parts.push('порожньо');
  if (label) parts.push(`мітка «${label.name}»`);
  if (entry?.comment) parts.push(`коментар: ${entry.comment}`);
  if (failed) parts.push('не записано');
  else if (pending) parts.push('ще не записано');
  return parts.join(', ');
}

/**
 * Горизонтальний свайп по списку: −1 — попередній, 1 — наступний. Вертикальна прокрутка й мультидотик не рахуються.
 */
export function useSwipe(onSwipe: (direction: -1 | 1) => void) {
  const start = useRef<{ x: number; y: number } | null>(null);
  return {
    onTouchStart: (event: TouchEvent) => {
      const touch = event.touches[0];
      start.current = event.touches.length === 1 && touch ? { x: touch.clientX, y: touch.clientY } : null;
    },
    onTouchEnd: (event: TouchEvent) => {
      const from = start.current;
      start.current = null;
      const touch = event.changedTouches[0];
      if (!from || !touch) return;
      const direction = swipeDirection(touch.clientX - from.x, touch.clientY - from.y);
      if (direction !== 0) onSwipe(direction);
    },
    onTouchCancel: () => {
      start.current = null;
    },
  };
}

/** Скільки тримати «щойно записано» на рядку: стільки триває тонування `anim-arrive`. */
const LANDED_MS = 1800;

/**
 * Клітинки, чий запис щойно підтвердив сервер (були в черзі, вийшли без відмови): рядок один раз ледь
 * тонується, щоб око знайшло, куди лягла оцінка, коли шторка закрилась.
 */
export function useLanded(pendingKeys: ReadonlySet<string>, failedKeys: ReadonlySet<string>): ReadonlySet<string> {
  const previous = useRef<ReadonlySet<string>>(pendingKeys);
  const timers = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const [landed, setLanded] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    const done = [...previous.current].filter((key) => !pendingKeys.has(key) && !failedKeys.has(key));
    previous.current = pendingKeys;
    if (done.length === 0) return;
    setLanded((current) => new Set([...current, ...done]));
    // таймер кожної партії живе сам по собі: наступний запис не скасовує зняття тонування з попереднього
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      setLanded((current) => {
        const next = new Set(current);
        for (const key of done) next.delete(key);
        return next;
      });
    }, LANDED_MS);
    timers.current.add(timer);
  }, [pendingKeys, failedKeys]);
  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending) clearTimeout(timer);
      pending.clear();
    };
  }, []);
  return landed;
}
