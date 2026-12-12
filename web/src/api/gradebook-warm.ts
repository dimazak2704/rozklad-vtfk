/**
 * Старт сторінки журналу (journal.routes.ts): окремий крихітний модуль, щоб реєстр маршрутів в оболонці не тягнув
 * код журналу. Його вантажить маршрут разом із кодом сторінки, і читання журналу йде паралельно з ним.
 */
import { hasStoredSession } from '@/auth/session';
import { warmGradebookAt } from './gradebook-query';
import { queryClient } from './queryClient';

/**
 * Читання журналу з поточної адреси, якщо в вкладці є сесія (без неї сторінка поведе на вхід сама, а запит без
 * токена лише дав би зайву 401).
 */
export function warmCurrentGradebook(pathname: string = window.location.pathname, signedIn: boolean = hasStoredSession()): void {
  if (signedIn) warmGradebookAt(queryClient, pathname);
}
