import { isApiError } from '@/api/errors';
import { useBells } from '@/api/meta';
import { usePublicGroups, usePublicSchedule } from '@/api/public';
import { DayList, GridNamesProvider, lessonLinkSearch, noLessonsReasons } from '@/components/schedule';
import { EmptyState, ErrorState, useErrorCovered } from '@/components/ui';
import { nearestStudyDay } from '@/lib/date';
import { openScheduleHint } from '@/lib/labels';
import { asSentence } from '@/lib/schedule';
import { MoreLink } from '../MoreLink';
import { ScheduleSkeleton } from '../schedule/ScheduleSkeleton';
import { useStalled } from '../useStalled';
import { homeDayWords, useHomeDay } from './useHomeDay';
import { useRememberedGroup } from './useRememberedGroup';

/**
 * «4КІ1 сьогодні» (увечері — «4КІ1 завтра») — розклад групи, яку людина відкривала останньою, одразу на головній. Без рамки:
 * рядки лежать на тлі сторінки (одна панель на екран — і на головній її немає взагалі).
 */
export function LastViewedDay() {
  const group = useRememberedGroup();
  const covered = useErrorCovered();
  const home = useHomeDay();
  const query = usePublicSchedule('GROUP', group?.id, home.date, home.date, { enabled: Boolean(group) });
  const bells = useBells(group ? home.date : null);
  const stall = useStalled([group ? query : null]);
  const groups = usePublicGroups();

  if (!group || (query.isError && !query.data && covered) || (query.isPending && stall)) return null;
  const day = query.data?.days[0];
  // після останнього дзвінка — уже наступний день: «4КІ1 завтра», «4КІ1 на понеділок, 16 листопада»
  const { when, dated } = homeDayWords(home);
  // звичайний вхід, а не перехід до пари: поки це поточний день, дату не пишемо — тоді й завтра посилання відкриє свій тиждень
  const week = home.date === nearestStudyDay(home.today) ? '?view=week' : lessonLinkSearch({ view: 'week', date: home.date });

  let body;
  if (day && day.lessons.length > 0) {
    body = (
      <GridNamesProvider days={query.data?.days}>
        <DayList day={day} bells={bells.data?.slots} perspective="group" today={home.today} showHeader={false} />
      </GridNamesProvider>
    );
  } else if (day) {
    // причина з календаря, як на сторінці групи: практика чи спротив в аудиторії — не вихідний
    const reasons = noLessonsReasons([day], 'group');
    body = (
      <EmptyState
        size="sm"
        title={`У ${group.label} ${when}${dated ? ',' : ''} пар немає.`}
        description={reasons.length > 0 ? asSentence(reasons.join('; ')) : undefined}
        className="py-2"
      />
    );
  } else if (isApiError(query.error) && query.error.isNotFound && !query.error.isHistoryNotPublic) {
    // закладка застаріла: поки довідник груп вантажиться, він її ще перенесе на новий id — тоді силует;
    // якщо ні — одне спокійне речення, без «Спробувати ще раз» і без тексту сервера з id
    body = groups.isPending ? (
      <ScheduleSkeleton view="day" />
    ) : (
      <EmptyState size="sm" align="start" title={`Збережену групу ${group.label} більше не знайдено.`} description="Знайдіть її в пошуку вище." className="py-2" />
    );
  } else if (query.isError) {
    body = (
      <ErrorState
        error={query.error}
        size="sm"
        align="start"
        description={`Розклад ${group.label} зараз не відкривається.`}
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    );
  } else {
    body = <ScheduleSkeleton view="day" />;
  }

  return (
    <section aria-labelledby="last-viewed-heading" className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="last-viewed-heading" className="font-display text-title font-semibold text-primary">
          <span className="figures">{group.label}</span> {when}
        </h2>
        <MoreLink to={`${group.url}${week}`} hint={openScheduleHint('GROUP', 'на тиждень')}>
          Тиждень
        </MoreLink>
      </div>
      {body}
    </section>
  );
}
