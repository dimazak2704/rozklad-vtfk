import { Fragment } from 'react';
import { Link } from 'react-router';
import { cn } from '@/lib/cn';
import { ErrorState, LoadingRegion, Skeleton } from '@/components/ui';
import type { SummaryPart } from './home-summary';
import { summaryText } from './home-summary';

/** Посилання всередині речення: підкреслене завжди (у суцільному тексті колір сам не каже «натисни»). */
const INLINE_LINK =
  'rounded-[4px] underline decoration-1 underline-offset-4 hover-fine:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';

/** Одна частина речення: текст, посилання або тривожний шматок. */
function Part({ part }: { part: SummaryPart }) {
  const tone = part.tone === 'danger' ? 'text-danger' : part.to ? 'text-accent' : undefined;
  if (part.to) {
    return (
      <Link to={part.to} className={cn(INLINE_LINK, tone, 'font-[650]')}>
        {part.text}
      </Link>
    );
  }
  return <span className={cn(tone, tone && 'font-[650]')}>{part.text}</span>;
}

/**
 * Речення-підсумок: «Сьогодні 3 пари, 1 заміна, журнал за вчора заповнено.» Частини з дією — посилання, решта —
 * текст. Оновлюється наживо (`role="status"`), тож «пара без відмітки», що зʼявилась після дзвінка, читач екрана
 * почує ввічливо, без переривання.
 */
export function HomeSummary({ parts, className, testId = 'home-summary' }: { parts: readonly SummaryPart[]; className?: string; testId?: string }) {
  if (parts.length === 0) return null;
  return (
    <p role="status" data-testid={testId} className={cn('max-w-[46rem] text-body text-primary', className)} data-summary={summaryText(parts)}>
      {parts.map((part, index) => (
        <Fragment key={`${index}-${part.text}`}>
          {index > 0 ? ', ' : null}
          <Part part={part} />
        </Fragment>
      ))}
      .
    </p>
  );
}

/** Місце під речення, поки підсумок їде: один рядок, нічого не стрибає. */
export function HomeSummarySkeleton({ label = 'Складаємо підсумок дня…' }: { label?: string }) {
  return (
    <LoadingRegion label={label} className="flex h-6 items-center">
      <Skeleton className="h-4 w-3/4 max-w-md" />
    </LoadingRegion>
  );
}

/**
 * Підсумок не завантажився: тихий рядок замість речення, решта сторінки працює (підсумок — не головне на ній).
 */
export function HomeSummaryError({ error, onRetry, retrying }: { error: unknown; onRetry: () => void; retrying?: boolean }) {
  return (
    <ErrorState
      error={error}
      size="sm"
      align="start"
      title="Не вдалося скласти підсумок дня."
      onRetry={onRetry}
      retrying={retrying}
      className="py-0"
    />
  );
}
