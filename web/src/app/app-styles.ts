/**
 * Стилі застосунку (≈160 КБ CSS) не блокують перше малювання. Посилання на них додає вбудований скрипт старту
 * (index.html, src/app/boot.ts) невидимим для рендеру (`media="print"`, плюс `preload`, щоб файл однаково
 * вантажився першочергово), а статична оболонка в index.html має власні вбудовані стилі. Перед рендером
 * застосунку `applyAppStyles` вмикає стилі й чекає, доки вони завантажаться: сторінка без стилів не
 * показується ніколи.
 */

/** Позначка посилання на стилі застосунку в index.html. */
export const APP_STYLES_ATTR = 'data-app-styles';

/**
 * Помилку завантаження, що сталася до нашої перевірки, браузер не повторить подією: після цієї паузи
 * рендеримо однаково, щоб людина не лишилася з оболонкою назавжди.
 */
export const APP_STYLES_TIMEOUT_MS = 10_000;

/**
 * Вмикає стилі застосунку і чекає, доки вони завантажаться (або не завантажаться — тоді однаково рендеримо:
 * краще сторінка без оформлення, ніж вічна оболонка). У dev посилання немає — стилі вставляє Vite.
 */
export function applyAppStyles(doc: Document = document): Promise<void> {
  const link = doc.querySelector<HTMLLinkElement>(`link[${APP_STYLES_ATTR}]`);
  if (!link) return Promise.resolve();
  const ready = link.sheet
    ? Promise.resolve()
    : new Promise<void>((resolve) => {
        const done = () => {
          window.clearTimeout(timer);
          resolve();
        };
        const timer = window.setTimeout(done, APP_STYLES_TIMEOUT_MS);
        link.addEventListener('load', done, { once: true });
        link.addEventListener('error', done, { once: true });
      });
  link.media = 'all';
  return ready;
}
