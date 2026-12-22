import { Dialog as RadixDialog } from 'radix-ui';
import { useCallback, useEffect, useRef } from 'react';
import { Outlet } from 'react-router';
import { MOCK_API } from '@/api/client';
import { useLiveConnection } from '@/api/live';
import { useCurrentUser } from '@/auth/useCurrentUser';
import { useCompletionNotice } from '@/components/generation/useCompletionNotice';
import { AdminSidebar } from '@/components/shell/AdminSidebar';
import { AdminTopBar } from '@/components/shell/AdminTopBar';
import { JournalHost } from '@/components/shell/JournalPanel';
import { SkipLink } from '@/components/shell/SkipLink';
import { useCloseOnNavigation } from '@/components/shell/useCloseOnNavigation';
import { useReturnFocus } from '@/components/ui/returnFocus';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { cn } from '@/lib/cn';
import { useSidebarStore } from '@/stores/sidebar';

/**
 * Панель диспетчера: бічна панель 232 px на полотні з тонкою лінією, верхня панель лише з робочою датою
 * і станом звʼязку. На 1024–1179 px панель — рейка іконок 64 px; вужче її немає зовсім. На обох ширинах «Меню розділів»
 * відкриває ту саму шторку з назвами поверх сторінки: на планшеті без миші підказок немає, а іконки самі себе не пояснюють.
 * Згортання анімує лише ширину панелі; відступ вмісту перемикається одразу, без «пливучої» сторінки.
 * Вміст — до 1600 px, на ширших екранах зайве стає полями.
 */
export function AdminLayout() {
  const storedCollapsed = useSidebarStore((state) => state.collapsed);
  const toggleCollapsed = useSidebarStore((state) => state.toggleCollapsed);
  const mobileOpen = useSidebarStore((state) => state.mobileOpen);
  const setMobileOpen = useSidebarStore((state) => state.setMobileOpen);
  const wide = useMediaQuery('(min-width: 1180px)', true);
  // на 1024–1179 px — завжди рейка: повна панель забрала б третину робочої ширини
  const collapsed = storedCollapsed || !wide;
  // повна панель уже на екрані (планшет повернули, вікно розширили): шторка з тим самим меню зайва. Ховати її лише класом
  // не можна: відкрите модальне вікно лишило б сторінку без дотиків і прокрутки
  const menuOpen = mobileOpen && !wide;
  useEffect(() => {
    if (wide && mobileOpen) setMobileOpen(false);
  }, [wide, mobileOpen, setMobileOpen]);
  useCloseOnNavigation(useCallback(() => setMobileOpen(false), [setMobileOpen]));
  const { status, isDevBypass } = useCurrentUser();
  // у фіктивного dev-користувача немає токена: потік подій тоді дає лише мок-API
  const live = useLiveConnection(status === 'authenticated' && (!isDevBypass || MOCK_API));
  useCompletionNotice();
  const railMenu = useRef<HTMLButtonElement>(null);
  const topBarMenu = useRef<HTMLButtonElement>(null);
  const returnFocus = useReturnFocus(undefined, (event) => {
    // меню могли відкрити однією кнопкою, а після повороту екрана видно іншу (чи вже жодної): фокус — на те, що видно
    event.preventDefault();
    const button = [railMenu.current, topBarMenu.current].find((element) => element?.getClientRects().length);
    (button ?? document.getElementById('main'))?.focus({ preventScroll: true });
  });

  return (
    <div className="min-h-dvh bg-canvas [--sticky-top:3.5rem] lg:[--sticky-top:4rem]">
      <SkipLink />
      <JournalHost />
      <aside
        className={cn(
          'fixed inset-y-0 start-0 z-40 hidden transition-[width] duration-200 ease-out motion-reduce:transition-none lg:block',
          collapsed ? 'w-16' : 'w-58',
        )}
      >
        <AdminSidebar
          collapsed={collapsed}
          onToggleCollapsed={wide ? toggleCollapsed : undefined}
          onOpenMenu={wide ? undefined : () => setMobileOpen(true)}
          menuButtonRef={railMenu}
          showUser
        />
      </aside>

      <RadixDialog.Root open={menuOpen} onOpenChange={setMobileOpen}>
        <RadixDialog.Portal>
          <RadixDialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-scrim" />
          <RadixDialog.Content
            aria-describedby={undefined}
            {...returnFocus}
            className="anim-sheet-left fixed inset-y-0 start-0 z-50 w-72 max-w-[85vw] bg-canvas shadow-dialog focus-visible:outline-none"
          >
            <RadixDialog.Title className="sr-only">Розділи панелі диспетчера</RadixDialog.Title>
            <AdminSidebar collapsed={false} onNavigate={() => setMobileOpen(false)} showUser />
          </RadixDialog.Content>
        </RadixDialog.Portal>
      </RadixDialog.Root>

      <div className={cn('flex min-h-dvh flex-col', collapsed ? 'lg:ps-16' : 'lg:ps-58')}>
        <AdminTopBar live={live} onOpenMenu={() => setMobileOpen(true)} menuButtonRef={topBarMenu} />
        <main
          id="main"
          tabIndex={-1}
          className="mx-auto w-full max-w-[calc(100rem+2*var(--page-gutter))] flex-1 px-(--page-gutter) pt-6 pb-12 focus:outline-none lg:px-8 lg:pt-7"
        >
          <Outlet />
        </main>
      </div>
    </div>
  );
}
