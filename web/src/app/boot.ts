/**
 * Старт застосунку після першого малювання. Статична оболонка з index.html (шапка й силует сторінки) не
 * потребує ні коду, ні стилів застосунку, тож браузер малює її, щойно отримав HTML. Код і стилі (≈300 КБ)
 * починають вантажитись наступним кадром: вбудований скрипт у кінці index.html читає їхній список
 * (`#rozklad-boot`, його пише збірка) і додає посилання сам. На телефоні це затримує завантаження коду на
 * один кадр, зате оболонка гарантовано зʼявляється до того, як браузер почне розбирати й виконувати код.
 *
 * У dev списку немає: Vite підключає `/src/main.tsx` сам, і вбудований скрипт нічого не робить.
 */

/** id елемента зі списком файлів старту в index.html збірки. */
export const BOOT_DATA_ID = 'rozklad-boot';

/** Файли, які треба завантажити для першої сторінки певного маршруту (код сторінки і її стилі). */
export interface BootRoute {
  /** Регулярний вираз для `location.pathname` (рядком: JSON). */
  match: string;
  modules: string[];
  styles: string[];
}

export interface BootData {
  /** Базовий шлях API (`VITE_API_BASE`, без `/` у кінці): вбудований скрипт запитує дані першої сторінки. */
  api: string;
  /** Вхідний модуль застосунку (`/assets/index-*.js`). */
  entry: string;
  /** Модулі, які вхідний імпортує статично: вантажимо паралельно, а не по черзі за імпортами. */
  modules: string[];
  /** Стилі застосунку (`/assets/index-*.css`). */
  styles: string;
  /** Код першої сторінки: інакше він почав би вантажитись лише після виконання вхідного модуля. */
  routes: BootRoute[];
}

const ENTRY_SCRIPT = /<script type="module" crossorigin src="(\/assets\/index-[\w-]+\.js)"><\/script>\s*/;
const MODULE_PRELOAD = /<link rel="modulepreload" crossorigin href="([^"]+)">\s*/g;
const ENTRY_STYLESHEET = /<link rel="stylesheet" crossorigin href="(\/assets\/index-[\w-]+\.css)">\s*/;

/** JSON усередині `<script>`: `<` екрануємо, щоб рядок на кшталт `</script>` не закрив елемент. */
function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

/**
 * Збірка: вхідний модуль, його modulepreload і стилі застосунку в index.html → список `#rozklad-boot`
 * (`type="application/json"`, браузер його не виконує). Немає вхідного модуля чи стилів — помилка збірки,
 * а не сторінка, яка ніколи не стартує.
 */
export function deferBoot(html: string, { api, routes = [] }: { api: string; routes?: BootRoute[] }): string {
  const entry = ENTRY_SCRIPT.exec(html);
  if (!entry?.[1]) throw new Error('index.html: не знайдено вхідний модуль застосунку (/assets/index-*.js)');
  const styles = ENTRY_STYLESHEET.exec(html);
  if (!styles?.[1]) throw new Error('index.html: не знайдено посилання на стилі застосунку (/assets/index-*.css)');
  const modules = [...html.matchAll(MODULE_PRELOAD)].map((match) => match[1] ?? '').filter(Boolean);
  const data: BootData = { api: api.replace(/\/$/, ''), entry: entry[1], modules, styles: styles[1], routes };
  return html
    .replace(MODULE_PRELOAD, '')
    .replace(styles[0], '')
    .replace(entry[0], `<script type="application/json" id="${BOOT_DATA_ID}">${scriptJson(data)}</script>\n    `);
}
