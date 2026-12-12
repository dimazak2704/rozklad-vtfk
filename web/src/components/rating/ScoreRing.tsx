import { formatPoints, formatScore } from './forecast-model';

interface ScoreRingProps {
  total: number;
  totalCap: number;
  /** The line to reach (the student's target until 4-1a gives the official one); `null` = none. */
  target: number | null;
  decimals?: number;
  /** A what-if is shown, not the plain forecast. */
  simulated?: boolean;
  /** A newer number is on its way (the ring keeps the previous one meanwhile). */
  pending?: boolean;
}

const SIZE = 176;
const STROKE = 12;
const RADIUS = (SIZE - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/**
 * The score as a ring out of the cap, with a tick at the target. The fill is ink until it crosses the line and the
 * accent once it does: the one moment on the page that is allowed to be blue. The number in the middle is the
 * answer; the word under it says it is a forecast. The fill glides to a new value (`stroke-dashoffset`, 200 ms),
 * and `prefers-reduced-motion` makes it jump.
 */
export function ScoreRing({ total, totalCap, target, decimals = 2, simulated = false, pending = false }: ScoreRingProps) {
  const share = totalCap > 0 ? Math.min(1, Math.max(0, total / totalCap)) : 0;
  const reached = target !== null && total >= target;
  const targetShare = target !== null && totalCap > 0 ? Math.min(1, Math.max(0, target / totalCap)) : null;
  // the ring starts at 12 o'clock; the tick is a short radial line at the target's angle
  const tickAngle = targetShare === null ? 0 : targetShare * 2 * Math.PI - Math.PI / 2;
  const centre = SIZE / 2;
  const inner = RADIUS - STROKE / 2 - 3;
  const outer = RADIUS + STROKE / 2 + 3;
  const label = `Рейтинговий бал ${simulated ? 'у вашому варіанті' : 'за прогнозом'}: ${formatScore(total, decimals)} з ${formatPoints(totalCap)}${
    target !== null ? `, ціль ${formatPoints(target)}${reached ? ' досягнута' : ''}` : ''
  }.`;

  return (
    <div className="relative size-44 shrink-0" role="img" aria-label={label} data-testid="score-ring">
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="size-full -rotate-90" aria-hidden="true">
        <circle cx={centre} cy={centre} r={RADIUS} fill="none" strokeWidth={STROKE} className="stroke-[var(--fill-track-future)]" />
        <circle
          cx={centre}
          cy={centre}
          r={RADIUS}
          fill="none"
          strokeWidth={STROKE}
          strokeLinecap="round"
          strokeDasharray={CIRCUMFERENCE}
          strokeDashoffset={CIRCUMFERENCE * (1 - share)}
          className={`transition-[stroke-dashoffset,stroke] duration-200 ease-out motion-reduce:transition-none ${
            reached ? 'stroke-[var(--stroke-now)]' : 'stroke-[var(--text-color-primary)]'
          }`}
        />
      </svg>
      {targetShare !== null ? (
        <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="pointer-events-none absolute inset-0 size-full" aria-hidden="true">
          <line
            x1={centre + inner * Math.cos(tickAngle)}
            y1={centre + inner * Math.sin(tickAngle)}
            x2={centre + outer * Math.cos(tickAngle)}
            y2={centre + outer * Math.sin(tickAngle)}
            strokeWidth={3}
            strokeLinecap="round"
            className="stroke-[var(--text-color-secondary)]"
          />
        </svg>
      ) : null}
      <div className={`absolute inset-0 flex flex-col items-center justify-center transition-opacity duration-150 ${pending ? 'opacity-60' : ''}`}>
        <span className="figures text-[2.5rem] leading-none font-medium tracking-[-0.03em] text-primary" data-testid="score-total">
          {formatScore(total, decimals)}
        </span>
        <span className="mt-1 text-caption text-secondary">з {formatPoints(totalCap)}</span>
        <span className={`mt-1 text-meta ${simulated ? 'text-accent' : 'text-muted'}`}>{simulated ? 'ваш варіант' : 'прогноз'}</span>
      </div>
    </div>
  );
}
