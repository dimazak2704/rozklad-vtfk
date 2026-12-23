import { useEffect, useRef } from 'react';
import { NavigationType, Outlet, ScrollRestoration, useLocation, useMatches, useNavigate, useNavigationType } from 'react-router';
import { onUnauthorized } from '@/api/client';
import { dropAuthorizedCopies } from '@/api/public-api-cache';
import { paths } from '@/app/routes';
import { scrollKey } from '@/app/scroll-restoration';
import { loginAfterRejection, noteRejectedToken } from '@/auth/rejectedToken';
import { takeUnsavedChange } from '@/auth/unsavedChange';
import { forgetUser } from '@/auth/session';
import { CommandPaletteHost } from '@/components/shell/CommandPaletteHost';
import { NavigationProgress } from '@/components/shell/NavigationProgress';
import { ShortcutsHost } from '@/components/shell/ShortcutsHost';
import { ClockEpoch, StandClockSync } from '@/components/shell/StandClock';
import { ThemeController } from '@/components/shell/ThemeController';
import { ConfirmDialogHost } from '@/components/ui/ConfirmDialogHost';
import { ToasterHost } from '@/components/ui/ToasterHost';
import { notify } from '@/components/ui/toast';

const SITE = 'Розклад ВТФК';

/** Заголовок вкладки з `handle.title` маршруту; сторінка може уточнити через useDocumentTitle. */
function DocumentTitle() {
  const matches = useMatches();
  const title = [...matches].reverse().find((match) => {
    const handle = match.handle as { title?: string } | undefined;
    return Boolean(handle?.title);
  });
  const text = (title?.handle as { title?: string } | undefined)?.title;
  useEffect(() => {
    document.title = text ? `${text} — ${SITE}` : SITE;
  }, [text]);
  return null;
}

/**
 * 401 на захищеній сторінці — сервер не прийняв токен: забуваємо його (інакше сторінка входу побачить
 * «увійшов» і поверне сюди ж — нескінченне коло), ведемо на вхід і повертаємо сюди ж. Кілька запитів
 * сторінки отримують 401 одночасно, а ті, що ще в дорозі, відповідають уже після переходу на вхід, —
 * реагуємо один раз на сторінку (вхід через сервіс входу однаково перезавантажує застосунок).
 * На публічній сторінці 401 буває лише в персоналу (розклад і заміни він просить з токеном, щоб бачити архів;
 * токен прострочений і не оновився — клієнт API теж відповідає 401, не питаючи сервер): токен забуваємо без
 * переходу на вхід — сторінка перепитує як гість, а «Увійти» лишається в шапці.
 */
export function UnauthorizedRedirect() {
  const navigate = useNavigate();
  const location = useLocation();
  const handling = useRef(false);
  const protectedPage = isProtected(location.pathname);
  useEffect(() => {
    // нова захищена сторінка (не запізнілі відповіді попередньої) знову може відреагувати на 401
    if (protectedPage) handling.current = false;
  }, [protectedPage, location.pathname]);
  useEffect(
    () =>
      onUnauthorized(() => {
        const path = location.pathname;
        if (handling.current) return;
        if (!isProtected(path)) {
          void forgetRejectedToken();
          return;
        }
        handling.current = true;
        const repeated = noteRejectedToken();
        void forgetRejectedToken().finally(() => {
          void navigate(loginAfterRejection(paths.login(path + location.search), repeated), { replace: true });
        });
      }),
    [navigate, location.pathname, location.search],
  );
  return null;
}

/**
 * Після повторного входу (збереження відхилили з 401, сторінка пішла на вхід) пояснює, що зміну не
 * збережено: форма повернулася порожньою, і без цього диспетчер міг би вважати правку збереженою.
 */
export function UnsavedChangeNotice() {
  const location = useLocation();
  useEffect(() => {
    if (!isProtected(location.pathname)) return;
    if (takeUnsavedChange()) {
      notify.error('Останню зміну не збережено', undefined, {
        description: 'Сесія входу завершилася до збереження. Ви знову увійшли — повторіть дію.',
        duration: 15_000,
      });
    }
  }, [location.pathname]);
  return null;
}

/**
 * Забуває токен, який сервер не прийняв, і прибирає з кешу PWA відповіді на запити з токеном, які зберегли
 * попередні збірки: інакше токен лишився б на пристрої. Не падає — далі однаково гість або вхід.
 */
function forgetRejectedToken(): Promise<void> {
  return Promise.all([forgetUser(), dropAuthorizedCopies()]).then(() => undefined);
}

function isProtected(path: string): boolean {
  return path.startsWith('/admin') || path.startsWith('/me');
}

/**
 * «Назад/Вперед» у браузері: сторінка відновлюється з тим самим станом і прокруткою, але елемент, з якого
 * пішли, уже зник, і фокус лишався на body — наступний Tab починав з «Перейти до вмісту» на початку сторінки.
 * Якщо ніхто не взяв фокус сам (сторінка повертає його на запис, з якого переходили), ставимо його на вміст
 * сторінки (`#main`, tabIndex -1) без прокрутки: клавіатура й читач екрана продовжують у відновленій сторінці.
 */
export function PopFocus() {
  const { key } = useLocation();
  const navigationType = useNavigationType();
  // перше завантаження теж POP — там фокус лишаємо браузеру (і подвійний запуск ефекту в StrictMode — теж)
  const seenKey = useRef(key);
  useEffect(() => {
    if (seenKey.current === key) return;
    seenKey.current = key;
    if (navigationType !== NavigationType.Pop) return;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const active = document.activeElement;
        if (active && active !== document.body) return;
        document.getElementById('main')?.focus({ preventScroll: true });
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [key, navigationType]);
  return null;
}

/** Корінь застосунку: усе, що потрібне на кожній сторінці й залежить від роутера. */
export function RootLayout() {
  return (
    <>
      <ThemeController />
      <DocumentTitle />
      <UnauthorizedRedirect />
      <UnsavedChangeNotice />
      <PopFocus />
      <NavigationProgress />
      <StandClockSync />
      <ClockEpoch>
        <Outlet />
      </ClockEpoch>
      <CommandPaletteHost />
      <ShortcutsHost />
      <ConfirmDialogHost />
      <ToasterHost />
      <ScrollRestoration getKey={scrollKey} />
    </>
  );
}
