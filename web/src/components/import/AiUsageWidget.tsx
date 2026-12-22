import { useAiUsage } from '@/api/import';
import { ErrorState, HoverDetails, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { countLabel } from '@/lib/labels';
import { usd } from '../admin-daily/format';

const tokens = (value: number) => new Intl.NumberFormat('uk-UA').format(value);

/**
 * Витрати ШІ сьогодні проти денного бюджету (AI_DAILY_BUDGET_USD). Коли бюджет вичерпано, сервер
 * відмовляє в розпізнаванні сканів і фото — тому видно заздалегідь, скільки лишилось. ШІ вимкнено на сервері
 * (немає ключа) — замість нулів кажемо, що працює без нього, а що ні.
 */
export function AiUsageWidget({ className }: { className?: string }) {
  const usage = useAiUsage();

  if (usage.isPending) {
    return (
      <div className={cn('flex flex-col gap-2', className)} aria-busy="true">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-2 w-full" />
        <Skeleton className="h-3 w-40" />
      </div>
    );
  }
  if (usage.isError) {
    return (
      <div className={className}>
        <ErrorState error={usage.error} onRetry={() => void usage.refetch()} size="sm" title="Витрати ШІ недоступні" />
      </div>
    );
  }

  const { today, dailyBudgetUsd, model, enabled } = usage.data;
  if (enabled === false) {
    return (
      <section aria-labelledby="ai-off-heading" className={cn('flex flex-col gap-1', className)}>
        <h2 id="ai-off-heading" className="text-heading font-bold text-primary">
          ШІ вимкнено
        </h2>
        <p className="text-caption text-secondary">
          Розклад, графік, програми й розпорядження у Word читаємо без нього. Фото, скани й навчальні плани зараз не розпізнати.
        </p>
      </section>
    );
  }
  const share = dailyBudgetUsd > 0 ? today.costUsd / dailyBudgetUsd : 1;
  const left = Math.max(0, dailyBudgetUsd - today.costUsd);
  const tone = share >= 1 ? 'bg-[var(--fill-cancel)]' : share >= 0.8 ? 'bg-[var(--fill-change)]' : 'bg-accent';

  return (
    <section aria-label="Витрати ШІ сьогодні" className={cn('flex flex-col gap-2', className)}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-heading font-bold text-primary">ШІ сьогодні</h2>
        <HoverDetails
          label="Моделі ШІ"
          content={
            <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-1 text-caption">
              <dt className="text-secondary">Текст</dt>
              <dd className="font-mono text-primary">{model.text}</dd>
              <dt className="text-secondary">Сканування й фото</dt>
              <dd className="font-mono text-primary">{model.vision}</dd>
              <dt className="text-secondary">Токени сьогодні</dt>
              <dd className="text-primary figures">
                {tokens(today.inputTokens)} вхід · {tokens(today.outputTokens)} вихід
              </dd>
            </dl>
          }
        >
          <button
            type="button"
            className="rounded-tag text-caption font-semibold text-accent underline-offset-2 hover-fine:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
          >
            Моделі
          </button>
        </HoverDetails>
      </div>
      <p className="flex items-baseline gap-1.5">
        <span className="text-title font-semibold figures text-primary">{usd(today.costUsd)}</span>
        <span className="text-caption text-muted figures">з {usd(dailyBudgetUsd)}</span>
      </p>
      <div
        role="meter"
        aria-label="Використано денного бюджету ШІ"
        aria-valuemin={0}
        aria-valuemax={dailyBudgetUsd}
        aria-valuenow={today.costUsd}
        aria-valuetext={`${usd(today.costUsd)} з ${usd(dailyBudgetUsd)}`}
        className="relative h-1.5 overflow-hidden rounded-full bg-[var(--fill-track-future)]"
      >
        <span className={cn('absolute inset-y-0 start-0 rounded-full transition-[width] duration-300 ease-out', tone)} style={{ width: `${Math.min(100, share * 100)}%` }} />
      </div>
      <p className="text-caption text-secondary figures">
        {today.calls === 0
          ? 'Сьогодні ШІ ще не викликали.'
          : share >= 1
            ? 'Бюджет вичерпано: скани й фото розпізнаємо завтра.'
            : `${countLabel(today.calls, ['виклик', 'виклики', 'викликів'])} · лишилось ${usd(left)}`}
      </p>
    </section>
  );
}
