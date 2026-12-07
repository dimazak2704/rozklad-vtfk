import type { CalendarPeriod } from '@/api/calendar';
import type { IsoDate } from '@/api/types';
import { cn } from '@/lib/cn';
import { formatShortWeekdayDate } from '@/lib/date';
import { KindSwatch } from './KindSwatch';
import { EFFECT_LABEL, STUDY_MODE_LABEL } from './labels';
import { periodAudience, periodKindOf, supervisorsLabel } from './periods';
import { periodTiming, timingLabel, workingDays, workingDaysLabel } from './semester-gantt';

/** Повний перелік, кого стосується: усі коди груп (без «та ще»), курс чи «Усі групи». */
function fullAudience(period: CalendarPeriod): string {
  if (period.scope !== 'GROUPS') return periodAudience(period);
  return period.groups
    .map((g) => g.code)
    .sort((a, b) => a.localeCompare(b, 'uk', { numeric: true }))
    .join(', ');
}

/**
 * Картка періоду на графіку семестру: вид і що він робить, дати з днями тижня й тривалістю, де він відносно
 * сьогодні, повний перелік груп, аудиторія, керівники й примітка в розпорядженні.
 */
export function PeriodHoverCard({ period, today }: { period: CalendarPeriod; today: IsoDate }) {
  const kind = periodKindOf(period);
  const timing = periodTiming(period, today);
  const effect = kind.effect === 'ONLINE' && period.studyMode ? STUDY_MODE_LABEL[period.studyMode] : EFFECT_LABEL[kind.effect];
  return (
    <div className="flex max-w-80 flex-col gap-2 text-ui">
      <div className="flex flex-col gap-0.5">
        <p className="flex items-center gap-1.5 text-caption text-secondary">
          <KindSwatch color={kind.color} effect={kind.effect} />
          <span>
            {kind.name} · {effect}
          </span>
        </p>
        <p className="font-semibold text-pretty text-primary">{period.title}</p>
      </div>
      <div className="flex flex-col gap-0.5">
        <p className="text-secondary figures">
          {formatShortWeekdayDate(period.startsOn)} – {formatShortWeekdayDate(period.endsOn)}
          <span className="text-muted"> · {workingDaysLabel(workingDays(period.startsOn, period.endsOn))}</span>
        </p>
        {/* лише те, що йде зараз, — акцентом (DESIGN §2.1) */}
        <p className={cn('text-caption', timing.state === 'current' ? 'font-[550] text-accent' : 'text-muted')}>{timingLabel(timing)}</p>
      </div>
      <p className="text-secondary break-words">
        <span className="text-muted">Кого: </span>
        {fullAudience(period)}
      </p>
      {period.room || (period.supervisors?.length ?? 0) > 0 ? (
        <p className="text-secondary">
          {period.room ? `ауд. ${period.room.name}` : null}
          {period.room && period.supervisors?.length ? ' · ' : null}
          {period.supervisors?.length ? supervisorsLabel(period.supervisors) : null}
        </p>
      ) : null}
      {period.orderNote ? <p className="line-clamp-4 text-caption break-words text-secondary">У розпорядженні: «{period.orderNote}»</p> : null}
      <p className="text-caption text-muted">Натисніть смугу, щоб змінити період</p>
    </div>
  );
}
