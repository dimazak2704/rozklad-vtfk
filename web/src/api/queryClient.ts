import { MutationCache, QueryCache, QueryClient, timeoutManager } from '@tanstack/react-query';
import { isApiError } from './errors';
import { createSharedTimeoutProvider } from './timers';

// до першого QueryClient: таймери різних провайдерів не можуть знімати одне одного
timeoutManager.setTimeoutProvider(createSharedTimeoutProvider());

/**
 * Ліміт запитів шлюзу рахує всіх за однією адресою коледжу разом: коли на перерві сайт відкриває ціла група,
 * частина перших запитів дістає 429, хоч сервер справний і за кілька секунд відповість.
 */
const BUSY_RETRIES = 4;

const isBusy = (error: unknown): boolean => isApiError(error) && error.status === 429;

/** 1, 1,6, 2,6 і 4,1 с плюс до секунди врозкид: інакше всі, кому відмовили разом, разом і повернуться. */
export function busyRetryDelay(attempt: number, random: () => number = Math.random): number {
  return 1000 * 1.6 ** attempt + 1000 * random();
}

/**
 * Політика кешу:
 * - розклад змінюється рідко, тож 30 с «свіжості» достатньо (SSE інвалідує раніше, коли треба);
 * - повтор лише для мережевих збоїв і 5xx/429: один раз для відповіді сервера, двічі для обриву мережі,
 *   з короткими паузами (0,7 і 1,4 с) — людина бачить помилку з «Спробувати ще раз» за 2–3 секунди,
 *   а не дивиться на скелет; 4xx одразу показуємо;
 * - 429 — не збій, а черга: чотири повтори з довшими паузами врозкид (`busyRetryDelay`);
 * - дії (мутації) не повторюються автоматично й без мережі не чекають її мовчки (`networkMode: 'always'`): інакше кнопка
 *   крутиться без пояснення, а «Опублікувати», натиснуте без звʼязку, спрацює само, коли людина про нього вже забула.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => {
        // фонові оновлення не мають ламати сторінку; помилку показує сам компонент
        if (import.meta.env.DEV && !isApiError(error)) {
          console.error('Query failed', query.queryKey, error);
        }
      },
    }),
    mutationCache: new MutationCache(),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 10 * 60_000,
        retry: (failureCount, error) => {
          if (isApiError(error) && !error.isRetryable) return false;
          if (isBusy(error)) return failureCount < BUSY_RETRIES;
          const network = !isApiError(error) || error.kind === 'network' || error.kind === 'timeout';
          return failureCount < (network ? 2 : 1);
        },
        retryDelay: (attempt, error) => (isBusy(error) ? busyRetryDelay(attempt) : Math.min(700 * 2 ** attempt, 2000)),
        refetchOnWindowFocus: true,
      },
      mutations: {
        retry: false,
        networkMode: 'always',
      },
    },
  });
}

/**
 * Сторінку відкрили без мережі: оболонку й частину даних віддав service worker, решта запитів не вдалася.
 * TanStack завжди починає зі стану «мережа є» (`navigator.onLine` у Chromium помиляється), тож подія `online` для
 * нього нічого не міняє, і сторінка лишалася б зі старими даними. Тому, щойно звʼязок зʼявиться, перечитуємо все відкрите.
 */
export function refreshAfterOfflineStart(client: QueryClient): void {
  if (navigator.onLine) return;
  window.addEventListener('online', () => void client.invalidateQueries(), { once: true });
}

export const queryClient = createQueryClient();
