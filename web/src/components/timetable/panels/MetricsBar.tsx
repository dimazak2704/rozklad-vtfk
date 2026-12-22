import { useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, CircleCheck, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { qk } from '@/api/queryKeys';
import type { MetricsDto, Uuid } from '@/api/types';
import { Disclosure } from '@/components/ui/Disclosure';
import { Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { countLabel, plural } from '@/lib/labels';
import { METRICS, type MetricKey } from '../model/labels';

type Deltas = Partial<Record<MetricKey, number>>;

const DELTA_VISIBLE_MS = 6000;

function diffMetrics(before: MetricsDto, after: MetricsDto): Deltas {
  const out: Deltas = {};
  for (const { key } of METRICS) {
    const delta = after[key] - before[key];
    if (delta !== 0) out[key] = delta;
  }
  return out;
}

/**
 * Що змінилось у метриках після останньої правки: стежимо за кешем запиту метрик цієї версії
 * і кілька секунд показуємо «−1» / «+2» біля числа.
 */
function useRecentDeltas(versionId: Uuid): Deltas {
  const queryClient = useQueryClient();
  const [deltas, setDeltas] = useState<{ versionId: Uuid; values: Deltas } | null>(null);

  useEffect(() => {
    const key = JSON.stringify(qk.admin.timetable.metrics(versionId));
    let previous = queryClient.getQueryData<MetricsDto>(qk.admin.timetable.metrics(versionId));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== 'updated' || event.action.type !== 'success') return;
      if (JSON.stringify(event.query.queryKey) !== key) return;
      const next = event.query.state.data as MetricsDto | undefined;
      if (previous && next) {
        const values = diffMetrics(previous, next);
        if (Object.keys(values).length > 0) {
          setDeltas({ versionId, values });
          clearTimeout(timer);
          timer = setTimeout(() => setDeltas(null), DELTA_VISIBLE_MS);
        }
      }
      previous = next;
    });
    return () => {
      unsubscribe();
      clearTimeout(timer);
    };
  }, [queryClient, versionId]);

  return deltas?.versionId === versionId ? deltas.values : {};
}

/** «↓21» зеленим, якщо стало менше (краще), «↑3» червоним — якщо більше; довідковий показник — нейтральним. */
function Delta({ value, context, neutral = false }: { value: number; context: string; neutral?: boolean }) {
  const less = value < 0;
  return (
    <span
      className={cn('inline-flex items-center gap-0.5 text-meta font-semibold figures', neutral ? 'text-secondary' : less ? 'text-add' : 'text-danger')}
      aria-label={`${context}: ${less ? 'менше' : 'більше'} на ${Math.abs(value)}`}
    >
      {less ? <ArrowDown aria-hidden="true" className="size-3" /> : <ArrowUp aria-hidden="true" className="size-3" />}
      {Math.abs(value)}
    </span>
  );
}

interface MetricsBarProps {
  versionId: Uuid;
  metrics: MetricsDto | undefined;
  /** Метрики опублікованої версії — для порівняння. */
  baseline: MetricsDto | null;
  hardConflicts: number | undefined;
  softWarnings: number | undefined;
  loading: boolean;
  /** Чернетка: речення каже, чи конфлікти заважають публікації. */
  publishable?: boolean;
  onShowConflicts: () => void;
}

const HARD_FORMS = ['жорсткий', 'жорсткі', 'жорстких'] as const;
const WARNING_FORMS = ['попередження', 'попередження', 'попереджень'] as const;
const CONFLICT_FORMS = ['конфлікт', 'конфлікти', 'конфліктів'] as const;

/** Keep publication blockers actionable on every screen, even when the panel is a drawer. */
export function MetricsBar({ versionId, metrics, baseline, hardConflicts, softWarnings, loading, publishable = false, onShowConflicts }: MetricsBarProps) {
  const recent = useRecentDeltas(versionId);
  const recentKeys = METRICS.filter(({ key }) => recent[key] !== undefined);

  if (loading || hardConflicts === undefined || !metrics) {
    return (
      <div aria-label="Якість версії" className="flex flex-col gap-2">
        <Skeleton className="h-5 w-3/4 max-w-xl" />
      </div>
    );
  }

  // нулі не показуємо: «Вікна груп 0» — шум, а не інформація
  const details = METRICS.filter(({ key }) => metrics[key] > 0);

  const blocking = hardConflicts > 0;
  const warningsOnly = !blocking && Boolean(softWarnings);
  const info = blocking ? countLabel(hardConflicts, CONFLICT_FORMS)
    : countLabel(softWarnings ?? 0, WARNING_FORMS);

  return (
    <section aria-label="Якість версії" className="group/quality flex flex-wrap items-center gap-x-4 gap-y-1">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-ui text-secondary">
        {blocking || warningsOnly ? (
          <button
            type="button"
            onClick={onShowConflicts}
            aria-label={blocking
              ? `Конфлікти: ${hardConflicts} ${plural(hardConflicts, HARD_FORMS)}${softWarnings ? `, ${softWarnings} ${plural(softWarnings, WARNING_FORMS)}` : ''} — показати список`
              : `${info} — показати список`}
            className={cn(
              '-ms-1.5 inline-flex min-h-9 items-center gap-1.5 rounded-control px-1.5 font-[650] transition-colors hover-fine:bg-hover active:bg-active focus-visible:outline-2 focus-visible:outline-focus pointer-coarse:min-h-11',
              blocking ? 'text-danger' : 'text-change',
            )}
          >
            <TriangleAlert className="size-4" aria-hidden="true" />
            {info}
          </button>
        ) : null}
        {blocking ? (
          publishable && <span className="max-md:sr-only">{plural(hardConflicts, ['не дає', 'не дають', 'не дають'])} опублікувати.</span>
        ) : (
          <span className={cn('inline-flex items-center gap-2', warningsOnly && 'max-md:sr-only')}>
            <CircleCheck className="size-4 text-add" aria-hidden="true" />
            {softWarnings ? 'Жорстких конфліктів немає' : 'Конфліктів немає'}
            {publishable ? ' — версію можна публікувати.' : '.'}
          </span>
        )}
        {recentKeys.length > 0 ? (
          <span key={JSON.stringify(recent)} className="ms-2 inline-flex flex-wrap items-center gap-2 text-caption motion-safe:animate-[fade-in_200ms_var(--ease-out)]">
            <span className="text-muted">Після правки:</span>
            {recentKeys.map(({ key, label, neutral }) => (
              <span key={key} className="inline-flex items-center gap-1">
                {label.toLocaleLowerCase('uk')}
                <Delta value={recent[key] ?? 0} context={label} neutral={neutral} />
              </span>
            ))}
          </span>
        ) : null}
      </div>
      {details.length > 0 ? (
        <>
          {/* тонка риска відділяє «Показники» від речення про конфлікти: це окремий перемикач, а не продовження */}
          <span aria-hidden="true" className="h-4 border-s border-separator group-has-[details[open]]/quality:hidden" />
          <Disclosure summary="Показники" className="open:basis-full">
            <dl className="grid max-w-3xl grid-cols-1 gap-x-8 gap-y-2 ps-5.5 sm:grid-cols-2">
              {details.map(({ key, label, hint, neutral }) => {
                const value = metrics[key];
                const vsBaseline = baseline && key !== 'maxPairsPerDay' ? value - baseline[key] : 0;
                return (
                  <div key={key} role="group" data-metric={key} aria-label={`${label}: ${value}`} className="flex flex-col gap-0.5">
                    <dt className="flex items-baseline gap-2 text-ui text-primary">
                      {label}
                      <span className="figures font-semibold">{value}</span>
                      {vsBaseline !== 0 ? <Delta value={vsBaseline} context="Порівняно з опублікованою" neutral={neutral} /> : null}
                    </dt>
                    <dd className="text-caption text-muted">{hint}</dd>
                  </div>
                );
              })}
            </dl>
            {baseline ? <p className="mt-2 ps-5.5 text-caption text-muted">Стрілки — різниця з опублікованою версією.</p> : null}
          </Disclosure>
        </>
      ) : null}
    </section>
  );
}
