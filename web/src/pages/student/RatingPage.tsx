import { Plus } from 'lucide-react';
import { useState } from 'react';
import { isApiError } from '@/api/errors';
import { RATING_NO_SEMESTER, RATING_SIMULATION_LIMIT, useMyClaims, useMyForecast, useSimulation, type ForecastDto, type PathDto } from '@/api/rating';
import type { Uuid } from '@/api/types';
import { useDocumentTitle } from '@/components/public/useDocumentTitle';
import { ClaimWizard } from '@/components/rating/ClaimWizard';
import {
  exclusionSentence,
  formatPoints,
  formatScore,
  hasTries,
  readTarget,
  simulationRequest,
  targetSentence,
  withPoints,
  writeTarget,
  type WhatIf,
} from '@/components/rating/forecast-model';
import { MyClaims } from '@/components/rating/MyClaims';
import { ScoreRing } from '@/components/rating/ScoreRing';
import { ShortestPath } from '@/components/rating/ShortestPath';
import { WhatIfList } from '@/components/rating/WhatIfList';
import { Button, EmptyState, ErrorState, LoadingRegion, PageErrorScope, PageHeader, Section, Skeleton } from '@/components/ui';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';

const TITLE = 'Рейтинг';
/** A pause after the last tap before the server is asked (60 simulations a minute are allowed). */
const SIMULATE_DELAY_MS = 350;

/**
 * «Мій рейтинг» (S-08, R-03): the forecast of the scholarship score as a ring with the target line, «що, як…» with a
 * stepper per discipline, «найкоротший шлях» to the target, and the extra-points claims. Every number is the
 * server's (forecast and simulation); the page only says what they mean. It is a forecast until the college
 * approves the rating (4-1a), and the page says so next to the number.
 */
export default function RatingPage() {
  useDocumentTitle(TITLE);
  const forecast = useMyForecast();
  const claims = useMyClaims();
  const noSemester = isApiError(forecast.error) && forecast.error.code === RATING_NO_SEMESTER;

  return (
    <div className="flex max-w-5xl flex-col gap-8 lg:gap-12">
      <PageErrorScope queries={noSemester ? [claims] : [forecast, claims]} className="gap-8 lg:gap-12">
        <PageHeader title={TITLE} size="headline" meta={forecast.data?.semester.name} />
        {forecast.isPending ? (
          <LoadingRegion label="Рахуємо прогноз…" className="flex flex-col gap-6">
            <div className="flex items-center gap-6">
              <Skeleton className="size-44 rounded-full" />
              <div className="flex flex-1 flex-col gap-2">
                <Skeleton className="h-6 w-3/4" />
                <Skeleton className="h-4 w-1/2" />
              </div>
            </div>
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-16 w-full" />
            ))}
          </LoadingRegion>
        ) : noSemester ? (
          <EmptyState align="start" title="Зараз немає активного семестру." description="Прогноз зʼявиться, щойно почнеться семестр." />
        ) : forecast.data ? (
          <Forecast key={forecast.data.semester.id} base={forecast.data} />
        ) : null}
        <ClaimsSection claims={claims} />
      </PageErrorScope>
    </div>
  );
}

function Forecast({ base }: { base: ForecastDto }) {
  const [tries, setTries] = useState<WhatIf>(() => ({ grades: new Map(), extraPoints: null, target: readTarget(base.scheme.totalCap) }));
  const request = useDebouncedValue(simulationRequest(base, tries), SIMULATE_DELAY_MS);
  const simulation = useSimulation(request);
  const tried = hasTries(base, tries);
  // the simulation answers for the tries it was asked; until it does, the plain forecast shows (no stale what-if)
  const shown = tried && simulation.data ? simulation.data.forecast : base;
  const pending = tried && (simulation.isFetching || request === null || simulation.isPlaceholderData);
  const target = tries.target ?? readTarget(base.scheme.totalCap);
  const decimals = base.scheme.decimals;
  const score = shown.score;
  const exclusion = exclusionSentence(score.exclusions);
  const limited = isApiError(simulation.error) && simulation.error.code === RATING_SIMULATION_LIMIT;

  const tryGrade = (gradebookId: Uuid, grade: number | null) =>
    setTries((current) => {
      const grades = new Map(current.grades);
      if (grade === null) grades.delete(gradebookId);
      else grades.set(gradebookId, grade);
      return { ...current, grades };
    });
  const setTarget = (value: number) => {
    writeTarget(value);
    setTries((current) => ({ ...current, target: value }));
  };
  const applyPath = (path: PathDto) =>
    setTries((current) => {
      const grades = new Map(current.grades);
      for (const step of path.steps) grades.set(step.gradebookId, step.toGrade);
      return { ...current, grades };
    });
  const reset = () => setTries((current) => ({ ...current, grades: new Map(), extraPoints: null }));

  return (
    <div className="grid min-w-0 gap-8 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] lg:items-start lg:gap-12">
      <section aria-label="Мій бал" className="flex min-w-0 flex-col gap-5 lg:sticky lg:top-[calc(var(--sticky-top)+1.5rem)]">
        <div className="flex flex-col items-start gap-5 sm:flex-row sm:items-center lg:flex-col lg:items-start">
          <ScoreRing total={score.total} totalCap={base.scheme.totalCap} target={target} decimals={decimals} simulated={tried} pending={pending} />
          <div className="flex min-w-0 flex-col gap-2">
            {exclusion ? (
              <p className="text-heading text-danger text-pretty">{exclusion}</p>
            ) : (
              <p className="text-heading text-primary text-pretty" data-testid="target-sentence">
                {targetSentence(score.total, target, decimals)}
              </p>
            )}
            <p className="text-ui text-secondary text-pretty">
              {score.average === null
                ? 'Оцінок, що рахуються, ще немає.'
                : `Середній бал ${formatScore(score.average)} дає ${formatScore(score.academic, decimals)} з ${formatPoints(base.scheme.academicMax)}`}
              {score.average === null ? null : score.extraApplied > 0 ? `, додаткові — ще ${withPoints(score.extraApplied)}.` : '.'}
            </p>
            {base.extras.pendingCount > 0 ? (
              <p className="text-ui text-secondary">Ще {withPoints(base.extras.pending)} чекають рішення куратора.</p>
            ) : null}
            {tried ? (
              <Button variant="ghost" size="sm" className="-ms-3 self-start" onClick={reset}>
                Повернути прогноз
              </Button>
            ) : null}
          </div>
        </div>
        {limited ? (
          <p role="status" className="text-ui text-secondary">
            Забагато розрахунків поспіль. Зачекайте хвилинку — і спробуйте ще.
          </p>
        ) : simulation.isError ? (
          <ErrorState error={simulation.error} title="Не вдалося перерахувати" onRetry={() => void simulation.refetch()} retrying={simulation.isFetching} size="sm" />
        ) : null}
      </section>

      <div className="flex min-w-0 flex-col gap-8 lg:gap-12">
        <section aria-labelledby="what-if-title" className="flex min-w-0 flex-col">
          {/* на телефоні кільце лишається вгорі: бал їде поруч із заголовком, поки гортаєте оцінки */}
          <div className="sticky top-(--sticky-top) z-20 flex min-h-12 items-center gap-3 bg-canvas py-2 lg:static">
            <h2 id="what-if-title" className="min-w-0 flex-1 text-title text-primary">
              Що, як…
            </h2>
            <span className={`figures text-heading lg:hidden ${tried ? 'text-accent' : 'text-primary'}`} aria-hidden="true" data-testid="sticky-score">
              {formatScore(score.total, decimals)}
            </span>
          </div>
          <p className="pb-2 text-ui text-secondary text-pretty">Змініть оцінку — і побачите, як зміниться бал. Журнал від цього не зміниться.</p>
          <WhatIfList
            base={base}
            tried={tries.grades}
            onTry={tryGrade}
            extraPoints={tries.extraPoints}
            onExtraPoints={(extraPoints) => setTries((current) => ({ ...current, extraPoints: extraPoints === base.extras.approved ? null : extraPoints }))}
          />
        </section>
        <Section title="Найкоротший шлях до стипендії">
          <ShortestPath
            target={target}
            totalCap={base.scheme.totalCap}
            onTarget={setTarget}
            path={simulation.data ? simulation.data.path : simulation.isError ? null : undefined}
            onApply={applyPath}
          />
        </Section>
      </div>
    </div>
  );
}

function ClaimsSection({ claims }: { claims: ReturnType<typeof useMyClaims> }) {
  const [open, setOpen] = useState(false);
  return (
    <Section
      title="Додаткові бали"
      className="max-w-3xl"
      actions={
        <Button variant="primary" iconStart={<Plus aria-hidden="true" className="size-4" />} onClick={() => setOpen(true)} className="max-sm:w-full">
          Подати заявку
        </Button>
      }
    >
      {claims.isPending ? (
        <LoadingRegion label="Завантажуємо заявки…" className="flex flex-col gap-2">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </LoadingRegion>
      ) : claims.data ? (
        <MyClaims items={claims.data.items} />
      ) : null}
      <ClaimWizard open={open} onOpenChange={setOpen} />
    </Section>
  );
}
