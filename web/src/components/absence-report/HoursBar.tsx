/**
 * Смужка годин студента: неповажні — суцільна, поважні — світла з контуром, довжина відносно того, хто пропустив
 * найбільше в групі. Читається й без кольору (суцільне / порожнисте) — слова поруч кажуть те саме для читача екрана.
 */
import { cn } from '@/lib/cn';
import { barShares } from './model';

export interface HoursBarProps {
  excused: number;
  unexcused: number;
  /** Найбільше годин у групі: 100 % довжини. */
  max: number;
  className?: string;
}

export function HoursBar({ excused, unexcused, max, className }: HoursBarProps) {
  const share = barShares({ excused, unexcused }, max);
  if (share.unexcused + share.excused === 0) return null;
  return (
    <span aria-hidden="true" className={cn('flex h-2 w-full overflow-hidden rounded-full', className)}>
      {share.unexcused > 0 ? (
        <span className="h-full shrink-0 bg-[var(--fill-track-past)] motion-safe:transition-[width] motion-safe:duration-300" style={{ width: `${share.unexcused}%` }} />
      ) : null}
      {share.excused > 0 ? (
        <span
          className="h-full shrink-0 rounded-e-full bg-[var(--fill-track-future)] outline-1 -outline-offset-1 outline-[var(--fill-track-past)] motion-safe:transition-[width] motion-safe:duration-300"
          style={{ width: `${share.excused}%` }}
        />
      ) : null}
    </span>
  );
}

/** Позначення смужки: показується один раз над списком. */
export function HoursLegend() {
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1 text-caption text-secondary" aria-label="Позначення">
      <li className="flex items-center gap-2">
        <span aria-hidden="true" className="h-2 w-4 rounded-full bg-[var(--fill-track-past)]" />
        Неповажні
      </li>
      <li className="flex items-center gap-2">
        <span aria-hidden="true" className="h-2 w-4 rounded-full bg-[var(--fill-track-future)] outline-1 -outline-offset-1 outline-[var(--fill-track-past)]" />
        Поважні: позначка з причиною або довідка куратора
      </li>
    </ul>
  );
}
