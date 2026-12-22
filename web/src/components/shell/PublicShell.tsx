import { useEffect, type ReactNode } from 'react';
import { BottomTabBar } from './BottomTabBar';
import { PublicFooter } from './PublicFooter';
import { PublicHeader } from './PublicHeader';
import { SkipLink } from './SkipLink';

/** Папір білий: на час друку сторінка бере світлу тему, інакше в темній світлий текст на ньому зникає. */
function useLightPrint() {
  useEffect(() => {
    const root = document.documentElement;
    let theme: string | undefined;
    const lighten = () => {
      // повторне beforeprint (новий друк із ще відкритого вікна друку) не має запамʼятати вже світлу тему
      theme ??= root.dataset.theme;
      root.dataset.theme = 'light';
    };
    const restore = () => {
      if (theme) root.dataset.theme = theme;
      theme = undefined;
    };
    window.addEventListener('beforeprint', lighten);
    window.addEventListener('afterprint', restore);
    return () => {
      window.removeEventListener('beforeprint', lighten);
      window.removeEventListener('afterprint', restore);
    };
  }, []);
}

/**
 * Публічний сайт: шапка на полотні, вміст до 1216 px з полями 16/20/32/48 px (основний текст 16 px), підвал;
 * вужче за 1024 px — нижні вкладки «Розклад · Заміни · Аудиторії · Дзвінки». На ширших за 1920 екранах зайве — це поля.
 * Шлях назад на вкладених сторінках дає `PageHeader` (з реєстру маршрутів), а знак завжди веде на головну.
 */
export function PublicShell({ children }: { children: ReactNode }) {
  useLightPrint();
  return (
    // шапка липка на всіх ширинах: липкі заголовки сторінок стають під неї
    <div className="flex min-h-dvh flex-col print:block print:min-h-0 [--sticky-top:var(--header-height)]">
      <SkipLink />
      <PublicHeader />
      {/* вміст не нижчий за екран під шапкою: підвал завжди під згином, тож коли дані приходять і сторінка
          росте, підвал не стрибає вниз через видиму область (зсув макета, CLS) */}
      <main
        id="main"
        tabIndex={-1}
        className="mx-auto min-h-[calc(100dvh-var(--header-height))] w-full max-w-[calc(76rem+2*var(--page-gutter))] flex-1 px-(--page-gutter) pt-6 pb-12 text-body focus:outline-none lg:pt-7 print:min-h-0 print:pb-0"
      >
        {children}
      </main>
      <PublicFooter />
      <BottomTabBar layout="public" />
    </div>
  );
}
