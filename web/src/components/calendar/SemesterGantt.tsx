import { ChevronRight } from 'lucide-react';
import { useId, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import type { CalendarPeriod, CalendarWeek } from '@/api/calendar';
import type { IsoDate, Nullable, PeriodEffect } from '@/api/types';
import { Disclosure, HoverDetails, ParityMark, Tooltip } from '@/components/ui';
import { cn } from '@/lib/cn';
import { addDays, compareIsoDates, formatDateRange, formatDayMonth, parseIsoDate, startOfWeek } from '@/lib/date';
import { countLabel, MONTHS_NOMINATIVE } from '@/lib/labels';
import { BAR_BASE, BAR_TONE, fitStep, HIDE_BELOW, NEUTRAL_TONE, PAST_TONE, SHOW_BELOW } from './bar-style';
import { KindSwatch } from './KindSwatch';
import { EFFECT_LABEL, EFFECT_ORDER } from './labels';
import { PeriodHoverCard } from './PeriodHoverCard';
import { periodKindOf } from './periods';
import { buildGantt, compactAudience, kindCodes, periodWhat, WEEK_MENU_HINT, weekSummary, type DaySpan, type GanttBar, type GanttRow, type GroupsByCourse } from './semester-gantt';
import { WeekMenu } from './WeekMenu';

/** Вигляд смуги виду на графіку — для прикладу у формі виду періоду. */
export function PeriodBarSample({ code, name, color, effect }: { code: string; name: string; color: Nullable<string>; effect: PeriodEffect }) {
  return (
    <span className={cn(BAR_BASE, 'inline-flex max-w-full', BAR_TONE[effect])}>
      {color ? <KindSwatch color={color} effect={effect} /> : null}
      <span className="truncate">{[code.trim() || 'Код', name.trim()].filter(Boolean).join(' · ')}</span>
    </span>
  );
}

/** Висота доріжки й відступ рядка, rem. */
const LANE = 1.75;
const ROW_PAD = 0.375;

interface SemesterGanttProps {
  weeks: readonly CalendarWeek[];
  periods: readonly CalendarPeriod[];
  today: IsoDate;
  groupsByCourse: GroupsByCourse;
  onToggleWeek: ((week: CalendarWeek) => void) | null;
  onOpenPeriod: (period: CalendarPeriod) => void;
}

const pct = (value: number, total: number) => `${(value / total) * 100}%`;

function spanStyle(span: DaySpan, total: number): CSSProperties {
  return { left: pct(span.start, total), width: pct(span.end - span.start + 1, total) };
}

/**
 * Графік семестру: хто (увесь коледж, курси, а в курсі — групи) × навчальні дні. Смуги стоять з точністю до дня
 * й діляться доріжками, тож курс займає два-три рядки, а не рядок на кожен період. Тло знаменника, штрихування
 * канікул і лінія «сьогодні» йдуть через усі рядки. Тиждень у шапці відкриває меню зміни парності.
 */
export function SemesterGantt({ weeks, periods, today, groupsByCourse, onToggleWeek, onOpenPeriod }: SemesterGanttProps) {
  const model = useMemo(() => buildGantt({ weeks, periods, groupsByCourse, today }), [weeks, periods, groupsByCourse, today]);
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(() => new Set());
  const baseId = useId();
  const total = model.days.length;
  const currentWeek = startOfWeek(today);

  const months = useMemo(() => {
    const out: Array<{ start: number; count: number; label: string }> = [];
    weeks.forEach((week, index) => {
      // тиждень належить місяцю свого четверга (як ISO-тижні): 31.08–04.09 — це вже вересень
      const label = MONTHS_NOMINATIVE[parseIsoDate(addDays(week.weekStart, 3)).month - 1] ?? '';
      const last = out.at(-1);
      if (last && last.label === label) last.count += 1;
      else out.push({ start: index, count: 1, label });
    });
    return out;
  }, [weeks]);

  if (total === 0) return null;

  const toggleCourse = (course: number) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(course)) next.delete(course);
      else next.add(course);
      return next;
    });

  const renderBars = (row: GanttRow) =>
    row.bars.map((bar) => <Bar key={bar.period.id} bar={bar} total={total} today={today} groupsByCourse={groupsByCourse} onOpenPeriod={onOpenPeriod} />);

  return (
    <div className="flex flex-col gap-3">
      {/* графіку треба ~55rem — рівно стільки, скільки лишається на 1024 px зі згорнутою бічною панеллю (894 px);
          вужче — прокрутка вбік, а колонка назв рядків лишається на місці */}
      <div className="overflow-x-auto overscroll-x-contain rounded-panel border border-default bg-surface [--gantt-label:9.5rem]">
        <div className="relative min-w-[55rem]">
          <div aria-hidden="true" className="flex h-8 items-center border-b border-separator bg-sunken">
            <div className="sticky left-0 z-20 w-[var(--gantt-label)] shrink-0 self-stretch bg-sunken" />
            <div className="flex flex-1">
              {months.map((month) => (
                <span key={`${month.label}-${month.start}`} className="truncate ps-1.5 text-caption font-semibold text-secondary first-letter:uppercase" style={{ width: pct(month.count, weeks.length) }}>
                  {month.label}
                </span>
              ))}
            </div>
          </div>

          <div className="relative">
            {/* фон через усі рядки: межі тижнів, тло знаменника, штрихування вихідних для всіх, лінія «сьогодні» */}
            <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 left-[var(--gantt-label)] z-0">
              <div className="flex h-full">
                {weeks.map((week, index) => (
                  <div
                    key={week.weekStart}
                    data-parity={week.parity}
                    className={cn('h-full flex-1', index > 0 && 'border-s border-separator', week.parity === 'DENOMINATOR' && 'bg-[var(--fill-week-alt)]')}
                  />
                ))}
              </div>
              {model.dayOff.map((span) => (
                <div
                  key={`off-${span.start}`}
                  data-testid="gantt-day-off"
                  className="hatch absolute inset-y-0 bg-cancel-subtle/60 [--hatch-color:var(--border-color-cancel)]"
                  style={spanStyle(span, total)}
                />
              ))}
              {model.today !== null ? (
                <div data-testid="gantt-today" className="absolute top-12 bottom-0 w-[1.5px] -translate-x-1/2 bg-[var(--stroke-now)]" style={{ left: pct(model.today, total) }} />
              ) : null}
            </div>

            <div className="relative z-[1] flex border-b border-separator">
              <div className="sticky left-0 z-20 flex w-[var(--gantt-label)] shrink-0 items-end border-e border-separator bg-surface px-3 pb-1.5 text-meta text-muted">
                Тиждень
              </div>
              <div className="flex flex-1">
                {weeks.map((week) => (
                  <WeekHeader key={week.weekStart} week={week} current={week.weekStart === currentWeek} periods={periods} onToggleWeek={onToggleWeek} />
                ))}
              </div>
            </div>

            <GanttRowView row={model.all}>
              {renderBars(model.all)}
            </GanttRowView>
            {model.courses.map(({ course, row, groups }) => {
              const open = expanded.has(course);
              const groupsId = `${baseId}-course-${course}`;
              return (
                <div key={row.id}>
                  <GanttRowView
                    row={row}
                    header={
                      groups.length > 0 ? (
                        <button
                          type="button"
                          aria-expanded={open}
                          aria-controls={groupsId}
                          onClick={() => toggleCourse(course)}
                          className={cn(
                            '-mx-1.5 flex w-[calc(100%+0.75rem)] items-start gap-1 rounded-control px-1.5 py-0.5 text-start hover-fine:bg-hover',
                            'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus',
                          )}
                        >
                          <ChevronRight aria-hidden="true" className={cn('mt-0.5 size-4 text-muted transition-transform duration-150 motion-reduce:transition-none', open && 'rotate-90')} />
                          <span className="flex flex-col">
                            <span className="text-ui font-[550] text-primary">{row.label}</span>
                            {row.caption ? <span className="text-meta text-muted figures">{row.caption}</span> : null}
                          </span>
                        </button>
                      ) : undefined
                    }
                  >
                    {renderBars(row)}
                  </GanttRowView>
                  <div id={groupsId} hidden={!open}>
                    {open
                      ? groups.map((group) => (
                          <GanttRowView key={group.id} row={group} nested>
                            {renderBars(group)}
                          </GanttRowView>
                        ))
                      : null}
                  </div>
                </div>
              );
            })}

            {model.today !== null ? (
              <div aria-hidden="true" className="relative z-[1] flex h-6">
                <div className="sticky left-0 z-20 w-[var(--gantt-label)] shrink-0 border-e border-separator bg-surface" />
                <div className="relative flex-1">
                  <span
                    className="absolute top-1 -translate-x-1/2 rounded-full bg-accent px-1.5 text-meta leading-4 font-[550] whitespace-nowrap text-on-accent"
                    style={{ left: pct(model.today, total) }}
                  >
                    Сьогодні
                  </span>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
      <GanttLegend today={today} showToday={model.today !== null} codes={kindCodes(periods)} />
    </div>
  );
}

function GanttRowView({ row, header, nested = false, children }: { row: GanttRow; header?: ReactNode; nested?: boolean; children: ReactNode }) {
  const labelId = useId();
  return (
    <div role="group" aria-labelledby={labelId} data-row={row.id} className="relative z-[1] flex border-b border-separator">
      <div className={cn('sticky left-0 z-20 flex w-[var(--gantt-label)] shrink-0 border-e border-separator bg-surface py-1.5', nested ? 'ps-8 pe-3' : 'px-3')}>
        {header ? (
          <>
            {/* заголовок курсу — кнопка розгортання; група смуг називається просто курсом */}
            <span id={labelId} className="sr-only">
              {row.label}
            </span>
            {header}
          </>
        ) : nested ? (
          <span id={labelId} className="text-caption text-secondary figures">
            {row.label}
          </span>
        ) : (
          <span id={labelId} className="flex flex-col">
            <span className="text-ui font-[550] text-primary">{row.label}</span>
            {row.caption ? <span className="text-meta text-muted figures">{row.caption}</span> : null}
          </span>
        )}
      </div>
      <div className="relative flex-1" style={{ height: `${row.lanes * LANE + ROW_PAD * 2}rem` }}>
        {children}
      </div>
    </div>
  );
}

function Bar({
  bar,
  total,
  today,
  groupsByCourse,
  onOpenPeriod,
}: {
  bar: GanttBar;
  total: number;
  today: IsoDate;
  groupsByCourse: GroupsByCourse;
  onOpenPeriod: (period: CalendarPeriod) => void;
}) {
  const { period, span, lane } = bar;
  const kind = periodKindOf(period);
  const tone = bar.neutral ? NEUTRAL_TONE : bar.past ? PAST_TONE[kind.effect] : BAR_TONE[kind.effect];
  const longFit = fitStep(bar.label, Boolean(kind.color));
  const mediumFit = fitStep(bar.medium, Boolean(kind.color));
  const shortFit = fitStep(bar.short, Boolean(kind.color));
  // код без крапки вужчий: коли разом з крапкою він не вміщується, лишаємо код, а не порожнє коло
  const bareFit = fitStep(bar.short, false);
  const codeOverSwatch = Boolean(kind.color) && Number(bareFit) < Number(shortFit);
  // середній підпис — лише коли він справді вужчий за повний і ширший за код
  const withMedium = bar.medium !== bar.label && Number(mediumFit) < Number(longFit) && Number(mediumFit) > Number(shortFit);
  return (
    <HoverDetails label={`Період: ${period.title}`} content={<PeriodHoverCard period={period} today={today} />} pinOnClick={false}>
      <button
        type="button"
        onClick={(event) => {
          // натиск відкриває форму періоду, а не «закріплює» картку: інакше вона висить над діалогом
          event.preventDefault();
          onOpenPeriod(period);
        }}
        aria-label={`${periodWhat(period)}, ${compactAudience(period, groupsByCourse)}: ${formatDateRange(period.startsOn, period.endsOn)}. Відкрити період`}
        data-past={bar.past || undefined}
        // між сусідніми смугами — 2 px повітря, щоб вони не злипались
        style={{
          left: `calc(${pct(span.start, total)} + 1px)`,
          width: `calc(${pct(span.end - span.start + 1, total)} - 2px)`,
          top: `${ROW_PAD + lane * LANE}rem`,
        }}
        className={cn(
          '@container/bar absolute z-10',
          BAR_BASE,
          tone,
          'cursor-pointer transition-[box-shadow] duration-150 ease-out hover-fine:shadow-[inset_0_0_0_1px_currentColor] motion-reduce:transition-none',
          'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus',
        )}
      >
        {kind.color ? (
          <KindSwatch color={kind.color} effect={kind.effect} className={cn(bar.past && 'opacity-60', codeOverSwatch && HIDE_BELOW[shortFit])} />
        ) : null}
        {/* повний підпис; вужче — назва виду без груп; ще вужче — код виду; зовсім вузько — лише крапка.
            Усе разом — у картці й назві кнопки */}
        <span aria-hidden="true" className={cn('truncate', HIDE_BELOW[longFit])}>
          {bar.label}
        </span>
        {withMedium ? (
          <span aria-hidden="true" className={cn('hidden truncate', SHOW_BELOW[longFit], HIDE_BELOW[mediumFit])}>
            {bar.medium}
          </span>
        ) : null}
        <span aria-hidden="true" className={cn('hidden truncate', SHOW_BELOW[withMedium ? mediumFit : longFit], HIDE_BELOW[shortFit])}>
          {bar.short}
        </span>
        {codeOverSwatch ? (
          <span data-bar-code="" aria-hidden="true" className={cn('hidden', SHOW_BELOW[shortFit], HIDE_BELOW[bareFit])}>
            {bar.short}
          </span>
        ) : null}
      </button>
    </HoverDetails>
  );
}

function WeekHeader({
  week,
  current,
  periods,
  onToggleWeek,
}: {
  week: CalendarWeek;
  current: boolean;
  periods: readonly CalendarPeriod[];
  onToggleWeek: ((week: CalendarWeek) => void) | null;
}) {
  const during = periods.filter((p) => compareIsoDates(p.startsOn, week.weekEnd) <= 0 && compareIsoDates(p.endsOn, week.weekStart) >= 0).length;
  const { day, month } = parseIsoDate(week.weekStart);
  const summary = weekSummary(week);
  return (
    <div className="min-w-0 flex-1 p-0.5">
      <Tooltip
        content={
          <span className="flex flex-col">
            <span>{summary}</span>
            <span className="font-normal opacity-80">
              {week.overridden ? 'Парність змінено вручну' : 'Парність за чергуванням'}
              {during > 0 ? ` · ${countLabel(during, ['період', 'періоди', 'періодів'])}` : ''}
            </span>
            <span className="font-normal opacity-80">{WEEK_MENU_HINT}</span>
          </span>
        }
      >
        <WeekMenu week={week} onToggleWeek={onToggleWeek}>
          <button
            type="button"
            aria-current={current ? 'date' : undefined}
            aria-label={`${summary} Меню тижня`}
            data-overridden={week.overridden || undefined}
            // `data-state` на кнопці ставить підказка, тож відкрите меню видно за `aria-expanded`
            className={cn(
              'flex h-11 w-full cursor-pointer flex-col items-center justify-center gap-0.5 rounded-control border text-center',
              'transition-[background-color,border-color] duration-150 ease-out hover-fine:bg-hover aria-expanded:bg-hover motion-reduce:transition-none',
              'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus',
              // змінений вручну тиждень — пунктирний контур (форма «вручну»), а не колір
              week.overridden ? 'border-dashed border-control' : 'border-transparent',
              current && 'bg-selected hover-fine:bg-selected',
            )}
          >
            <span className="flex items-center gap-1">
              <span className={cn('text-ui leading-none font-semibold figures', current ? 'text-accent' : 'text-primary')}>{week.weekNumber}</span>
              <ParityMark parity={week.parity} className="size-3 text-muted" />
            </span>
            <span className="text-meta leading-none text-muted figures">
              {String(day).padStart(2, '0')}.{String(month).padStart(2, '0')}
            </span>
          </button>
        </WeekMenu>
      </Tooltip>
    </div>
  );
}

/** Leave the codes printed on short bars in view. Explain the chart symbols on demand. */
function GanttLegend({ today, showToday, codes }: { today: IsoDate; showToday: boolean; codes: ReadonlyArray<{ code: string; name: string }> }) {
  return (
    <div className="flex flex-wrap items-start gap-x-6 gap-y-1">
      <ul aria-label="Позначення графіка" className="flex min-h-9 flex-wrap items-center gap-x-4 gap-y-1.5 text-caption text-secondary empty:hidden pointer-coarse:min-h-11">
        {codes.map(({ code, name }) => (
          <li key={code} data-legend-code={code} className="inline-flex items-center gap-1">
            <span className="font-[650] text-primary">{code}</span>
            <span>— {name.charAt(0).toLocaleLowerCase('uk') + name.slice(1)}</span>
          </li>
        ))}
      </ul>
      <Disclosure summary="Кольори й позначки" className="grow basis-60">
        <ul aria-label="Кольори й позначки" className="flex flex-wrap items-center gap-x-4 gap-y-2 text-caption text-secondary">
          {EFFECT_ORDER.map((effect) => (
            <li key={effect} className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className={cn('h-2.5 w-4 rounded-[3px] border', BAR_TONE[effect])} />
              {EFFECT_LABEL[effect]}
            </li>
          ))}
          <li className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="hatch h-2.5 w-4 rounded-[3px] border border-cancel [--hatch-color:var(--border-color-cancel)]" />
            вихідний для всіх
          </li>
          <li className="inline-flex items-center gap-1.5">
            <ParityMark parity="NUMERATOR" className="size-3 text-muted" />
            чисельник
          </li>
          <li className="inline-flex items-center gap-1.5">
            <ParityMark parity="DENOMINATOR" className="size-3 text-muted" />
            знаменник (сіре тло)
          </li>
          <li className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-2.5 w-4 rounded-[3px] border border-dashed border-control" />
            парність змінено вручну
          </li>
          {showToday ? (
            <li className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="h-3 w-[1.5px] bg-[var(--stroke-now)]" />
              сьогодні, {formatDayMonth(today)}
            </li>
          ) : null}
        </ul>
      </Disclosure>
    </div>
  );
}
