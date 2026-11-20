import { useEffect } from 'react';

const SITE = 'Розклад ВТФК';

/**
 * Уточнює заголовок вкладки («4КІ1 — розклад групи — Розклад ВТФК»). Ефект сторінки виконується після
 * ефекту оболонки (RootLayout), тож уточнення не перезаписується; null — лишити заголовок маршруту.
 * `refreshKey` (наприклад, адреса) повторює уточнення, коли оболонка переписала заголовок, а сам він не змінився.
 */
export function useDocumentTitle(title: string | null | undefined, refreshKey?: string): void {
  useEffect(() => {
    // головна просить саме імʼя сайту — без «Розклад ВТФК — Розклад ВТФК»
    if (title) document.title = title === SITE ? SITE : `${title} — ${SITE}`;
  }, [title, refreshKey]);
}
