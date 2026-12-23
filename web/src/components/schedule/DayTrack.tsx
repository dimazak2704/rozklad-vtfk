import { Fragment } from 'react';
import type { PairStatus, TimedSlot } from '@/lib/bells';
import { cn } from '@/lib/cn';
import { Tooltip } from '../ui/Tooltip';
import { NOW_PILL_WIDTH, nowPosition, pillOffset, segmentHint, trackGap, trackMoment, type SegmentState } from './track-hint';

/**
 * Ширина доріжки, вужче за яку підпис часу вже не вміщається у свою колонку (≈ 3.25rem на пару).
 * Тоді підписи стоять одним рядком під доріжкою: поточна пара ліворуч, наступна праворуч.
 * Класи — буквальні рядки, щоб Tailwind їх побачив.
 */
const NARROW: Record<number, { columns: string; row: string }> = {
  1: { columns: '@max-[4rem]/track:hidden', row: '@max-[4rem]/track:flex' },
  2: { columns: '@max-[7rem]/track:hidden', row: '@max-[7rem]/track:flex' },
  3: { columns: '@max-[10rem]/track:hidden', row: '@max-[10rem]/track:flex' },
  4: { columns: '@max-[14rem]/track:hidden', row: '@max-[14rem]/track:flex' },
  5: { columns: '@max-[17rem]/track:hidden', row: '@max-[17rem]/track:flex' },
  6: { columns: '@max-[20rem]/track:hidden', row: '@max-[20rem]/track:flex' },
  7: { columns: '@max-[24rem]/track:hidden', row: '@max-[24rem]/track:flex' },
  8: { columns: '@max-[27rem]/track:hidden', row: '@max-[27rem]/track:flex' },
};
const NARROW_MAX = { columns: '@max-[32rem]/track:hidden', row: '@max-[32rem]/track:flex' };

function segmentState(slot: TimedSlot, minutes: number): SegmentState {
  if (minutes >= slot.end) return 'past';
  if (minutes >= slot.start) return 'current';
  return 'future';
}

const clockLabel = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(Math.floor(minutes % 60)).padStart(2, '0')}`;

/**
 * Доріжка дня на одній сітці з однаковими колонками: шар «зараз», смуги пар, підписи. Пари однакової ширини,
 * проміжок 8 px (довга перерва ≥ 20 хв — 20 px): ритм без осі часу.
 * Під кожною смугою — номер пари; біля пари, на якій зосереджено увагу (поточна, а в перерві й до занять —
 * наступна), стоїть «N пара» і її час, біля наступної під час пари — час початку. Підписи в колонках, тож не
 * накладаються. «Зараз» — пігулка з годинником і риска до точної хвилини; пігулка лежить на шарі на всю
 * ширину доріжки й притискається до її країв, тому в перерві (вузький проміжок) не обрізається.
 */
export function DayTrack({
  slots,
  status,
  minutes,
  ownPairs,
  showTimes = false,
  className,
}: {
  slots: readonly TimedSlot[];
  status: PairStatus;
  minutes: number;
  ownPairs?: ReadonlySet<number> | null;
  /** Show the full bell schedule when the track has a row of its own. */
  showTimes?: boolean;
  className?: string;
}) {
  // колонки: пара, проміжок, пара, проміжок, …, пара
  const template = slots
    .map((slot, index) => {
      const next = slots[index + 1];
      return next ? `minmax(0,1fr) ${trackGap(slot, next)}px` : 'minmax(0,1fr)';
    })
    .join(' ');
  const column = (index: number) => index * 2 + 1;
  const indexOf = (pair: number | undefined) => (pair === undefined ? -1 : slots.findIndex((slot) => slot.pair === pair));

  const currentIndex = status.kind === 'in-pair' ? indexOf(status.current.pair) : -1;
  // пара, на якій увага: поточна; у перерві й до занять — та, що почнеться
  const focusIndex =
    currentIndex >= 0 ? currentIndex : status.kind === 'break' || status.kind === 'before-day' ? indexOf(status.next.pair) : -1;
  // наступна під час пари — тихо, лише час початку
  const laterIndex = status.kind === 'in-pair' ? indexOf(status.next?.pair) : -1;
  const progress = status.kind === 'in-pair' ? status.progress : 0;

  const position = status.kind === 'in-pair' || status.kind === 'break' ? nowPosition(slots, minutes) : null;
  const moment = position ? trackMoment(slots, minutes) : null;
  const narrow = NARROW[slots.length] ?? NARROW_MAX;
  const focus = focusIndex >= 0 ? slots[focusIndex] : undefined;
  const later = laterIndex >= 0 ? slots[laterIndex] : undefined;

  return (
    <div aria-hidden="true" className={cn('@container/track flex flex-col gap-1.5', className)}>
      <div className="grid grid-rows-[1.25rem_0.5rem_auto] gap-y-1.5" style={{ gridTemplateColumns: template }}>
        {/*
          шар «зараз» на всю ширину доріжки (рядки пігулки й смуг). Рухаються лише transform-обгортки завширшки
          з доріжку: їхні 100% — ширина доріжки. overflow-x-clip — щоб зсунуті обгортки не розширювали сторінку;
          по вертикалі не обрізає (clip, на відміну від hidden, не вмикає прокрутку другої осі)
        */}
        {position ? (
          <span
            data-now-layer=""
            className="pointer-events-none relative z-10 col-span-full row-span-2 row-start-1 min-w-0 overflow-x-clip"
          >
            <span className="absolute inset-x-0 top-0 h-full transition-transform duration-1000 ease-linear" style={{ transform: `translateX(${position})` }}>
              <span data-now-stem="" className="absolute start-0 top-5 -ms-px h-[0.875rem] w-0.5 rounded-full bg-accent" />
            </span>
            <span className="absolute inset-x-0 top-0 h-5 transition-transform duration-1000 ease-linear" style={{ transform: pillOffset(position) }}>
              <span
                data-now-pill=""
                className="absolute start-0 top-0 flex h-5 items-center justify-center gap-1 rounded-full bg-accent text-meta font-semibold whitespace-nowrap text-on-accent figures"
                style={{ width: NOW_PILL_WIDTH }}
              >
                <span className="font-medium">зараз</span>
                {clockLabel(minutes)}
              </span>
            </span>
          </span>
        ) : null}

        {slots.map((slot, index) => {
          const state = segmentState(slot, minutes);
          const isWindow = ownPairs ? !ownPairs.has(slot.pair) : false;
          const next = slots[index + 1];
          const tone =
            index === currentIndex || (index === focusIndex && status.kind !== 'in-pair')
              ? 'font-semibold text-accent'
              : index === laterIndex
                ? 'text-secondary'
                : 'text-muted';
          const named = showTimes || index === focusIndex || index === laterIndex;
          const time =
            showTimes || index === focusIndex ? (
              <>
                {slot.startsAt}
                <span className="hidden @[5.25rem]:inline">–{slot.endsAt}</span>
              </>
            ) : index === laterIndex ? (
              slot.startsAt
            ) : null;
          return (
            <Fragment key={slot.pair}>
              {/* наведення мишею на смугу називає пару й час (ціль вища за саму смугу: 8 px зверху й знизу) */}
              <Tooltip content={segmentHint(slot, state, isWindow)} side="bottom">
                <span data-track-segment="" className="row-start-2 -my-2 min-w-0 py-2" style={{ gridColumn: column(index) }}>
                  <span
                    className={cn(
                      'block h-2 overflow-hidden rounded-full',
                      // вікно — порожня пунктирна смуга і в минулому, і попереду: заняття тут не було й не буде
                      isWindow && state !== 'current' && 'border border-dashed border-default',
                      // минула пара — тонка смуга (половина висоти); під мишею стає повною, підказка каже час
                      !isWindow && state === 'past' && 'track-past bg-[var(--fill-track-past)]',
                      state === 'current' && 'bg-selected',
                      !isWindow && state === 'future' && 'bg-[var(--fill-track-future)]',
                    )}
                  >
                    {state === 'current' && index === currentIndex ? (
                      <span
                        className="block h-full origin-left rounded-full bg-accent transition-transform duration-1000 ease-linear rtl:origin-right"
                        style={{ transform: `scaleX(${Math.max(0.04, progress)})` }}
                      />
                    ) : null}
                  </span>
                </span>
              </Tooltip>
              {/* перерва зараз: проміжок між смугами світиться акцентом */}
              {next && moment?.at === 'gap' && moment.index === index ? (
                <span data-now-gap="" className="row-start-2 h-2 rounded-full bg-accent" style={{ gridColumn: column(index) + 1 }} />
              ) : null}
              {/* Compact tracks focus on the next bell. The full track labels every slot. */}
              <span
                data-track-label={slot.pair}
                className="@container row-start-3 flex min-w-0 flex-col overflow-clip text-caption leading-4 whitespace-nowrap figures"
                style={{ gridColumn: column(index) }}
              >
                <span className={tone}>
                  {slot.pair}
                  {named ? <span className="hidden @[2.75rem]:inline">{'\u00a0'}пара</span> : null}
                </span>
                {time ? (
                  <span data-track-time="" className={cn('mt-0.5', tone, narrow.columns)}>
                    {time}
                  </span>
                ) : null}
              </span>
            </Fragment>
          );
        })}
      </div>
      {/* вузька доріжка: час не вміщається в колонку — ті самі підписи одним рядком, увага ліворуч, далі праворуч */}
      {focus ? (
        <div data-track-narrow="" className={cn('hidden flex-wrap justify-between gap-x-3 gap-y-1 text-caption leading-4 whitespace-nowrap figures', narrow.row)}>
          <span className="font-semibold text-accent">
            {focus.pair}{'\u00a0'}пара · {focus.startsAt}–{focus.endsAt}
          </span>
          {later ? (
            <span className="text-secondary">
              далі {later.pair}{'\u00a0'}пара о{'\u00a0'}{later.startsAt}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
