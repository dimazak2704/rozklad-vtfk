import { BellRing, CalendarX, CircleCheck, FileCheck, Send, Undo2, UserX } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { Button } from '@/components/ui';
import { cn } from '@/lib/cn';
import type { IsoDate } from '@/api/types';
import { formatInstantTime, formatWeekdayDate, relativeDayLabel, todayInKyiv } from '@/lib/date';
import { plural } from '@/lib/labels';
import type { FeedItem, FeedKind } from '../model';

const ICON: Record<FeedKind, { icon: ReactNode; tone: string }> = {
  absence: { icon: <CalendarX aria-hidden="true" />, tone: 'text-secondary' },
  request: { icon: <Send aria-hidden="true" />, tone: 'text-change' },
  reminder: { icon: <BellRing aria-hidden="true" />, tone: 'text-change' },
  confirmed: { icon: <CircleCheck aria-hidden="true" />, tone: 'text-add' },
  declined: { icon: <UserX aria-hidden="true" />, tone: 'text-danger' },
  cancelled: { icon: <Undo2 aria-hidden="true" />, tone: 'text-muted' },
  applied: { icon: <FileCheck aria-hidden="true" />, tone: 'text-accent' },
  order: { icon: <FileCheck aria-hidden="true" />, tone: 'text-accent' },
};

const VISIBLE = 3;
const EVENT_FORMS = ['подія', 'події', 'подій'] as const;

/** Ключ у стані запису історії: розгорнута стрічка лишається розгорнутою після «Назад» з події. */
export const FEED_EXPANDED_STATE = 'feedExpanded';

function expandedIn(state: unknown): boolean {
  return typeof state === 'object' && state !== null && (state as Record<string, unknown>)[FEED_EXPANDED_STATE] === true;
}

interface ActivityFeedProps {
  items: readonly FeedItem[];
  /** Джерела (зміни, відсутності, розпорядження), що оновилися наживо після відкриття сторінки. */
  fresh: ReadonlySet<string>;
  /** Сьогоднішня дата (за Києвом): події інших днів відділяє тихий рядок «Вчора». */
  today?: IsoDate;
}

/** День події за Києвом: «23:50» учора не має читатися як пізніше за «00:30» сьогодні. */
function dayOf(instant: string): IsoDate {
  return todayInKyiv(new Date(instant));
}

/** Стрічка дня: хто що зробив і коли — найновіше згори, нові події наживо «наливаються» кольором. */
export function ActivityFeed({ items, fresh, today = todayInKyiv() }: ActivityFeedProps) {
  // розгорнутість — у стані цього запису історії, а не в памʼяті компонента: диспетчер відкрив сьому подію,
  // повернувся «Назад» — і бачить ту саму розгорнуту стрічку, а не три події з «Ще 7»
  const location = useLocation();
  const navigate = useNavigate();
  const all = expandedIn(location.state as unknown);
  const setAll = (next: boolean) => {
    const current: unknown = location.state;
    const state = typeof current === 'object' && current !== null ? (current as Record<string, unknown>) : {};
    void navigate(
      { pathname: location.pathname, search: location.search, hash: location.hash },
      { replace: true, preventScrollReset: true, state: { ...state, [FEED_EXPANDED_STATE]: next } },
    );
  };
  const shown = all ? items : items.slice(0, VISIBLE);
  // підсвічуємо лише найсвіжішу подію джерела: у зміни їх кілька (запит, відповідь, публікація)
  const latestOfSource = new Set<string>();
  const seenSources = new Set<string>();
  for (const item of items) {
    if (seenSources.has(item.sourceId)) continue;
    seenSources.add(item.sourceId);
    latestOfSource.add(item.id);
  }
  return (
    // `-mx-3`: час стоїть на одній лінії з заголовком розділу, тоновання наведення виступає назовні
    <div className="-mx-3 flex flex-col">
      <ol aria-label="Останні дії" aria-live="polite" aria-relevant="additions" className="flex flex-col">
        {shown.map((item, index) => {
          // рядок дня — перед першою подією іншого дня; сьогоднішні події згори його не мають
          const day = dayOf(item.at);
          const previous = index > 0 ? shown[index - 1] : undefined;
          const newDay = previous ? dayOf(previous.at) !== day : day !== today;
          const isFresh = fresh.has(item.sourceId) && latestOfSource.has(item.id);
          const meta = ICON[item.kind];
          const body = (
            <>
              <time dateTime={item.at} className="w-11 shrink-0 pt-px text-caption font-semibold text-secondary figures">
                {formatInstantTime(item.at)}
              </time>
              <span className={cn('mt-0.5 shrink-0 [&_svg]:size-4', meta.tone)}>{meta.icon}</span>
              <span className="min-w-0 text-ui text-secondary">{item.text}</span>
            </>
          );
          const rowClass = cn(
            'flex items-start gap-2.5 rounded-control px-3 py-2.5',
            isFresh && 'motion-safe:animate-[live-flash_2.4s_var(--ease-out)] bg-selected motion-safe:bg-transparent',
          );
          return (
            <Fragment key={item.id}>
              {newDay ? (
                <li className="px-3 pt-3 pb-1 text-meta font-semibold text-muted">{relativeDayLabel(day, today) ?? formatWeekdayDate(day)}</li>
              ) : null}
              <li>
                {item.href ? (
                  <Link
                    to={item.href}
                    className={cn(
                      rowClass,
                      // натискання — миттєва заливка без зсуву (мишею й пальцем), відпускання тихо гасне
                      'transition-[background-color] duration-150 ease-out hover-fine:bg-hover active:bg-active active:duration-0 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus',
                    )}
                  >
                    {body}
                  </Link>
                ) : (
                  <div className={rowClass}>{body}</div>
                )}
              </li>
            </Fragment>
          );
        })}
      </ol>
      {items.length > VISIBLE ? (
        <Button variant="ghost" size="sm" className="mt-1 self-start" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Згорнути' : `Ще ${items.length - VISIBLE} ${plural(items.length - VISIBLE, EVENT_FORMS)}`}
        </Button>
      ) : null}
    </div>
  );
}
