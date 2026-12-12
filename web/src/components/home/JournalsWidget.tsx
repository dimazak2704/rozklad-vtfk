import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useJournalOverview, type JournalOverviewDto, type UnmarkedPairDto } from '@/api/home';
import type { IsoDate } from '@/api/types';
import { ErrorState, LoadingRegion, Section, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { countLabel, PAIR_FORMS, subgroupLabel } from '@/lib/labels';
import { fillSentence, percent, UNMARKED_ROWS } from './home-summary';

/**
 * Тонка смуга заповненості, як «Вирішено 3 з 7 пар» на тій самій сторінці: та сама доріжка, той самий колір. Число
 * вже сказано словами, смуга — лише картинка до нього.
 */
function FillBar({ done, total }: { done: number; total: number }) {
  return (
    <span
      role="progressbar"
      aria-label="Заповнено пар"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
      className="relative block h-1 w-full max-w-60 overflow-hidden rounded-full bg-[var(--fill-track-future)]"
    >
      <span
        className="absolute inset-0 origin-left rounded-full bg-[var(--fill-accent)] transition-transform duration-200 ease-out motion-reduce:transition-none rtl:origin-right"
        style={{
          transform: `scaleX(${total > 0 ? Math.min(1, done / total) : 0})`,
        }}
      />
    </span>
  );
}

function UnmarkedRow({ pair }: { pair: UnmarkedPairDto }) {
  const sub = subgroupLabel(pair.subgroup);
  const title = [pair.group.label, pair.discipline.label].filter(Boolean).join(' — ');
  const caption = [`${pair.pair} пара${pair.startsAt ? `, ${pair.startsAt.slice(0, 5)}` : ''}`, sub, pair.teacher?.label].filter(Boolean).join(' · ');
  return (
    <li className="border-b border-separator last:border-b-0">
      <Link
        to={`/admin/journals/${pair.gradebookId}`}
        className="flex min-h-11 flex-col justify-center gap-0.5 rounded-[10px] px-3 py-2 hover-fine:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        <span className="text-cell text-primary">{title || 'Журнал'}</span>
        <span className="text-caption text-secondary">{caption}</span>
      </Link>
    </li>
  );
}

/**
 * Віджет «Журнали» на «Сьогодні» диспетчера (ROADMAP 3-6b, D-08): одне речення про заповненість за день із тонкою
 * смужкою, тижневий відсоток, пари без відмітки (ті, що вже скінчилися) з переходом у журнал і групи, де за тиждень
 * заповнено найменше. Без плиток і нулів: немає пар без відмітки — так і сказано.
 */
export function JournalsWidget({ date, today, actions, className }: { date: IsoDate; today: IsoDate; actions?: ReactNode; className?: string }) {
  const overview = useJournalOverview(date);
  const data = overview.isPlaceholderData ? undefined : overview.data;
  return (
    <Section title="Журнали" actions={actions} className={cn('gap-3', className)} data-testid="journals-widget">
      {data ? (
        <JournalsBody overview={data} today={today} />
      ) : overview.isError ? (
        <ErrorState error={overview.error} size="sm" onRetry={() => void overview.refetch()} retrying={overview.isFetching} />
      ) : (
        <LoadingRegion label="Рахуємо заповненість журналів…" className="flex flex-col gap-3 py-1">
          <Skeleton className="h-4 w-3/4 max-w-sm" />
          <Skeleton className="h-1 w-full max-w-60" />
        </LoadingRegion>
      )}
    </Section>
  );
}

function JournalsBody({ overview, today }: { overview: JournalOverviewDto; today: IsoDate }) {
  const { day, week, unmarked, unmarkedTotal, lowestGroups } = overview;
  const rest = unmarkedTotal - Math.min(unmarked.length, UNMARKED_ROWS);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <p className="text-body text-primary" data-testid="journals-fill">
          <span className="font-[650]">{fillSentence(overview, today)}</span>.
        </p>
        {day.pairs > 0 ? <FillBar done={day.filledPairs} total={day.pairs} /> : null}
        {week.pairs > 0 ? (
          <p className="text-caption text-secondary" data-testid="journals-week">
            За попередні 7 днів заповнено <span className="figures">{percent(week.filledPairs, week.pairs)}&nbsp;%</span>.
          </p>
        ) : null}
      </div>

      {unmarkedTotal > 0 ? (
        <div className="flex flex-col gap-1">
          <h3 className="text-heading font-bold text-primary">{countLabel(unmarkedTotal, PAIR_FORMS)} без відмітки</h3>
          <ul className="-mx-3 flex flex-col" aria-label="Пари без відмітки">
            {unmarked.slice(0, UNMARKED_ROWS).map((pair) => (
              <UnmarkedRow key={pair.columnId} pair={pair} />
            ))}
          </ul>
          {rest > 0 ? <p className="text-caption text-secondary">І ще {countLabel(rest, PAIR_FORMS)}.</p> : null}
        </div>
      ) : day.pairs > 0 ? (
        <p className="text-body text-secondary">Усі пари, що вже скінчилися, відмічено.</p>
      ) : null}

      {lowestGroups.length > 0 ? (
        <p className="text-caption text-secondary" data-testid="journals-lowest">
          Найменше заповнено за тиждень:{' '}
          {lowestGroups.map((row, index) => (
            <span key={row.group.id}>
              {index > 0 ? ', ' : null}
              <span className="whitespace-nowrap">
                <span className="font-semibold text-primary">{row.group.label}</span>
                &nbsp;<span className="figures">{percent(row.filledPairs, row.pairs)}&nbsp;%</span>
              </span>
            </span>
          ))}
          .
        </p>
      ) : null}
    </div>
  );
}
