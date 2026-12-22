import { useSearchParams } from 'react-router';
import { useFreeRooms } from '@/api/free-rooms';
import { usePublicHistoryFrom, usePublicMeta } from '@/api/meta';
import { FreeRoomsList } from '@/components/public/free-rooms/FreeRoomsList';
import { ALL_PAIRS, freeCountLabel, pairLabel, readFreeRoomsParams } from '@/components/public/free-rooms/free-rooms';
import { isHistoryClosed, SCHEDULE_HISTORY_HINT } from '@/components/public/history';
import { useHomeDate } from '@/components/public/schedule/schedule-params';
import { useDocumentTitle } from '@/components/public/useDocumentTitle';
import { DateNav, EmptyState, ErrorState, LoadingRegion, PageHeader, Skeleton, StaleNote } from '@/components/ui';
import type { IsoDate } from '@/api/types';
import { useNow } from '@/hooks/useNow';
import { cn } from '@/lib/cn';
import { formatShortWeekdayDate, formatShortWeekdayInline, startOfWeek, todayInKyiv } from '@/lib/date';

function FreeRoomsSkeleton() {
  return (
    <LoadingRegion label="Шукаємо вільні аудиторії…">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-6 w-40" />
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-8">
          {Array.from({ length: 8 }, (_, index) => (
            <Skeleton key={index} className="h-12 w-full rounded-control" />
          ))}
        </div>
      </div>
    </LoadingRegion>
  );
}

/**
 * «Вільні аудиторії»: дата й пара → аудиторії, вільні на цій парі, за корпусами, з типом і місткістю. Без
 * параметрів сервер бере сьогодні й поточну чи наступну пару, і сторінка показує саме їх. Скасовані й перенесені
 * опублікованими розпорядженнями пари аудиторію звільняють; спортзал на кілька груп вільний, поки є місце.
 */
export default function FreeRoomsPage() {
  const [params, setParams] = useSearchParams();
  const requested = readFreeRoomsParams(params);
  const meta = usePublicMeta();
  const today = meta.data?.today ?? todayInKyiv();
  // без дати сервер бере сьогодні, навіть коли пари скінчилися (тоді — 1 пару вже минулого дня). Як і розклад,
  // після останнього дзвінка чи у вихідний питаємо наступний навчальний день: його 1 пару сервер обере сам
  const home = useHomeDate(today, requested.date === null);
  const auto = requested.date === null && home.date !== today ? home.date : null;
  const query = useFreeRooms(requested.date ?? auto, requested.pair);
  // поки не ясно, чи сьогоднішній день ще триває, відповідь про сьогодні не показуємо: інакше вона блимне й зміниться.
  // Попередня відповідь без дати в адресі — саме вона (вибір дати чи пари пише дату в адресу), тож теж не показуємо
  const deciding = requested.date === null && (!home.settled || query.isPlaceholderData);
  const historyFrom = usePublicHistoryFrom();
  const data = query.data;
  // Pending navigation should track the user's choice while previous results are still cached.
  const date: IsoDate = (query.isPlaceholderData ? (requested.date ?? auto) : data?.date) ?? requested.date ?? auto ?? today;
  const pair = (query.isPlaceholderData ? requested.pair : data?.pair) ?? requested.pair;
  const pairs = data?.date === date && data.pairs.length ? data.pairs : null;
  const slot = pairs?.find((p) => p.pair === pair);
  // пара, що йде зараз, — крапкою «зараз» у перемикачі: вибір і «зараз» — різні речі, тож не однією заливкою
  const { status } = useNow(pairs, { date });
  const nowPair = status?.kind === 'in-pair' ? status.current.pair : null;

  useDocumentTitle(pair ? `Вільні аудиторії: ${formatShortWeekdayInline(date)}, ${pair} пара` : 'Вільні аудиторії');

  const select = (next: { date?: IsoDate; pair?: number }) =>
    setParams(
      (prev) => {
        const out = new URLSearchParams(prev);
        out.set('date', next.date ?? date);
        const nextPair = next.pair ?? pair;
        if (nextPair) out.set('pair', String(nextPair));
        return out;
      },
      { replace: true },
    );

  const numbers = pairs?.map((p) => p.pair) ?? ALL_PAIRS;

  return (
    <div className="flex w-full flex-col gap-5 md:gap-7">
      <PageHeader
        size="headline"
        title="Вільні аудиторії"
        meta={
          pair ? (
            <span className="figures">
              {/* на папері немає вибору дати й пари, тож дату каже рядок під заголовком */}
              <span className="hidden print:inline">{formatShortWeekdayDate(date)} · </span>
              {pairLabel(pair, slot)}
            </span>
          ) : undefined
        }
        controls={
          <div className="print:hidden">
            <DateNav
              value={date}
              today={today}
              onChange={(next) => select({ date: next })}
              min={historyFrom ? startOfWeek(historyFrom) : undefined}
            />
          </div>
        }
      />

      <fieldset className="min-w-0 print:hidden" aria-label="Пара">
        <div className="grid grid-cols-4 gap-1 rounded-panel bg-sunken p-1 shadow-[inset_0_0_0_1px_var(--border-color-separator)] md:flex">
          {numbers.map((number) => {
            const current = pairs?.find((p) => p.pair === number);
            const now = number === nowPair;
            return (
              <label key={number} className="min-w-0 flex-1 cursor-pointer">
                <input
                  type="radio"
                  name="pair"
                  value={number}
                  className="peer sr-only"
                  aria-label={now ? `${pairLabel(number, current)}, зараз` : pairLabel(number, current)}
                  checked={pair === number}
                  onChange={() => select({ pair: number })}
                />
                {/* вибране — як сегмент «День / Тиждень»: поверхня на доріжці й синій текст, без суцільної заливки */}
                <span
                  className={cn(
                    'flex h-full min-h-11 flex-col items-center justify-center gap-0.5 rounded-[calc(var(--radius-panel)-4px)] px-1 py-2 text-ui font-[550] text-secondary figures',
                    'transition-[background-color,color,box-shadow] duration-150 hover-fine:text-primary motion-reduce:transition-none',
                    'peer-checked:bg-surface peer-checked:font-[650] peer-checked:text-accent peer-checked:shadow-lift dark:peer-checked:bg-active',
                    'peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus md:py-2.5',
                  )}
                >
                  <span className="inline-flex items-center gap-1.5">
                    {now ? <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-accent" /> : null}
                    <span>{number}<span className="hidden sm:inline"> пара</span></span>
                  </span>
                  {current ? (
                    <span className="whitespace-nowrap text-caption font-medium">
                      {current.startsAt}<span className="hidden lg:inline">–{current.endsAt}</span>
                    </span>
                  ) : null}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <div aria-live="polite" aria-busy={query.isFetching} className="flex min-w-0 flex-col gap-4">
        {isHistoryClosed(query.error) ? null : <StaleNote queries={[query]} what="вільні аудиторії" />}
        {query.isPending || deciding ? (
          <FreeRoomsSkeleton />
        ) : isHistoryClosed(query.error) ? (
          <EmptyState align="start" title="Ця дата вже в архіві" description={SCHEDULE_HISTORY_HINT} />
        ) : query.isLoadingError ? (
          <ErrorState
            error={query.error}
            title="Не вдалося знайти вільні аудиторії"
            onRetry={() => void query.refetch()}
            retrying={query.isFetching}
          />
        ) : !query.data.studyDay ? (
          <EmptyState align="start" title="Цього дня занять немає" description="Усі аудиторії вільні. Оберіть навчальний день." />
        ) : query.data.rooms.length === 0 ? (
          <EmptyState align="start" title="Усі аудиторії на цій парі зайняті" description="Спробуйте іншу пару чи інший день." />
        ) : (
          <div className="flex flex-col gap-3 transition-opacity inert:opacity-50" inert={query.isPlaceholderData}>
            <h2 className="text-heading font-semibold text-primary">{freeCountLabel(query.data.rooms.length)}</h2>
            <FreeRoomsList rooms={query.data.rooms} date={query.data.date} />
          </div>
        )}
      </div>
    </div>
  );
}
