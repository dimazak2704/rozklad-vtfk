import { useSearchParams } from 'react-router';
import { useFreeRooms } from '@/api/free-rooms';
import { usePublicHistoryFrom, usePublicMeta } from '@/api/meta';
import { FreeRoomsList } from '@/components/public/free-rooms/FreeRoomsList';
import { ALL_PAIRS, freeCountLabel, pairLabel, readFreeRoomsParams } from '@/components/public/free-rooms/free-rooms';
import { isHistoryClosed, SCHEDULE_HISTORY_HINT } from '@/components/public/history';
import { useDocumentTitle } from '@/components/public/useDocumentTitle';
import { DateNav, EmptyState, ErrorState, LoadingRegion, PageHeader, SegmentedControl, Skeleton } from '@/components/ui';
import type { IsoDate } from '@/api/types';
import { formatShortWeekdayDate, formatWeekdayDate, startOfWeek, todayInKyiv } from '@/lib/date';

function FreeRoomsSkeleton() {
  return (
    <LoadingRegion label="Шукаємо вільні аудиторії…">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-6 w-40" />
        <div className="grid gap-2 rounded-panel border border-default bg-surface p-3 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }, (_, index) => (
            <Skeleton key={index} className="h-12 w-full" />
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
  const query = useFreeRooms(requested.date, requested.pair);
  const meta = usePublicMeta();
  const today = meta.data?.today ?? todayInKyiv();
  const historyFrom = usePublicHistoryFrom();
  const data = query.data;
  const date: IsoDate = data?.date ?? requested.date ?? today;
  const pair = data?.pair ?? requested.pair;
  const pairs = data?.pairs.length ? data.pairs : null;
  const slot = pairs?.find((p) => p.pair === pair);

  useDocumentTitle(pair ? `Вільні аудиторії: ${formatShortWeekdayDate(date)}, ${pair} пара` : 'Вільні аудиторії');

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

  const pairOptions = (pairs?.map((p) => p.pair) ?? ALL_PAIRS).map((number) => ({
    value: String(number),
    label: String(number),
    ariaLabel: pairLabel(number, pairs?.find((p) => p.pair === number)),
  }));

  return (
    <div className="flex max-w-5xl flex-col gap-6">
      <PageHeader
        size="headline"
        title="Вільні аудиторії"
        meta={
          <>
            <span>{formatWeekdayDate(date)}</span>
            {pair ? (
              <>
                <span aria-hidden="true">·</span>
                <span>{pairLabel(pair, slot)}</span>
              </>
            ) : null}
          </>
        }
      />

      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <DateNav
          value={date}
          today={today}
          onChange={(next) => select({ date: next })}
          min={historyFrom ? startOfWeek(historyFrom) : undefined}
        />
        <SegmentedControl
          aria-label="Пара"
          value={pair ? String(pair) : ''}
          onValueChange={(next) => select({ pair: Number(next) })}
          options={pairOptions}
          className="w-full sm:w-fit"
        />
      </div>

      <div aria-live="polite" aria-busy={query.isFetching} className="flex min-w-0 flex-col gap-4">
        {query.isPending ? (
          <FreeRoomsSkeleton />
        ) : query.isError ? (
          isHistoryClosed(query.error) ? (
            <EmptyState align="start" title="Ця дата вже в архіві" description={SCHEDULE_HISTORY_HINT} />
          ) : (
            <ErrorState
              error={query.error}
              title="Не вдалося знайти вільні аудиторії"
              onRetry={() => void query.refetch()}
              retrying={query.isFetching}
            />
          )
        ) : !query.data.studyDay ? (
          <EmptyState align="start" title="Цього дня занять немає" description="Усі аудиторії вільні. Оберіть навчальний день." />
        ) : query.data.rooms.length === 0 ? (
          <EmptyState align="start" title="Усі аудиторії на цій парі зайняті" description="Спробуйте іншу пару чи інший день." />
        ) : (
          <>
            <p className="text-ui font-semibold text-secondary">{freeCountLabel(query.data.rooms.length)}</p>
            <FreeRoomsList rooms={query.data.rooms} />
          </>
        )}
      </div>
    </div>
  );
}
