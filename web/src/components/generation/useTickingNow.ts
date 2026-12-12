import { useEffect, useState } from 'react';
import { nowMs } from '@/lib/clock';

/**
 * Секундний такт, поки задача йде: «Минуло» в панелі й час у рядку історії рахують від одного годинника й тоді,
 * коли нових точок прогресу немає.
 */
export function useTickingNow(enabled: boolean): number {
  const [now, setNow] = useState(nowMs);
  useEffect(() => {
    if (!enabled) return undefined;
    const timer = setInterval(() => setNow(nowMs()), 1000);
    return () => clearInterval(timer);
  }, [enabled]);
  return now;
}
