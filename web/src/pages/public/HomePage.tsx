import { useState } from 'react';
import { buildUrl } from '@/api/client';
import { isApiError } from '@/api/errors';
import { useBells, usePublicHistoryFrom, usePublicMeta } from '@/api/meta';
import { publicSchedulePath, usePublicChanges, usePublicGroups, usePublicSchedule } from '@/api/public';
import type { IsoDate } from '@/api/types';
import { GroupsDirectory } from '@/components/public/home/GroupsDirectory';
import { LastViewedDay } from '@/components/public/home/LastViewedDay';
import { NowPanel } from '@/components/public/home/NowPanel';
import { nowPanelRange } from '@/components/public/home/now-range';
import { StallNote } from '@/components/public/home/StallNote';
import { ScheduleFinder } from '@/components/public/home/ScheduleFinder';
import { TodayChanges } from '@/components/public/home/TodayChanges';
import { useHomeDay } from '@/components/public/home/useHomeDay';
import { useRememberedGroup } from '@/components/public/home/useRememberedGroup';
import { useRepairSavedTargets } from '@/components/public/home/useRepairSavedTargets';
import { useDocumentTitle } from '@/components/public/useDocumentTitle';
import { failedToLoad, PageErrorScope } from '@/components/ui';

export default function HomePage() {
  const meta = usePublicMeta();
  const home = useHomeDay();
  const group = useRememberedGroup();
  // ті самі запити, що й у блоках (React Query їх обʼєднує): потрібні лише для спільної помилки
  const bells = useBells(meta.data?.studyDay ? meta.data.today : null);
  const groups = usePublicGroups();
  const historyFrom = usePublicHistoryFrom();
  const [selection, setSelection] = useState<{ anchor: IsoDate; date: IsoDate } | null>(null);
  // A manual preview expires when the homepage advances to the next study day.
  const changeDate = selection?.anchor === home.date && (!historyFrom || selection.date >= historyFrom) ? selection.date : home.date;
  const changes = usePublicChanges(changeDate);
  const day = usePublicSchedule('GROUP', group?.id, home.date, home.date, { enabled: Boolean(group) });
  // збережена група зникла (перевантаження бази): це не збій сторінки, а застаріла закладка — довідник
  // перенесе її на новий id або забуде, а сира відповідь сервера з id на головну не потрапляє
  const staleGroup = isApiError(day.error) && day.error.isNotFound && !day.error.isHistoryNotPublic;
  useRepairSavedTargets();
  const primaryQueries = [meta, bells, groups, group && !staleGroup ? day : null];
  const queries = [...primaryQueries, changes];
  // Keep an isolated preview failure next to its date picker. A shared outage still gets one retry.
  const pageQueries = primaryQueries.some(failedToLoad) ? queries : primaryQueries;
  // що з цього могло прийти зі збереженої копії Service Worker (адреси — як у клієнта API)
  const range = nowPanelRange(meta.data);
  const savedUrls = [
    buildUrl('/public/meta'),
    buildUrl('/public/changes', { date: changeDate }),
    group ? buildUrl(publicSchedulePath('GROUP', group.id), { from: home.date, to: home.date }) : undefined,
    group && range ? buildUrl(publicSchedulePath('GROUP', group.id), range) : undefined,
  ];

  useDocumentTitle('Розклад ВТФК');

  return (
    <PageErrorScope queries={pageQueries} title="Розклад зараз не завантажується" className="gap-5 md:gap-9">
      <StallNote queries={queries} savedUrls={savedUrls} />
      <NowPanel className="campus" />
      <div className="grid w-full items-start gap-8 md:grid-cols-[minmax(0,1.8fr)_minmax(17rem,1fr)] md:gap-10 lg:gap-16 xl:gap-20">
        <div className="flex min-w-0 flex-col gap-5 md:gap-7">
          <section aria-labelledby="find-heading" className="flex min-w-0 flex-col gap-2.5 md:gap-3.5">
            <h1 id="find-heading" className="font-display text-title font-semibold tracking-[-0.025em] text-primary">
              Знайти розклад
            </h1>
            <ScheduleFinder autoFocus />
          </section>
          {group ? <LastViewedDay /> : <GroupsDirectory />}
        </div>
        <aside aria-label={group ? 'Заміни й групи' : 'Заміни'} className="flex min-w-0 flex-col gap-8">
          <TodayChanges date={changeDate} minDate={historyFrom} onSelect={(date) => setSelection({ anchor: home.date, date })} />
          {group ? <GroupsDirectory /> : null}
        </aside>
      </div>
    </PageErrorScope>
  );
}
