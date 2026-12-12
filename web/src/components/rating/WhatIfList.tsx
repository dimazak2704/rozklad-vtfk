import { Minus, Plus } from 'lucide-react';
import type { DisciplineForecast, ForecastDto } from '@/api/rating';
import type { Uuid } from '@/api/types';
import { lineAttr } from '@/lib/discipline-color';
import { cn } from '@/lib/cn';
import { baseGrade, canTry, disciplineCaption, formatPoints, gradeText, nudgeGrade, withPoints } from './forecast-model';

interface WhatIfListProps {
  /** The plain forecast: what every stepper starts from. */
  base: ForecastDto;
  tried: ReadonlyMap<Uuid, number>;
  onTry: (gradebookId: Uuid, grade: number | null) => void;
  extraPoints: number | null;
  onExtraPoints: (value: number | null) => void;
}

const STEP_BUTTON =
  'flex size-11 shrink-0 items-center justify-center rounded-control text-primary transition-[background-color,scale] duration-100 ' +
  'hover:bg-hover active:scale-[0.98] active:bg-active focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus ' +
  'disabled:pointer-events-none disabled:text-disabled';

interface StepperProps {
  label: string;
  /** What is shown now (the tried value or the base). */
  value: string;
  /** The base value, struck through beside the tried one; `null` when nothing is tried. */
  was: string | null;
  onDown: () => void;
  onUp: () => void;
  downDisabled: boolean;
  upDisabled: boolean;
}

/** −/value/+ with 44 px buttons on every pointer: a student taps it with a thumb between pairs. */
export function Stepper({ label, value, was, onDown, onUp, downDisabled, upDisabled }: StepperProps) {
  return (
    <div role="group" aria-label={label} className="flex shrink-0 items-center rounded-control border border-default bg-surface">
      <button type="button" className={STEP_BUTTON} aria-label={`Менше: ${label}`} onClick={onDown} disabled={downDisabled}>
        <Minus aria-hidden="true" className="size-4" />
      </button>
      <output aria-live="polite" className="flex min-w-14 items-baseline justify-center gap-1.5 px-1">
        {was !== null ? (
          <s className="figures text-caption text-muted" aria-label={`було ${was}`}>
            {was}
          </s>
        ) : null}
        <span className={cn('figures text-heading', was !== null ? 'text-accent' : 'text-primary')}>{value}</span>
      </output>
      <button type="button" className={STEP_BUTTON} aria-label={`Більше: ${label}`} onClick={onUp} disabled={upDisabled}>
        <Plus aria-hidden="true" className="size-4" />
      </button>
    </div>
  );
}

/**
 * «Що, як…»: every discipline with its forecast grade and a stepper, then the extra points. A tap changes the try at
 * once; the page asks the server for the new score after a short pause. Credits have no stepper («зар» is not in
 * the average by the college rule).
 */
export function WhatIfList({ base, tried, onTry, extraPoints, onExtraPoints }: WhatIfListProps) {
  const extra = extraPoints ?? base.extras.approved;
  const extraChanged = extraPoints !== null && extraPoints !== base.extras.approved;
  const cap = base.scheme.extraCap;
  return (
    <ul className="flex flex-col" aria-label="Оцінки для розрахунку">
      {base.disciplines.map((discipline) => (
        <DisciplineRow key={discipline.gradebookId} discipline={discipline} tried={tried.get(discipline.gradebookId)} onTry={onTry} />
      ))}
      <li className="flex min-h-16 items-center gap-3 border-t border-separator py-3">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-cell text-primary">Додаткові бали</span>
          <span className="text-caption text-secondary">
            {base.extras.approved > 0 ? `погоджено ${withPoints(base.extras.approved)}` : 'погоджених ще немає'} · рахується до {formatPoints(cap)}
          </span>
        </span>
        <Stepper
          label="додаткові бали"
          value={formatPoints(extra)}
          was={extraChanged ? formatPoints(base.extras.approved) : null}
          onDown={() => onExtraPoints(Math.max(0, Math.ceil(extra) - 1))}
          onUp={() => onExtraPoints(Math.min(cap, Math.floor(extra) + 1))}
          downDisabled={extra <= 0}
          upDisabled={extra >= cap}
        />
      </li>
    </ul>
  );
}

function DisciplineRow({ discipline, tried, onTry }: { discipline: DisciplineForecast; tried: number | undefined; onTry: WhatIfListProps['onTry'] }) {
  const original = baseGrade(discipline);
  const current = tried ?? original;
  const changed = tried !== undefined && tried !== original;
  const name = discipline.discipline.name;
  return (
    <li className="flex min-h-16 items-center gap-3 border-t border-separator py-3 first:border-t-0">
      <span {...lineAttr(discipline.discipline)} aria-hidden="true" className="size-2 shrink-0 rounded-full bg-[var(--line-dot)]" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-cell text-primary [overflow-wrap:anywhere]">{name}</span>
        <span className="text-caption text-secondary">{changed ? `ваш варіант · ${disciplineCaption(discipline)}` : disciplineCaption(discipline)}</span>
      </span>
      {canTry(discipline) ? (
        <Stepper
          label={name}
          value={current === null ? gradeText(discipline) : String(current)}
          was={changed ? gradeText(discipline) : null}
          onDown={() => {
            const next = nudgeGrade(discipline, current, -1);
            onTry(discipline.gradebookId, next === original ? null : next);
          }}
          onUp={() => {
            const next = nudgeGrade(discipline, current, 1);
            onTry(discipline.gradebookId, next === original ? null : next);
          }}
          downDisabled={current === null || current <= discipline.scaleMin}
          upDisabled={current !== null && current >= discipline.scaleMax}
        />
      ) : (
        <span className="figures w-[8.5rem] shrink-0 text-center text-heading text-secondary">{gradeText(discipline)}</span>
      )}
    </li>
  );
}
