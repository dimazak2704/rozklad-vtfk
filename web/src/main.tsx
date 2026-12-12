// Manrope — інтерфейс і текст, Geologica — заголовки й цифри. Змінні шрифти лише з віссю ваги (wght.css):
// браузер вантажить тільки потрібні підмножини (кирилиця й латиниця) за unicode-range.
import '@fontsource-variable/manrope/wght.css';
import '@fontsource-variable/geologica/wght.css';
import './styles/index.css';
// правила друку — у загальних стилях, а не окремим файлом, що довантажується зі сторінкою розкладу й
// перераховує стилі вже готової сторінки
import './components/public/print/print.css';
import { startTransition, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { warmBootQueries } from './api/boot-warm';
import { prefetchPublicMeta } from './api/meta';
import { dropAuthorizedCopies } from './api/public-api-cache';
import { queryClient } from './api/queryClient';
import { App } from './app/App';
import { applyAppStyles } from './app/app-styles';
import { prefetchBootProfile } from './app/bootPrefetch';
import { nextTask } from './app/next-task';
import { getRouter, whenRouterReady } from './app/router';
import { forgetScrollOnFreshLoad } from './app/scroll-restoration';
import { registerServiceWorkerLater } from './app/service-worker';
import { hasStoredSession, loadAuth } from './auth/session';
import { cn } from './lib/cn';

/**
 * Сайт оновили, поки вкладка була відкрита: частини коду з новими хешами є, старих уже немає, і перехід на
 * сторінку, яку ще не відкривали, падає на завантаженні частини. Vite кидає `vite:preloadError` — один раз
 * перезавантажуємо сторінку, щоб узяти свіжий index.html. Позначка в sessionStorage не дає зациклитись.
 */
const RELOADED_KEY = 'rozklad.reloadedAfterUpdate';
window.addEventListener('vite:preloadError', (event) => {
  if (sessionStorage.getItem(RELOADED_KEY)) return;
  sessionStorage.setItem(RELOADED_KEY, '1');
  event.preventDefault();
  window.location.reload();
});
window.addEventListener('load', () => {
  // сторінка завантажилась нормально — наступне оновлення сайту знову може перезавантажити її раз
  window.setTimeout(() => sessionStorage.removeItem(RELOADED_KEY), 10_000);
});

// до першого рендеру: ScrollRestoration читає збережені відступи, коли монтується
forgetScrollOnFreshLoad();

// попередні збірки PWA зберігали в кеші запити персоналу разом із токеном — прибираємо їх (копії гостя лишаються)
void dropAuthorizedCopies();

const container = document.getElementById('root');
if (!container) throw new Error('Не знайдено елемент #root');
const root = container;

/**
 * Мок-API (src/mocks) лише в dev з VITE_USE_MOCKS=1 (`npm run dev:mock`, e2e). У production-збірці умова
 * стає `false`, і динамічний імпорт MSW разом з мок-даними вирізається з бандла.
 */
async function startMocksIfEnabled(): Promise<void> {
  if (import.meta.env.DEV && import.meta.env.VITE_USE_MOCKS === '1') {
    const { startMockWorker } = await import('./mocks/browser');
    await startMockWorker();
  }
}

/** Найдовше, скільки перший рендер чекає на meta й дані першої сторінки. */
const DATA_WAIT_MS = 1000;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

/**
 * Старт: мок-API (лише dev), запит meta паралельно з кодом сторінки (meta потрібна кожній сторінці; після
 * мок-API, щоб у dev запит не пішов повз нього), далі рендер, щойно роутер має код першої сторінки, а стилі
 * застосунку завантажені. Доти видно статичну оболонку з index.html, і React замінює її одразу готовою сторінкою.
 */
async function start(): Promise<void> {
  try {
    await startMocksIfEnabled();
  } catch (error: unknown) {
    // без мок-API сторінки пішли б до справжнього бекенду — кажемо про це прямо, а не мовчки
    console.error('Не вдалося запустити мок-API (MSW)', error);
    root.textContent = 'Не вдалося запустити мок-API (MSW). Подробиці — у консолі браузера.';
    return;
  }
  // перший крок — у задачі, що виконала код застосунку: запити наперед (meta і дані першої сторінки)
  const meta = prefetchPublicMeta(queryClient);
  const data = warmBootQueries(queryClient);
  // кабінет викладача й студента: профіль /api/me теж у дорозі (src/app/bootPrefetch.ts); модуль входу — лише з сесією
  if (hasStoredSession()) {
    void prefetchBootProfile({
      client: queryClient,
      pathname: window.location.pathname,
      getUser: () => loadAuth().then((auth) => auth.userManager.getUser()),
    });
  }
  await nextTask();
  // перший виклик cn будує таблиці tailwind-merge (кілька мілісекунд): окремою задачею, а не в першому рендері
  cn('p-0');
  await nextTask();
  // роутер розбирає маршрути й починає першу навігацію (код сторінки вже вантажиться з index.html)
  getRouter();
  // meta й дані першої сторінки (вбудований скрипт старту запитав їх разом з кодом) зазвичай уже тут: з ними
  // перша сторінка одразу будується за днем і годинником сервера й з даними, а не перебудовується, коли
  // відповіді приходять. Повільний сервер рендер не тримає
  await Promise.all([applyAppStyles(), whenRouterReady(), Promise.race([Promise.all([meta, data]), delay(DATA_WAIT_MS)])]);
  // перший рендер — перехідом: React будує сторінку частинами по кілька мілісекунд і між ними віддає потік
  // браузеру, а не тримає його одним довгим завданням (на слабкому телефоні — сотні мілісекунд без відгуку).
  // Оболонка з index.html лишається на екрані, доки сторінка не готова повністю
  const app = createRoot(root);
  startTransition(() => {
    app.render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  });
  // PWA лише в production-збірці: у dev працює воркер мок-API (MSW)
  if (import.meta.env.PROD) registerServiceWorkerLater();
}

void start();
