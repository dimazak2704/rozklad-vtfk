import { ChevronRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useDailyLiveSync, useDashboard, useOrders } from '@/api/admin-daily';
import { useBells } from '@/api/meta';
import { OfflineState } from '@/components/admin-daily/OfflineState';
import { waitsForNetwork } from '@/components/admin-daily/network';
import { useChangesWorkspace } from '@/components/admin-daily/changes/useChangesWorkspace';
import { ActivityFeed } from '@/components/admin-daily/dashboard/ActivityFeed';
import { NeedsList, NeedsLoading } from '@/components/admin-daily/dashboard/NeedsList';
import { nextDayForward } from '@/components/admin-daily/dashboard/next-day';
import { useFreshSources } from '@/components/admin-daily/dashboard/useFreshSources';
import { useServiceAlerts } from '@/components/admin-daily/dashboard/useServiceAlerts';
import { waitingOutside, withWaiting } from '@/components/admin-daily/dashboard/waiting';
import { changePlace, momentText } from '@/components/admin-daily/format';
import { buildFeed, changeHref, distinctLessons, refusedChanges, strandedChanges, tallyWith } from '@/components/admin-daily/model';
import { useTeacherLabel } from '@/components/admin-daily/useTeacherLabel';
import { ResolvedProgress } from '@/components/admin-daily/ResolvedProgress';
import { NowIndicator } from '@/components/schedule';
import { KyivDial } from '@/components/schedule/KyivDial';
import {
  Button,
  ErrorState,
  LoadingRegion,
  PageErrorScope,
  PageHeader,
  Section,
  Skeleton,
  StaleNote,
  useSteadyFailure,
} from '@/components/ui';
import type { DashboardAlert, IsoDate, OrderSummaryDto } from '@/api/types';
import { useNow } from '@/hooks/useNow';
import { useWorkingDate } from '@/hooks/useWorkingDate';
import {
  formatWeekdayDate,
  formatWeekdayDateAfterDo,
  formatWeekdayDateAfterNa,
  isWeekend,
  relativeDayLabel,
  shiftStudyDay,
  todayInKyiv,
} from '@/lib/date';
import { countLabel, PAIR_FORMS } from '@/lib/labels';

/** «, виправлене о 19:25» — щоб рішення, пізніше за публікацію, не здавалося поза документом; іншого дня — з датою. */
function correctedText({ publishedAt, correctedAt }: OrderSummaryDto): string {
  return correctedAt ? `, виправлене ${momentText(correctedAt, todayInKyiv(new Date(publishedAt ?? correctedAt)))}` : '';
}

/** Тихе посилання «Усі заміни →» праворуч від заголовка розділу. */
function SectionLink({ to, children }: { to: string; children: string }) {
  return (
    <Link
      to={to}
      className="group/link -my-1 inline-flex min-h-9 items-center gap-0.5 rounded-control px-1 text-ui font-semibold text-accent underline-offset-4 hover-fine:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus pointer-coarse:-my-2.5 pointer-coarse:min-h-11"
    >
      {children}
      {/* та сама мова, що й «Усі заміни →» на головній: під мишею стрілка підʼїжджає на 3 px */}
      <ChevronRight
        aria-hidden="true"
        className="size-4 transition-transform duration-200 ease-out motion-reduce:transition-none rtl:rotate-180 pointer-fine:group-hover/link:translate-x-[3px]"
      />
    </Link>
  );
}

/** Наступний навчальний день після `date`: дата, як його назвати і що на ньому ще відкрито. */
function useNextStudyDay(date: IsoDate) {
  const next = shiftStudyDay(date, 1);
  const dashboard = useDashboard(next);
  const summary = dashboard.isPlaceholderData ? undefined : dashboard.data;
  // від сьогодні, а не від `date`: вихідний, на який дивляться, може бути за два тижні
  const isTomorrow = relativeDayLabel(next, todayInKyiv()) === 'Завтра';
  // «середу, 13 листопада» → «середу»: у кнопці вистачає дня тижня
  const weekday = formatWeekdayDateAfterNa(next).split(',')[0] ?? '';
  return {
    next,
    forward: summary ? nextDayForward(summary, { isTomorrow, weekday }) : null,
    goLabel: isTomorrow ? 'Перейти на завтра' : `Перейти на ${weekday}`,
  };
}

function NextDayButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button variant="secondary" onClick={onClick} iconEnd={<ChevronRight aria-hidden="true" className="size-4 rtl:rotate-180" />}>
      {label}
    </Button>
  );
}

function Weekend({ date, onNextDay }: { date: IsoDate; onNextDay: (next: IsoDate) => void }) {
  const { next, forward } = useNextStudyDay(date);
  return (
    <section className="campus" aria-labelledby="weekend-title">
      <div className="day-summary flex flex-col items-start">
        <h2 id="weekend-title" className="font-display text-title font-bold text-primary">Вихідний</h2>
        {forward ? <p className="text-secondary">{forward.text}</p> : null}
        <NextDayButton label={`До ${formatWeekdayDateAfterDo(next)}`} onClick={() => onNextDay(next)} />
      </div>
    </section>
  );
}

/**
 * Пари вже скінчилися: замість доріжки з восьми сірих смуг — один рядок, що дивиться вперед:
 * «Пари закінчилися о 18:10. Завтра 3 пари без заміни.» і перехід на наступний навчальний день.
 */
function DayOver({ endsAt, date, onNextDay }: { endsAt: string; date: IsoDate; onNextDay: (next: IsoDate) => void }) {
  const { next, forward, goLabel } = useNextStudyDay(date);
  return (
    <section aria-label="Стан навчального дня" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-4 sm:px-6">
      <p className="text-body text-secondary">
        <span className="font-[650] text-primary">
          Пари закінчилися о <span className="figures">{endsAt}</span>.
        </span>
        {forward ? ` ${forward.text}` : null}
      </p>
      <NextDayButton label={goLabel} onClick={() => onNextDay(next)} />
    </section>
  );
}

/**
 * Верхня смуга правої панелі: годинник і «Зараз 2 пара · ще 25 хв» на тоні «сьогодні», під ними — що чекає на
 * наступний навчальний день. Час цифрами не дублюємо: він уже в годиннику й у верхній панелі.
 */
function DayNow({ date, onNextDay }: { date: IsoDate; onNextDay: (next: IsoDate) => void }) {
  const bells = useBells(date);
  const slots = bells.data?.slots;
  const { status } = useNow(slots && slots.length > 0 ? slots : null, { date });
  const { next, forward, goLabel } = useNextStudyDay(date);
  // місце героя тримаємо, поки дзвінки їдуть: інакше він вставиться згори й зсуне весь екран
  if (bells.isPending) {
    return (
      <LoadingRegion label="Завантажуємо стан дня…" className="flex items-center gap-3 px-4 py-4 sm:px-6">
        <Skeleton className="size-12 rounded-full" />
        <Skeleton className="h-4 w-40" />
      </LoadingRegion>
    );
  }
  if (!slots || slots.length === 0) return null;
  // канікули чи свято серед тижня, будній день поза семестром: дзвінки є, а пар немає
  const studyDay = bells.data?.studyDay !== false;
  if (studyDay && status?.kind === 'after-day') return <DayOver endsAt={status.last.endsAt} date={date} onNextDay={onNextDay} />;
  return (
    <div className="flex flex-col divide-y divide-separator">
      {studyDay ? (
        <div className="flex items-center gap-3 bg-today-wash px-4 py-3 sm:px-6">
          <KyivDial className="size-12 shrink-0" />
          <NowIndicator bells={slots} date={date} className="min-w-0 text-body font-semibold text-primary [&>span:first-child]:whitespace-normal" variant="inline" />
        </div>
      ) : (
        <p className="px-4 py-4 text-body font-[650] text-primary sm:px-6">Сьогодні занять немає.</p>
      )}
      {forward?.needsAttention ? (
        <section
          aria-label="Наступний навчальний день"
          className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 sm:px-6"
        >
          <p className="text-body text-secondary">{forward.text}</p>
          <NextDayButton label={goLabel} onClick={() => onNextDay(next)} />
        </section>
      ) : null}
    </div>
  );
}

/**
 * «Сьогодні» диспетчера: живий стан дня, що потребує рішення (пари, сповіщення й зламані сервіси реченнями) і
 * останні дії. Заголовок — назва дня, як у меню й посиланнях назад («Сьогодні», «Завтра» чи дата).
 * Одне головне число — «Вирішено 3 з 7 пар»; дорога далі — посиланням у заголовку розділу, а не кнопкою над героєм.
 */
export default function DashboardPage() {
  const { date, today, setDate } = useWorkingDate();
  useDailyLiveSync();
  const dashboard = useDashboard(date);
  const workspace = useChangesWorkspace(date, 'day');
  const orders = useOrders({ from: date, to: date });
  // keepPreviousData тримає дані попередньої дати, поки нові не прийшли; без мережі вони не прийдуть,
  // тож показуємо лише дані саме цієї дати, а замість решти — «немає звʼязку»
  const summary = dashboard.isPlaceholderData ? undefined : dashboard.data;
  const dayOrders = orders.isPlaceholderData ? undefined : orders.data;
  const offline = waitsForNetwork(dashboard) || waitsForNetwork(orders) || workspace.offline;
  const published = useMemo(
    () =>
      (dayOrders?.items ?? [])
        .filter((o) => o.status === 'PUBLISHED')
        .sort((a, b) => (b.number ?? 0) - (a.number ?? 0))[0] ?? null,
    [dayOrders],
  );

  // одна помилка на сторінку: дані панелі, розпорядження дня й відсутності з рішеннями. Запит, що чекає мережі, про
  // збій сервера вже не каже: на його місці «немає звʼязку»
  const panelOffline = waitsForNetwork(dashboard);
  const panel = useSteadyFailure(dashboard, date, summary !== undefined || panelOffline);
  const ordersQuery = useSteadyFailure(orders, date, dayOrders !== undefined || waitsForNetwork(orders));
  const workspaceQuery = {
    isError: Boolean(workspace.error),
    error: workspace.error,
    isFetching: workspace.loading,
    data: workspace.complete ? workspace.entries : undefined,
    refetch: workspace.retry,
  };
  // силует — лише до першої відповіді на цю дату; далі показане лишається, поки їдуть пари щойно доданого
  // відсутнього чи повторюється невдалий запит: інакше список зникав би з-під курсора й губив фокус
  const [settledDate, setSettledDate] = useState<IsoDate | null>(null);
  if (!workspace.loading && settledDate !== date) setSettledDate(date);
  const settling = workspace.unanswered || (workspace.loading && settledDate !== date);

  const dayChanges = useMemo(() => [...workspace.changesById.values()], [workspace.changesById]);
  const name = useTeacherLabel();
  const feed = useMemo(
    () => (workspace.offline ? [] : buildFeed(dayChanges, workspace.absences, dayOrders?.items ?? [], date, name)),
    [workspace.offline, dayChanges, workspace.absences, dayOrders, date, name],
  );

  // стрічка складається з відсутностей, змін і розпоряджень: поки їдуть не всі, три видимі рядки підміняли б
  // одне одного під курсором, а читач екрана зачитував би події, яких за мить уже не видно
  const feedLoading = (settling && (!workspace.error || workspace.complete)) || (!dayOrders && orders.isFetching && !ordersQuery.isError);
  // події, що прийшли наживо після відкриття сторінки, коротко підсвічуються
  const fresh = useFreshSources();
  const serviceAlerts = useServiceAlerts(summary);

  const weekend = isWeekend(date);
  const relative = relativeDayLabel(date, today);
  // рішення про пари відсутнього, які ще їдуть, стануть рядками цих пар: окремими рядками вони були б лише на мить
  const placeable = dayChanges.filter((change) => !change.absenceId || workspace.lessonsStatus.get(change.absenceId) !== 'pending');
  const stranded = strandedChanges(workspace.entries, placeable);
  const refused = refusedChanges(workspace.entries, placeable, workspace.absences);
  const waiting = waitingOutside(workspace.entries, placeable);
  const tally = withWaiting(tallyWith(distinctLessons(workspace.entries), [...stranded, ...refused]), waiting);
  const needsAction = tally.open;
  const draftRows = summary?.orderDraft?.itemCount ?? 0;
  // не знаємо відсутніх чи пар хоч одного з них — ні числа, ні спокійного речення: решта пар може чекати рішення
  // (не вдалося лише оновити вже показане — усе відоме, про збій каже StaleNote)
  const pairsFailed = workspaceQuery.isError && !workspace.complete;
  const pairsMissing = pairsFailed || workspace.offline;
  const pairsKnown = !pairsMissing && !settling;
  // пари щойно доданого відсутнього ще їдуть: відоме число лишається, але «вирішено все» — уже здогад
  const guessing = workspace.loading && tally.open === 0 && tally.waiting === 0;

  const changesLink = `/admin/changes?date=${date}`;
  const ordersLink = `/admin/orders?date=${date}`;
  // наступний крок дня — тихе посилання в заголовку розділу, над тим, що воно підсумовує
  const next =
    weekend || settling ? null : pairsKnown && !workspace.loading && needsAction === 0 && (summary?.confirmed ?? 0) > 0 ? (
      <SectionLink to={ordersLink}>До розпорядження</SectionLink>
    ) : tally.total > 0 ? (
      <SectionLink to={changesLink}>Усі заміни</SectionLink>
    ) : null;

  const calm =
    workspace.absences.length === 0
      ? `${relative ? `${relative} н` : 'Н'}іхто не відсутній — замін не потрібно.`
      : tally.total === 0
        ? 'У відсутніх викладачів цього дня немає пар — замін не потрібно.'
        : tally.waiting > 0
          ? `Рішення є для всіх пар, ${countLabel(tally.waiting, PAIR_FORMS)} ще ${tally.waiting === 1 ? 'чекає' : 'чекають'} відповіді викладача.`
          : // «Усі пари вирішено» вже стоїть під назвою дня, а неопубліковане сервер називає сповіщенням; без його
            // панелі не знаємо, чи є такі рядки, тож про розпорядження мовчимо
            summary && published && draftRows === 0
            ? `Розпорядження №${published.number ?? '—'} опубліковане${published.publishedAt ? ` ${momentText(published.publishedAt)}` : ''}${correctedText(published)}.`
            : 'Нових рішень не потрібно.';
  // панель сервера (сповіщення, лічильники) не прийшла, а пари відсутніх — уже тут: список пар показуємо й так,
  // інакше головний блок екрана лишався б порожньою рамкою під рядком помилки. Без мережі — теж, якщо є що показати
  const pairsWithoutSummary = !summary && pairsKnown && (panel.isError || (panelOffline && workspace.entries.length > 0));
  // зміни без викладача поза списком пар (додаткова пара, ручна заміна): сервер веде лише на день, а тут — на саму зміну
  const outside: DashboardAlert[] = [
    ...stranded.map((change) => ({
      kind: 'SUBSTITUTE_ABSENT' as const,
      severity: 'ERROR' as const,
      message: `Замінник відсутній: ${changePlace(change)}. Скасуйте цю зміну.`,
      link: changeHref(change),
    })),
    ...refused.map((change) => ({
      kind: 'DECLINED' as const,
      severity: 'ERROR' as const,
      message: `Відмова: ${change.new.teacher ? `${name(change.new.teacher)}, ` : ''}${changePlace(change)}. Потрібне інше рішення.`,
      link: changeHref(change),
    })),
  ];

  return (
    <div className="flex flex-col gap-5 lg:gap-6">
      <PageHeader
        title={relative ?? formatWeekdayDate(date)}
        meta={
          weekend ? null : (settling || guessing) && !pairsMissing ? (
            // місце під «Вирішено 4 з 8 пар», поки пари й рішення їдуть: нічого не стрибає
            <span aria-hidden="true" className="flex h-[1.375rem] items-center">
              <Skeleton className="h-3 w-48" />
            </span>
          ) : pairsKnown && tally.total > 0 ? (
            <ResolvedProgress done={tally.done} waiting={tally.waiting} total={tally.total} />
          ) : null
        }
      />

      {weekend ? (
        <Weekend date={date} onNextDay={setDate} />
      ) : (
        <PageErrorScope queries={[panel, ordersQuery, workspaceQuery]} className="gap-5 lg:gap-6">
          <StaleNote queries={[panel, ordersQuery, workspaceQuery]} what="дані дня" />
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] xl:gap-9">
            <Section title="Потребують уваги" actions={next} className="gap-3 rounded-panel border border-default bg-surface p-4 sm:p-6">
              {offline && !summary && !pairsWithoutSummary ? (
                <OfflineState size="sm" />
              ) : pairsWithoutSummary ? (
                <NeedsList
                  entries={workspace.entries}
                  alerts={[]}
                  outside={outside}
                  waiting={waiting}
                  serviceAlerts={serviceAlerts}
                  changes={dayChanges}
                  date={date}
                  pairsKnown
                  pending={workspace.loading}
                  calm={calm}
                />
              ) : !summary || (settling && !pairsMissing) ? (
                // чекаємо пари всіх відсутніх: по одному вони вставлялися б угорі й зсували рядок з-під курсора,
                // а зміни відсутніх, чиї пари ще їдуть, на мить ставали б окремими рядками внизу
                panel.isError || pairsFailed ? (
                  <ErrorState error={panel.error ?? workspaceQuery.error} size="sm" inset />
                ) : (
                  <NeedsLoading />
                )
              ) : (
                <NeedsList
                  entries={workspace.entries}
                  alerts={summary.alerts}
                  outside={outside}
                  waiting={waiting}
                  confirmed={summary.confirmed}
                  serviceAlerts={serviceAlerts}
                  changes={dayChanges}
                  date={date}
                  pairsKnown={!pairsMissing}
                  pending={workspace.loading && !pairsMissing}
                  calm={calm}
                />
              )}
            </Section>

            {/* права колонка — така сама біла панель, як ліва: стан дня смугою згори, під нею стрічка подій */}
            <div className="flex min-w-0 flex-col divide-y divide-separator overflow-clip rounded-panel border border-default bg-surface">
              {relative === 'Сьогодні' ? <DayNow date={date} onNextDay={setDate} /> : null}
              <Section title="Останні дії" className="gap-3 p-4 sm:p-6">
                {workspace.offline ? (
                  <OfflineState size="sm" />
                ) : feedLoading ? (
                  <LoadingRegion label="Завантажуємо події…" className="flex flex-col gap-2 px-3 py-2">
                    {[0, 1, 2, 3].map((key) => (
                      <Skeleton key={key} className="h-5 w-full" />
                    ))}
                  </LoadingRegion>
                ) : feed.length === 0 ? (
                  pairsFailed ? (
                    <ErrorState error={workspaceQuery.error} size="sm" inset />
                  ) : (
                    <p className="py-1 text-body text-secondary">Подій ще немає.</p>
                  )
                ) : (
                  <ActivityFeed items={feed} fresh={fresh} today={today} />
                )}
              </Section>
            </div>
          </div>
        </PageErrorScope>
      )}
    </div>
  );
}
