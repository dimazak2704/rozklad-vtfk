import { Ellipsis } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { ACTIVE_ROUTES, navFor } from '@/app/routes';
import { useNavContext } from '@/app/useNavContext';
import { cn } from '@/lib/cn';
import { activeNavId } from './activeSection';
import { useUnreadInbox } from './inbox-hooks';
import { INBOX_ROUTE_IDS } from './inbox-model';
import { buildTabs, profilePath, type TabItem, type TabLayout } from './tab-model';

/**
 * Шторка «Ще» (і бібліотека шторок vaul під нею) — окремою частиною коду: на компʼютері її не відкривають ніколи, а
 * на телефоні — лише на дотик, тож у коді старту вона зайва (бюджет оболонки, docs/diploma/PERFORMANCE.md).
 */
const loadMoreSheet = () => import('./MoreSheet');
const MoreSheet = lazy(() => loadMoreSheet().then((module) => ({ default: module.MoreSheet })));

const TAB = cn(
  'group/tab flex min-w-0 flex-1 flex-col items-center justify-center gap-1 pt-1 pb-1.5 outline-none',
  'transition-colors duration-150 active:bg-active',
  // outline-none у Tailwind v4 обнуляє і стиль рамки: без outline-solid кільце фокуса не видно
  'focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-[-4px] focus-visible:outline-focus',
);

/** Крапка «є нові сповіщення» на іконці вкладки (число — на дзвіночку й у «Ще»: двічі одне число — шум). */
function NewDot({ unread }: { unread: number }) {
  if (unread <= 0) return null;
  return (
    <span
      aria-hidden="true"
      data-testid="tab-inbox-dot"
      className="absolute -end-1 -top-0.5 size-2.5 rounded-full bg-accent shadow-[0_0_0_2px_var(--background-color-canvas)]"
    />
  );
}

function TabFace({ item, active, unread = 0 }: { item: Pick<TabItem, 'icon' | 'label' | 'tabLabel'>; active: boolean; unread?: number }) {
  return (
    <>
      <span className="relative">
        <item.icon aria-hidden="true" className="size-[1.375rem]" />
        <NewDot unread={unread} />
      </span>
      <span className={cn('max-w-full truncate text-meta', active ? 'font-[700]' : 'font-[600]')}>{item.tabLabel ?? item.label}</span>
      {unread > 0 ? <span className="sr-only">, є нові сповіщення</span> : null}
    </>
  );
}

/**
 * Нижні вкладки на телефоні й планшеті (< 1024 px): до чотирьох розділів (`nav.tab: 'primary'` у реєстрі,
 * з урахуванням ролей і `nav.when`) і «Ще» — шторка з рештою розділів (`nav.tab: 'more'`), профілем, темою
 * й виходом (DEC-17). Суцільне полотно з лінією згори, без розмиття; іконка 22 px і підпис; активна — акцентом.
 * Рівно один пункт має aria-current. Коли поточна сторінка живе в «Ще», вкладка «Ще» бере її іконку й назву:
 * людина бачить, де вона, і одним дотиком повертає список.
 */
export function BottomTabBar({ layout }: { layout: TabLayout }) {
  const ctx = useNavContext();
  const { primary, more, hasMore } = buildTabs(layout, navFor(layout, ctx));
  const { pathname } = useLocation();
  const activeId = activeNavId([...primary, ...more], pathname);
  const activeMore = more.find((item) => item.id === activeId) ?? null;
  const [open, setOpen] = useState(false);
  // змонтована з першого відкриття і далі: так шторка й закривається з анімацією
  const [sheetMounted, setSheetMounted] = useState(false);
  // непрочитані сповіщення: крапка на вкладці, де живуть «Вхідні» (зазвичай «Ще»), і число в самій шторці
  const { unread } = useUnreadInbox();
  const inboxInMore = more.some((item) => INBOX_ROUTE_IDS.has(item.id));
  const moreUnread = inboxInMore ? unread : 0;
  const moreCounts = Object.fromEntries(more.filter((item) => INBOX_ROUTE_IDS.has(item.id)).map((item) => [item.id, unread]));

  return (
    <nav
      aria-label="Основні розділи"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-separator bg-canvas pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      <ul className="mx-auto flex h-(--tabbar-height) max-w-xl items-stretch">
        {primary.map((item) => {
          const active = item.id === activeId;
          return (
            <li key={item.id} className="flex min-w-0 flex-1">
              <Link
                to={item.path}
                aria-current={active ? 'page' : undefined}
                className={cn(TAB, active ? 'text-accent' : 'text-secondary hover-fine:text-primary')}
              >
                <TabFace item={item} active={active} unread={INBOX_ROUTE_IDS.has(item.id) ? unread : 0} />
              </Link>
            </li>
          );
        })}
        {hasMore ? (
          <li className="flex min-w-0 flex-1">
            <button
              type="button"
              aria-haspopup="dialog"
              aria-expanded={open}
              data-active={activeMore ? '' : undefined}
              onPointerDown={() => void loadMoreSheet().catch(() => undefined)}
              onClick={() => {
                setSheetMounted(true);
                setOpen(true);
              }}
              className={cn(TAB, activeMore ? 'text-accent' : 'text-secondary hover-fine:text-primary')}
            >
              {activeMore ? (
                <>
                  <TabFace item={activeMore} active unread={moreUnread} />
                  {/* видимий підпис — назва сторінки; читач екрана чує й те, що кнопка відкриває «Ще» */}
                  <span className="sr-only">, ще розділи</span>
                </>
              ) : (
                <TabFace item={{ icon: Ellipsis, label: 'Ще' }} active={false} unread={moreUnread} />
              )}
            </button>
          </li>
        ) : null}
      </ul>
      {hasMore && sheetMounted ? (
        <Suspense fallback={null}>
          <MoreSheet
            open={open}
            onOpenChange={setOpen}
            items={more}
            activeId={activeId}
            profilePath={profilePath(ACTIVE_ROUTES, ctx.roles)}
            counts={moreCounts}
          />
        </Suspense>
      ) : null}
    </nav>
  );
}
