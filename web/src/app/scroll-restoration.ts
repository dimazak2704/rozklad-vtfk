/** Where React Router keeps saved scroll offsets (the default storage key of ScrollRestoration). */
export const SCROLL_POSITIONS_KEY = 'react-router-scroll-positions';

/** The key React Router gives the first history entry of every document (history.state has no key yet). */
const FIRST_ENTRY_KEY = 'default';

/**
 * Ключ, під яким ScrollRestoration зберігає відступ запису історії (`getKey`).
 *
 * Перший запис кожного нового документа у вкладці має той самий ключ `default`, тож документи ділили б
 * один відступ: «Назад» на сторінку, яку браузер завантажує заново, відновлював відступ іншої сторінки.
 * Тому першому запису даємо ключ з адреси, а решті лишаємо їхній власний ключ.
 * Функція стабільна (поза компонентом): нова `getKey` на кожен рендер перепідписувала б роутер.
 */
export function scrollKey(location: { key: string; pathname: string; search: string }): string {
  return location.key === FIRST_ENTRY_KEY ? location.pathname + location.search : location.key;
}

/**
 * Свіже відкриття сторінки (посилання, введена адреса, закладка, нова вкладка) починається згори.
 *
 * Тому до першого рендеру забуваємо відступ поточного запису (той самий ключ, що дає `scrollKey`), якщо
 * документ завантажено заново. «Назад» і «Вперед» між документами та перезавантаження відступ зберігають;
 * виняток — перезавантаження головної: вона за цей час стає коротшою (курси згорнуті), і старий відступ
 * ховає відлік під шапкою.
 */
export function forgetScrollOnFreshLoad(): void {
  try {
    const entry = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    if (!entry || entry.type === 'back_forward') return;
    if (entry.type === 'reload' && window.location.pathname !== '/') return;
    const raw = sessionStorage.getItem(SCROLL_POSITIONS_KEY);
    if (!raw) return;
    const positions = JSON.parse(raw) as Record<string, number>;
    const key = scrollKey({
      key: (window.history.state as { key?: string } | null)?.key ?? FIRST_ENTRY_KEY,
      pathname: window.location.pathname,
      search: window.location.search,
    });
    if (!(key in positions)) return;
    delete positions[key];
    sessionStorage.setItem(SCROLL_POSITIONS_KEY, JSON.stringify(positions));
  } catch {
    // без sessionStorage (або з пошкодженим записом) відступів немає й відновлювати нічого
  }
}
