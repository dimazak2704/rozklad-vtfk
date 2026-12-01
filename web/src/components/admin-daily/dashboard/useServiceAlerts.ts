import { useMemo } from 'react';
import { useTelegramEnabled } from '@/api/meta';
import { useBotStatus } from '@/api/telegram';
import type { DashboardAlert, DashboardDto } from '@/api/types';

/**
 * Сервіси довкола змін зʼявляються на панелі «Сьогодні» лише тоді, коли щось зламано, — одним рядком у
 * «Що потребує рішення». Справний бот і генератор без задач — не новина; витрати ШІ живуть в «Імпорті».
 * Бот, вимкнений на сервері навмисно (у курсовій), — теж не новина: його стан навіть не питаємо.
 */
export function useServiceAlerts(dashboard: DashboardDto | undefined): DashboardAlert[] {
  const telegram = useTelegramEnabled();
  const bot = useBotStatus({ enabled: telegram });
  const generation = dashboard?.generation?.status ?? null;
  return useMemo(() => {
    const alerts: DashboardAlert[] = [];
    // бота немає — прохання йдуть листами й у кабінет, тривожитися нема про що
    const watched = telegram && bot.data?.enabled !== false;
    if (watched && bot.isError && !bot.data) {
      alerts.push({
        kind: 'BOT_UNKNOWN',
        severity: 'WARN',
        message: 'Не вдалося перевірити Telegram-бота',
        link: '/admin/telegram',
      });
    } else if (watched && bot.data && !bot.data.connected) {
      alerts.push({
        kind: 'BOT_OFFLINE',
        severity: 'ERROR',
        message: 'Telegram-бот не відповідає — викладачі не отримають прохань',
        link: '/admin/telegram',
      });
    }
    if (generation === 'FAILED') {
      alerts.push({ kind: 'GENERATION_FAILED', severity: 'WARN', message: 'Остання генерація розкладу не вдалася', link: '/admin/generation' });
    }
    return alerts;
  }, [telegram, bot.isError, bot.data, generation]);
}
