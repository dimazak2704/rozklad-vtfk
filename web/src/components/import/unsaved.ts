import { createContext, useContext, useEffect } from 'react';
import type { ReviewTab } from './decisions';

/**
 * Незбережене на вкладках перегляду імпорту: рішення щодо назв, параметри, рядки розпорядження. Знає про нього
 * сторінка: вона одна питає перед виходом (роутер тримає один блокувальник) і не дає застосувати імпорт без цих змін.
 */
export const UnsavedParts = createContext<(tab: ReviewTab, dirty: boolean) => void>(() => undefined);

/** Форма на вкладці `tab` повідомляє, чи є в ній незбережене; закрита форма більше нічого не тримає. */
export function useUnsavedPart(tab: ReviewTab, dirty: boolean): void {
  const report = useContext(UnsavedParts);
  useEffect(() => {
    if (!dirty) return undefined;
    report(tab, true);
    return () => report(tab, false);
  }, [report, tab, dirty]);
}
