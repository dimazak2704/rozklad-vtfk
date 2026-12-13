import type { PathDto } from '@/api/rating';
import { Button, Skeleton } from '@/components/ui';
import { lineAttr } from '@/lib/discipline-color';
import { formatPoints, pathSentence } from './forecast-model';
import { Stepper } from './WhatIfList';

interface ShortestPathProps {
  target: number;
  totalCap: number;
  onTarget: (value: number) => void;
  /** `undefined` while the first answer is on its way. */
  path: PathDto | null | undefined;
  /** Moves the steppers to the path's grades. */
  onApply: (path: PathDto) => void;
}

const TARGET_STEP = 1;

/**
 * «Найкоротший шлях до стипендії»: the fewest grade raises that bring the score to the target, from where the
 * student's tries are now. One tap puts them into the steppers, and the ring crosses the line. Until the college
 * approves a list there is no official scholarship line, so the target is the student's own.
 */
export function ShortestPath({ target, totalCap, onTarget, path, onApply }: ShortestPathProps) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 basis-56 text-caption text-secondary text-pretty">
          Офіційної лінії стипендії ще немає: її покаже затверджений рейтинг. Поки що оберіть свою ціль.
        </p>
        <Stepper
          label="ціль, балів"
          value={formatPoints(target)}
          was={null}
          onDown={() => onTarget(Math.max(TARGET_STEP, target - TARGET_STEP))}
          onUp={() => onTarget(Math.min(totalCap, target + TARGET_STEP))}
          downDisabled={target <= TARGET_STEP}
          upDisabled={target >= totalCap}
        />
      </div>
      {path === undefined ? (
        <div className="flex flex-col gap-2" aria-hidden="true">
          <Skeleton className="h-5 w-3/4" />
          <Skeleton className="h-11 w-full" />
        </div>
      ) : path === null ? null : (
        <>
          <p className="text-body text-primary text-pretty" aria-live="polite" data-testid="path-sentence">
            {pathSentence(path)}
          </p>
          {/* with a blocker the grades would raise the score but never bring the student into the rating */}
          {path.blockers.length === 0 && path.steps.length > 0 ? (
            <>
              <ol className="flex flex-col" aria-label="Що підтягнути">
                {path.steps.map((step) => (
                  <li key={step.gradebookId} className="flex min-h-11 items-center gap-3 border-t border-separator py-2 first:border-t-0">
                    <span {...lineAttr(step.discipline)} aria-hidden="true" className="size-2 shrink-0 rounded-full bg-[var(--line-dot)]" />
                    <span className="min-w-0 flex-1 text-ui text-primary [overflow-wrap:anywhere]">{step.discipline.name}</span>
                    <span className="figures shrink-0 text-heading text-primary">
                      <span className="sr-only">з </span>
                      <span className="text-secondary">{step.fromGrade}</span>
                      <span aria-hidden="true" className="px-1.5 text-muted">
                        →
                      </span>
                      <span className="sr-only"> на </span>
                      {step.toGrade}
                    </span>
                  </li>
                ))}
              </ol>
              <Button variant="secondary" className="self-start max-sm:w-full" onClick={() => onApply(path)}>
                Спробувати цей шлях
              </Button>
            </>
          ) : null}
        </>
      )}
    </div>
  );
}
