/**
 * Що ввімкнено на мок-сервері (`features` у GET /api/public/meta). Telegram-бот типово вимкнений, як у курсовій:
 * канали — пошта й кабінет. Увімкнути, щоб побачити все, що стосується бота (сторінка Telegram, привʼязка чатів,
 * розсилка в чати):
 * - у тестах — `setMockTelegram(true)` (скидається після кожного тесту);
 * - у браузері з моком — `sessionStorage.setItem('rozklad.mockBot', 'on')` і перезавантаження.
 */
import { createMockStore } from './store';

export const MOCK_BOT_STORAGE_KEY = 'rozklad.mockBot';

const telegram = createMockStore<boolean | null>(() => null);

export function setMockTelegram(enabled: boolean): void {
  telegram.set(enabled);
}

/** Чи «працює» бот мок-сервера. */
export function mockTelegramEnabled(): boolean {
  const set = telegram.get();
  if (set !== null) return set;
  try {
    return typeof window !== 'undefined' && window.sessionStorage.getItem(MOCK_BOT_STORAGE_KEY) === 'on';
  } catch {
    return false;
  }
}
