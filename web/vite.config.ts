/// <reference types="vitest/config" />
import { createHash } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin, type Rollup } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { offlineShellPlugin } from './src/api/offline-shell-plugin.ts';
import { isCachedPageNavigation } from './src/api/page-cache-route.ts';
import { isCachedPublicApiRequest, PUBLIC_API_CACHE } from './src/api/public-api-cache.ts';
import { savedCopyPlugin } from './src/api/saved-copy-plugin.ts';
import { serverBusyFallbackPlugin } from './src/api/server-busy-plugin.ts';
import { SW_ROUTES_SOURCE } from './src/api/sw-routes.ts';
import { BOOT_PAGES, pathPattern } from './src/app/boot-routes.ts';
import { deferBoot, type BootRoute } from './src/app/boot.ts';

const DAY_SECONDS = 24 * 60 * 60;
/** Бібліотеки, без яких не відкривається жодна сторінка (окрема частина коду `framework`). */
const FRAMEWORK_MODULES =
  /[\\/]node_modules[\\/](react|react-dom|scheduler|react-router|@tanstack[\\/](query-core|react-query)|zustand|clsx|tailwind-merge|use-sync-external-store)[\\/]/;
/** Модулі застосунку (без стилів) і вхідний модуль: для частин коду `shell` і `public`. */
const SOURCE_MODULE = /[\\/]src[\\/].+\.(ts|tsx)$/;
const ENTRY_MODULE = /[\\/]src[\\/]main\.tsx$/;
/** Публічні сторінки, що відкриваються першими найчастіше: головна, розклади й заміни. */
const PUBLIC_PAGES = /[\\/]src[\\/]pages[\\/]public[\\/](Home|GroupSchedule|TeacherSchedule|RoomSchedule|Changes)Page\.tsx$/;
const rootDir = fileURLToPath(new URL('.', import.meta.url));
/** Вхід збірки для стилів сторінки входу auth (/brand/auth.css). */
const AUTH_CSS_ENTRY = 'brand-auth';

/**
 * PWA для публічних сторінок (UI.md §4.13): встановлюється на телефон, оболонка кешується заздалегідь,
 * а частини коду й публічні відповіді API — під час перегляду. Розклад береться з мережі (NetworkFirst),
 * без неї — з кешу: останні переглянуті тижні відкриваються офлайн, а копію з кешу позначає savedCopyPlugin.
 * Service Worker лише в production-збірці:
 * у dev працює Service Worker мок-API (MSW), і два воркери на одному scope заважали б один одному.
 */
function pwa(): Plugin[] {
  return VitePWA({
    registerType: 'autoUpdate',
    // реєструє main.tsx, коли перша сторінка вже показана (src/app/service-worker.ts): інакше заздалегідь кешування
    // оболонки ділило б мережу з кодом і даними першої сторінки
    injectRegister: false,
    devOptions: { enabled: false },
    includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
    manifest: {
      name: 'Розклад ВТФК',
      short_name: 'Розклад',
      description: 'Розклад занять і заміни Вінницького технічного фахового коледжу: групи, викладачі, аудиторії, дзвінки.',
      lang: 'uk',
      dir: 'ltr',
      id: '/',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      orientation: 'any',
      background_color: '#fdfdfe',
      theme_color: '#214ad4',
      categories: ['education'],
      icons: [
        { src: '/pwa-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
      shortcuts: [
        { name: 'Заміни', short_name: 'Заміни', url: '/changes', icons: [{ src: '/pwa-192.png', sizes: '192x192' }] },
        { name: 'Дзвінки', short_name: 'Дзвінки', url: '/bells', icons: [{ src: '/pwa-192.png', sizes: '192x192' }] },
      ],
    },
    workbox: {
      // заздалегідь — лише код оболонки; HTML не тут: збережений index.html після оновлення сайту посилався б
      // на частини коду, яких на сервері вже немає. Сторінки — NetworkFirst нижче (rozklad-pages).
      // Поліфіл modulepreload — окремий шматок, бо його ділять index.html і login/silent.html.
      // Бібліотеки, помічники й іконки оболонки — окремі частини (codeSplitting нижче), тож беремо й їх
      globPatterns: [
        'assets/{index,framework,lib,icons,rolldown-runtime}-*.{js,css}',
        'assets/modulepreload-polyfill-*.js',
        'favicon.svg',
      ],
      // без navigateFallback: збережений index.html після оновлення сайту посилався б на частини коду,
      // яких на сервері вже немає (порожня сторінка). Переходи — NetworkFirst нижче, оболонка лише офлайн.
      navigateFallback: undefined,
      cleanupOutdatedCaches: true,
      // registerSW.js (script-defer) лише реєструє воркер і не шле SKIP_WAITING: без цього новий воркер
      // чекав би, доки закриються всі вкладки й PWA, а старий і далі віддавав би стару оболонку
      skipWaiting: true,
      clientsClaim: true,
      // збереження до /api — повз воркер, щоб запит сторінки, яка закривається, дійшов до сервера (sw-routes.ts)
      importScripts: [`/${SW_ROUTES_FILE}`],
      runtimeCaching: [
        {
          // /api, /auth, повернення після входу й сторінки з одноразовим токеном завжди йдуть у мережу
          urlPattern: isCachedPageNavigation,
          handler: 'NetworkFirst',
          options: {
            cacheName: 'rozklad-pages',
            networkTimeoutSeconds: 4,
            expiration: { maxEntries: 40, maxAgeSeconds: 21 * DAY_SECONDS },
            cacheableResponse: { statuses: [200] },
            plugins: [offlineShellPlugin],
          },
        },
        {
          // файли з хешем у назві не змінюються
          urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith('/assets/'),
          handler: 'CacheFirst',
          options: { cacheName: 'rozklad-assets', expiration: { maxEntries: 250, maxAgeSeconds: 60 * DAY_SECONDS } },
        },
        {
          // запит з токеном (персонал: архів розкладу й замін) маршрут не бере — він іде в мережу й не зберігається,
          // інакше токен лежав би в Cache Storage після виходу
          urlPattern: isCachedPublicApiRequest,
          handler: 'NetworkFirst',
          options: {
            cacheName: PUBLIC_API_CACHE,
            networkTimeoutSeconds: 5,
            expiration: { maxEntries: 120, maxAgeSeconds: 21 * DAY_SECONDS },
            cacheableResponse: { statuses: [200] },
            // копія з кешу (сервер мовчить понад 5 с, недоступний, відповів 429 чи 5xx) отримує позначку з датою:
            // розклад, «Заміни» й головна кажуть «показано збережене», навіть коли браузер вважає, що мережа є
            plugins: [serverBusyFallbackPlugin, savedCopyPlugin],
          },
        },
      ],
    },
  });
}

/**
 * Service Worker мок-API (public/mockServiceWorker.js) потрібен лише в dev: прибираємо його з production-збірки,
 * щоб у nginx-образ і кеш PWA не потрапив файл, який там ніхто не реєструє.
 */
function dropMockServiceWorker(): Plugin {
  let outDir = 'dist';
  return {
    name: 'rozklad:drop-mock-service-worker',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    // до інших closeBundle (vite-plugin-pwa збирає список кешу саме там), щоб файл туди не потрапив
    closeBundle: {
      order: 'pre',
      sequential: true,
      async handler() {
        await rm(resolve(outDir, 'mockServiceWorker.js'), { force: true });
      },
    },
  };
}

/**
 * Хеш вмісту в назві: `importScripts` бере файл із HTTP-кешу, тож змінений вміст має мати нову адресу. У /assets/ — бо
 * там nginx уже віддає такі файли назавжди.
 */
const SW_ROUTES_FILE = `assets/sw-routes-${createHash('sha256').update(SW_ROUTES_SOURCE).digest('hex').slice(0, 8)}.js`;

/** Кладе у збірку сценарій, який підключає воркер PWA (`importScripts` вище). */
function serviceWorkerRoutes(): Plugin {
  return {
    name: 'rozklad:service-worker-routes',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: SW_ROUTES_FILE, source: SW_ROUTES_SOURCE });
    },
  };
}

/**
 * Код і стилі застосунку в index.html не блокують перше малювання й не вантажаться до нього: збірка замінює
 * їхні посилання списком `#rozklad-boot`, а вбудований скрипт старту додає їх наступним кадром після того, як
 * браузер намалював статичну оболонку (src/app/boot.ts). До списку йде й код публічних сторінок (BOOT_PAGES):
 * він вантажиться паралельно з кодом застосунку, а не після нього. Сторінку тихого оновлення входу
 * (login/silent.html) не чіпаємо.
 */
function deferredBoot(api: string): Plugin {
  return {
    name: 'rozklad:deferred-boot',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler: (html, { path, bundle }) => (path === '/index.html' ? deferBoot(html, { api, routes: bootRoutes(bundle) }) : html),
    },
  };
}

/** Код і стилі кожної сторінки з BOOT_PAGES, крім того, що вже вантажить вхідний модуль. */
function bootRoutes(bundle: Rollup.OutputBundle | undefined): BootRoute[] {
  if (!bundle) return [];
  const chunks = Object.values(bundle).filter((item): item is Rollup.OutputChunk => item.type === 'chunk');
  const byFile = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
  const closure = (start: Rollup.OutputChunk): Set<string> => {
    const seen = new Set<string>();
    const visit = (chunk: Rollup.OutputChunk | undefined) => {
      if (!chunk || seen.has(chunk.fileName)) return;
      seen.add(chunk.fileName);
      for (const file of chunk.imports) visit(byFile.get(file));
    };
    visit(start);
    return seen;
  };
  const entry = chunks.find((chunk) => chunk.isEntry && chunk.name === 'index');
  if (!entry) throw new Error('Збірка: не знайдено вхідний модуль index');
  const initial = closure(entry);
  return BOOT_PAGES.map(({ path, page }) => {
    const target = resolve(rootDir, page);
    // сторінка — окрема частина коду або модуль у спільній (codeSplitting нижче)
    const chunk =
      chunks.find((item) => item.facadeModuleId && resolve(item.facadeModuleId) === target) ??
      chunks.find((item) => item.moduleIds.some((id) => resolve(id) === target));
    if (!chunk) throw new Error(`Збірка: не знайдено частину коду сторінки ${page}`);
    const files = [...closure(chunk)].filter((file) => !initial.has(file));
    const styles = files.flatMap((file) => [...(byFile.get(file)?.viteMetadata?.importedCss ?? [])]);
    return { match: pathPattern(path), modules: files.map((file) => `/${file}`), styles: styles.map((file) => `/${file}`) };
  });
}

// Dev-сервер на 5180 (5173 зайнятий іншим проєктом), /api проксіюємо на gateway.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const apiTarget = env.VITE_DEV_API_TARGET || 'http://localhost:8080';

  const proxy = {
    '/api': {
      target: apiTarget,
      changeOrigin: true,
      // SSE і можливі WebSocket-и мають іти без буферизації
      ws: true,
    },
  };

  return {
    plugins: [react(), tailwindcss(), dropMockServiceWorker(), serviceWorkerRoutes(), deferredBoot(env.VITE_API_BASE || '/api'), ...pwa()],
    resolve: {
      alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    },
    server: {
      port: 5180,
      strictPort: true,
      proxy,
    },
    preview: {
      port: 5181,
      strictPort: true,
      proxy,
    },
    build: {
      target: 'es2022',
      // карти коду генеруються для налагодження, але не підключаються в бандл
      sourcemap: 'hidden',
      rolldownOptions: {
        // стилі сторінки входу сервісу auth: окремий вхід із фіксованою назвою dist/brand/auth.css;
        // login/silent.html — сторінка тихого оновлення входу в прихованому iframe (dist/login/silent.html)
        input: {
          index: resolve(rootDir, 'index.html'),
          silent: resolve(rootDir, 'login/silent.html'),
          [AUTH_CSS_ENTRY]: resolve(rootDir, 'src/styles/auth-page.css'),
        },
        output: {
          codeSplitting: {
            groups: [
              {
                // React, роутер і кеш запитів потрібні кожній сторінці й змінюються рідко: одна частина коду
                // замість кількох дрібних, що їх інакше автоматичне розбиття розкидало б між сторінками
                name: 'framework',
                test: FRAMEWORK_MODULES,
                priority: 20,
              },
              {
                // дрібні спільні помічники й іконки — по одній частині: автоматичне розбиття робило з них
                // десятки файлів по 0,2–1 КБ, і сторінка вантажила їх окремими запитами (на HTTP/1.1 — по шість
                // за раз). Ціна — кілька кілобайтів коду, якого конкретній сторінці не треба
                name: 'lib',
                test: /[\\/]src[\\/](lib|hooks|stores)[\\/]/,
                // лише ті, що потрібні на старті: помічники панелі диспетчера (журнал скасування, форми) і все,
                // що вони тягнуть за собою (API довідників), лишаються в її частинах коду
                tags: ['$initial'],
                priority: 10,
              },
              {
                name: 'icons',
                test: /[\\/]lucide-react[\\/]/,
                priority: 9,
              },
              {
                // код оболонки (шапка, підвал, хости вікон), без якого не стартує жодна сторінка: лишається у
                // своїй частині, а не переїжджає в `public` нижче — інакше кожна сторінка, і кабінет теж, тягнула б
                // на старті код публічних сторінок
                name: 'shell',
                test: (id: string) => SOURCE_MODULE.test(id) && !ENTRY_MODULE.test(id),
                tags: ['$initial'],
                priority: 2,
              },
              {
                // розклад, головна й заміни разом з усім, що вони імпортують статично, — однією частиною коду:
                // окремо це три-чотири десятки файлів по 1–4 КБ, а на HTTP/1.1 браузер вантажить їх по шість
                // за раз, і кожен коштує ще одного кола до сервера. Ціна — кілька десятків кілобайтів коду
                // сусідніх публічних сторінок. Ліниві частини (шторка, QR, меню користувача) лишаються лінивими
                name: 'public',
                test: PUBLIC_PAGES,
                priority: 1,
              },
            ],
          },
          assetFileNames: (asset) =>
            asset.names.includes(`${AUTH_CSS_ENTRY}.css`) ? 'brand/auth.css' : 'assets/[name]-[hash][extname]',
        },
      },
    },
    test: {
      environment: 'jsdom',
      // кілька агентів збирають паралельно: обмежуємо кількість воркерів, щоб не забрати всю пам'ять
      maxWorkers: 3,
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.mjs'],
      css: false,
      restoreMocks: true,
      unstubGlobals: true,
      unstubEnvs: true,
      // npm run test:coverage → coverage/lcov.info (SonarCloud у CI) і підсумок у консолі.
      // Лічимо лише код застосунку: без тестів, мок-API, тестових утиліт і dev-сторінки kitchen-sink
      coverage: {
        provider: 'v8',
        include: ['src/**/*.{ts,tsx}'],
        exclude: ['src/**/*.test.{ts,tsx}', 'src/test/**', 'src/mocks/**', 'src/pages/dev/**', 'src/**/*.d.ts'],
        reporter: ['text-summary', 'lcov'],
        reportsDirectory: 'coverage',
      },
    },
  };
});
