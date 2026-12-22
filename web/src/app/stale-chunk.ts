/**
 * Сайт оновили, поки вкладка була відкрита: частини коду з новими хешами є, старих уже немає, і перехід на
 * сторінку, яку ще не відкривали, падає на завантаженні частини. Vite кидає `vite:preloadError` — один раз
 * перезавантажуємо сторінку, щоб узяти свіжий index.html. Позначка в sessionStorage не дає зациклитись.
 *
 * Без мережі частина коду теж не вантажиться, але перезавантаження лише замінило б застосунок сторінкою
 * браузера «немає інтернету»: тоді помилку лишаємо межі маршруту (RouteErrorPage), а позначку не витрачаємо.
 */
const RELOADED_KEY = 'rozklad.reloadedAfterUpdate';

export function reloadOnStaleChunk(reload: () => void = () => window.location.reload()): () => void {
  const onPreloadError = (event: Event) => {
    if (!navigator.onLine) return;
    if (sessionStorage.getItem(RELOADED_KEY)) return;
    sessionStorage.setItem(RELOADED_KEY, '1');
    event.preventDefault();
    reload();
  };
  const onLoad = () => {
    // сторінка завантажилась нормально — наступне оновлення сайту знову може перезавантажити її раз
    window.setTimeout(() => sessionStorage.removeItem(RELOADED_KEY), 10_000);
  };
  window.addEventListener('vite:preloadError', onPreloadError);
  window.addEventListener('load', onLoad);
  return () => {
    window.removeEventListener('vite:preloadError', onPreloadError);
    window.removeEventListener('load', onLoad);
  };
}
