/**
 * Код з листка приходить у фрагменті адреси (`/claim#7KD2MQX4PA`): фрагмент не йде на сервер і в Referer. Сторінка
 * читає його один раз і одразу прибирає з адресного рядка й історії (`replaceState`), щоб код не лишився у вкладці,
 * історії браузера чи на знімку екрана.
 */
let taken: string | null = null;

/**
 * Забирає код із фрагмента й очищає адресу. Повторний виклик у тому самому кадрі (StrictMode двічі викликає
 * ініціалізатор стану) отримує той самий код; наступний відкриття `/claim` без фрагмента — вже нічого.
 */
export function takeFragmentCode(location: Pick<Location, 'hash' | 'pathname' | 'search'> = window.location, history: Pick<History, 'replaceState' | 'state'> = window.history): string | null {
  const hash = location.hash.replace(/^#/, '');
  if (hash) {
    let code: string;
    try {
      code = decodeURIComponent(hash);
    } catch {
      code = hash;
    }
    // параметри теж прибираємо: сторінці вони не потрібні, а адреса лишається просто /claim
    history.replaceState(history.state, '', location.pathname);
    taken = code.trim() || null;
    queueMicrotask(() => {
      taken = null;
    });
    return taken;
  }
  return taken;
}
