import { useId } from 'react';
import { Link } from 'react-router';
import { usePublicChanges } from '@/api/public';
import type { IsoDate } from '@/api/types';
import { ErrorState, Skeleton, useErrorCovered } from '@/components/ui';
import { endOfStudyWeek, formatDateRange, startOfWeek } from '@/lib/date';
import { capitalize, countLabel } from '@/lib/labels';
import { useFavoritesStore } from '@/stores/favorites';
import { GroupHint } from '../GroupHint';
import { MoreLink } from '../MoreLink';
import { useStalled } from '../useStalled';
import { countChanges, isMyGroup } from '../changes/changes-filter';
import { WeekDayTabs } from '../schedule/WeekDayTabs';
import { homeDayWords, useHomeDay } from './useHomeDay';

/** «Змін», а не «замін»: тут і скасовані пари, інші аудиторії, додаткові — не лише інший викладач. */
const CHANGE_FORMS = ['зміна', 'зміни', 'змін'] as const;
const GROUP_FORMS = ['групі', 'групах', 'групах'] as const;

/**
 * «Заміни» на головній — одне речення, а не стіна табличок: скільки замін і чи є серед них своя група.
 * Оновлюється кожні 2 хвилини, поки сторінка відкрита.
 */
export function TodayChanges({ date, minDate, onSelect }: {
  date?: IsoDate;
  minDate?: IsoDate | null;
  onSelect?: (date: IsoDate) => void;
}) {
  const headingId = useId();
  const covered = useErrorCovered();
  const current = useHomeDay();
  const home = date ? { date, today: current.today, isToday: date === current.today } : current;
  const changes = usePublicChanges(home.date, { refetchInterval: 2 * 60_000 });
  const favorites = useFavoritesStore((state) => state.favorites);
  const recent = useFavoritesStore((state) => state.recent);
  const mine = new Set([...favorites, ...recent].filter((t) => t.type === 'GROUP').map((t) => t.id));
  // «Сьогодні» / «Завтра» / «На пʼятницю, 13 листопада,» — після дати з числом речення йде через кому
  const words = homeDayWords(home);
  const day = `${capitalize(words.when)}${words.dated ? ',' : ''}`;
  const onDay = `${words.onDay}${words.dated ? ',' : ''}`;
  const changesLink = home.isToday ? '/changes' : `/changes?date=${home.date}`;
  const stall = useStalled([changes]);

  // спільна помилка сторінки вже сказала, що сталося: блок без даних просто не показуємо
  if (changes.isError && !changes.data && covered && home.date === current.date) return null;
  // немає мережі чи сервер мовчить — про це вже сказав рядок сторінки; порожній силует не тримаємо
  if (changes.isPending && stall && home.date === current.date) return null;
  let body;
  if (changes.isPending && stall) {
    body = <p className="text-body text-secondary">Чекаємо на дані про заміни.</p>;
  } else if (changes.isPending) {
    body = (
      // рядки висотою з рядок тексту (24 px): у широкій колонці речення вміщається в один, у вузькій — у два,
      // тож «Усі групи» під ним не підскакують, коли відповідь приходить
      <div className="flex flex-col" aria-hidden="true">
        <span className="flex h-6 items-center">
          <Skeleton className="h-4 w-full lg:w-4/5" />
        </span>
        <span className="flex h-6 items-center lg:hidden">
          <Skeleton className="h-4 w-2/3" />
        </span>
      </div>
    );
  } else if (changes.isLoadingError) {
    body = <ErrorState error={changes.error} size="sm" align="start" onRetry={() => void changes.refetch()} retrying={changes.isFetching} />;
  } else if (changes.data.groups.length === 0) {
    body = (
      <p className="text-body text-secondary">
        {changes.data.order
          ? `${day} змін немає — заняття за розкладом.`
          : changes.data.studyDay
            ? `Розпорядження ${onDay} ще не опубліковано. Поки що діє звичайний розклад.`
            : `${day} занять немає.`}
      </p>
    );
  } else {
    const groups = changes.data.groups;
    const rows = countChanges(groups);
    const own = groups.filter((g) => isMyGroup(mine, g.group.id));
    body = (
      <p className="text-body text-secondary">
        {day} {countLabel(rows, CHANGE_FORMS)} у {countLabel(groups.length, GROUP_FORMS)}
        {own.length > 0 ? (
          <>
            , серед них у{' '}
            {own.map(({ group }, index) => (
              <span key={group.code}>
                {index > 0 ? ', ' : null}
                <GroupHint code={group.code} when={words.onDay}>
                  <Link
                    to={`/g/${encodeURIComponent(group.code)}?date=${changes.data.date}&view=day`}
                    className="press-text rounded-tag font-[650] text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                  >
                    <span className="u-line">{group.code}</span>
                  </Link>
                </GroupHint>
              </span>
            ))}
          </>
        ) : null}
        .
      </p>
    );
  }

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
        <h2 id={headingId} className="font-display text-title font-semibold text-primary">Заміни</h2>
        {onSelect ? (
          <span className="text-ui font-medium text-secondary">{formatDateRange(startOfWeek(home.date), endOfStudyWeek(home.date))}</span>
        ) : null}
      </div>
      <div className="flex flex-col gap-3.5 rounded-panel border border-separator bg-surface p-4 lg:p-5">
        {onSelect ? (
          <WeekDayTabs
            label="День замін"
            weekStart={startOfWeek(home.date)}
            value={home.date}
            today={home.today}
            minDate={minDate}
            onChange={onSelect}
            className="border-0 p-0"
          />
        ) : null}
        <div aria-live="polite" className="border-t border-separator pt-3.5">{body}</div>
        <MoreLink to={changesLink}>Усі заміни</MoreLink>
      </div>
    </section>
  );
}
