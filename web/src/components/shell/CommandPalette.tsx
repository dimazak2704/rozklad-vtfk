import { Command } from 'cmdk';
import { DoorOpen, History, Monitor, Moon, RotateCw, Search, Sun, UserRound, Users, X, type LucideIcon } from 'lucide-react';
import { Dialog as RadixDialog } from 'radix-ui';
import { useEffect, useEffectEvent, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import type { EntityType } from '@/api/types';
import { ACTIVE_ROUTES, paths, routeAvailable, type AppRoute, type LayoutKind } from '@/app/routes';
import { useRouteFeatures } from '@/app/useRouteFeatures';
import { useCurrentUser } from '@/auth/useCurrentUser';
import { routeForPath } from '@/hooks/useBackLink';
import { useTeacherLinked } from '@/hooks/useTeacherLinked';
import { useTypedSearch } from '@/hooks/useTypedSearch';
import { cn } from '@/lib/cn';
import { fuzzyFilter, groupCodeVariants } from '@/lib/search';
import { useCommandStore } from '@/stores/commands';
import { useFavoritesStore } from '@/stores/favorites';
import { useThemeStore } from '@/stores/theme';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { KbdCombo } from '../ui/Kbd';
import { Plate } from '../ui/Plate';
import { useReturnFocus } from '../ui/returnFocus';
import { Spinner } from '../ui/Spinner';

const ENTITY_ICON: Record<EntityType, LucideIcon> = { GROUP: Users, TEACHER: UserRound, ROOM: DoorOpen };

/** Розділ, у якому людина зараз: його сторінки в палітрі йдуть першими. */
const LAYOUT_RANK: Record<LayoutKind, Record<LayoutKind, number>> = {
  admin: { admin: 0, teacher: 1, public: 2, bare: 3 },
  teacher: { teacher: 0, public: 1, admin: 2, bare: 3 },
  public: { public: 0, teacher: 1, admin: 2, bare: 3 },
  bare: { public: 0, teacher: 1, admin: 2, bare: 3 },
};

/** Підказка праворуч від сторінки іншого розділу: «Заміни · диспетчер» і «Заміни · публічна» не сплутати. */
function pageHint(route: AppRoute, current: LayoutKind): string | undefined {
  if (route.layout === current) return undefined;
  if (route.layout === 'admin') return 'диспетчер';
  if (route.layout === 'teacher') return 'кабінет';
  return current === 'public' || current === 'bare' ? undefined : 'публічна';
}

function Item({
  value,
  onSelect,
  icon: Icon,
  children,
  sublabel,
  hint,
}: {
  value: string;
  onSelect: () => void;
  icon?: LucideIcon;
  /** Головне (код групи, прізвище, назва сторінки): ніколи не обрізається. */
  children: ReactNode;
  /** Уточнення приглушене; обрізається першим, а на телефоні переходить на другий рядок. */
  sublabel?: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <Command.Item
      value={value}
      onSelect={onSelect}
      className={cn(
        'group flex cursor-default select-none items-center gap-3 rounded-control px-3 py-2.5 text-ui text-primary outline-none',
        'data-[selected=true]:bg-selected data-[selected=true]:text-primary',
      )}
    >
      {Icon ? <Icon aria-hidden="true" className="size-4 shrink-0 text-muted group-data-[selected=true]:text-accent" /> : null}
      <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-baseline sm:gap-2">
        <span className="shrink-0">{children}</span>
        {sublabel ? <span className="min-w-0 truncate text-caption text-muted">{sublabel}</span> : null}
      </span>
      {hint ? <span className="shrink-0 text-caption text-muted">{hint}</span> : null}
    </Command.Item>
  );
}

const GROUP_HEADING =
  '[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-caption [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-muted';

/**
 * Командна палітра (Ctrl/⌘+K): розклад групи/викладача/аудиторії, сторінки, дії сторінки, тема.
 * На телефоні це ж вікно відкриває вкладка «Пошук». Код вантажиться лише при першому відкритті
 * (див. CommandPaletteHost).
 */
export function CommandPalette() {
  const open = useCommandStore((state) => state.open);
  const initialQuery = useCommandStore((state) => state.initialQuery);
  const setOpen = useCommandStore((state) => state.setOpen);
  // власне вікно Radix замість Command.Dialog: тому не передати обробники фокуса, а без них
  // після Esc фокус падав на <body>
  const returnFocus = useReturnFocus();

  return (
    <RadixDialog.Root open={open} onOpenChange={(next) => setOpen(next)}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-scrim" />
        <RadixDialog.Content
          aria-describedby={undefined}
          className={cn(
            'anim-dialog fixed inset-x-2 top-2 z-50 mx-auto flex max-h-[calc(100dvh-1rem)] max-w-xl flex-col overflow-hidden',
            'rounded-dialog border border-default bg-raised text-primary shadow-dialog sm:top-[12vh] sm:max-h-[70vh]',
          )}
          {...returnFocus}
        >
          <RadixDialog.Title className="sr-only">Пошук і команди</RadixDialog.Title>
          <Command label="Пошук і команди" shouldFilter={false} loop>
            {open ? <PaletteBody key={initialQuery} initialQuery={initialQuery} onClose={() => setOpen(false)} /> : null}
          </Command>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

function PaletteBody({ initialQuery, onClose }: { initialQuery: string; onClose: () => void }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const layout: LayoutKind = routeForPath(pathname)?.layout ?? (pathname.startsWith('/admin') ? 'admin' : 'public');
  const { hasRole, isTeacher } = useCurrentUser();
  const linked = useTeacherLinked();
  const [query, setQuery] = useState(initialQuery);
  const { results, searching, failed: searchFailed, retrying, retry } = useTypedSearch(query, 8);
  const commands = useCommandStore((state) => state.commands);
  const recent = useFavoritesStore((state) => state.recent);
  const favorites = useFavoritesStore((state) => state.favorites);
  const setPreference = useThemeStore((state) => state.setPreference);

  const go = (to: string) => {
    onClose();
    void navigate(to);
  };
  const run = (action: () => void) => {
    onClose();
    action();
  };

  const features = useRouteFeatures();
  const trimmed = query.trim();
  const codes = useMemo(() => groupCodeVariants(trimmed), [trimmed]);
  const resultCodes = new Set(results.filter((r) => r.type === 'GROUP').map((r) => r.label.toLocaleUpperCase('uk')));
  // «відкрити розклад групи» — лише коли пошук на сервері впав: інакше групи, якої немає (одруківка «4кт2», «4rs2»
  // замість 4КІ2), ставала б першою й вибраною над знайденою
  const directCodes = searchFailed ? codes.filter((code) => !resultCodes.has(code)) : [];

  const pages = useMemo(() => {
    // кабінет — лише повʼязаному з викладачем; решті викладачів — сама «Мій розклад»: там сказано, до кого звернутися
    const inReach = (route: AppRoute) => route.layout !== 'teacher' || linked || (isTeacher && route.id === 'me');
    const available = ACTIVE_ROUTES.filter(
      (route) => route.nav && (!route.roles || hasRole(...route.roles)) && routeAvailable(route, features) && inReach(route),
    );
    const rank = LAYOUT_RANK[layout];
    const ordered = [...available].sort((a, b) => rank[a.layout] - rank[b.layout] || (a.nav?.order ?? 0) - (b.nav?.order ?? 0));
    if (trimmed) {
      return fuzzyFilter(ordered, trimmed, (route) => [route.title, route.nav?.label, ...(route.nav?.keywords ?? [])]).slice(0, 6);
    }
    // без запиту — спершу розділ, у якому людина: у панелі диспетчера це всі її розділи, далі решта
    return ordered.slice(0, layout === 'admin' ? 20 : 8);
  }, [trimmed, hasRole, isTeacher, linked, layout, features]);
  const actions = useMemo(
    () => fuzzyFilter(Object.values(commands), trimmed, (c) => [c.label, c.group, ...(c.keywords ?? [])]),
    [commands, trimmed],
  );
  const shortcuts = useMemo(() => {
    const seen = new Set<string>();
    return [...favorites, ...recent].filter((t) => {
      const key = `${t.type}:${t.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [favorites, recent]);
  const localTargets = useMemo(() => fuzzyFilter(shortcuts, trimmed, (t) => [t.label]).slice(0, 5), [shortcuts, trimmed]);
  const themes = fuzzyFilter(
    [
      { id: 'light', label: 'Світла тема', icon: Sun },
      { id: 'dark', label: 'Темна тема', icon: Moon },
      { id: 'system', label: 'Тема як у системі', icon: Monitor },
    ] as const,
    trimmed,
    (t) => [t.label, 'тема', 'оформлення'],
  );

  const groupResults = results.filter((result) => result.type === 'GROUP');
  const teacherResults = results.filter((result) => result.type === 'TEACHER');
  const roomResults = results.filter((result) => result.type === 'ROOM');
  const renderResult = (result: (typeof results)[number]) => (
    <Item
      key={`${result.type}-${result.id}`}
      value={`${result.type}-${result.id}`}
      icon={ENTITY_ICON[result.type]}
      onSelect={() => go(result.url)}
      sublabel={result.sublabel}
    >
      <span className="font-semibold">{result.label}</span>
    </Item>
  );

  // пошук на сервері впав: «нічого не знайшли» було б неправдою — кажемо про збій і даємо спробувати ще раз
  // (стан помилки тримається і під час повторного запиту: кнопка показує, що він іде, а рядок не стрибає)
  const shownNothingElse =
    results.length === 0 &&
    directCodes.length === 0 &&
    pages.length === 0 &&
    actions.length === 0 &&
    localTargets.length === 0 &&
    themes.length === 0;
  const nothing = trimmed.length > 0 && !searching && !searchFailed && shownNothingElse;
  // повільна відповідь: порожній список із крихітним спінером читався як «нічого немає»
  const waiting = searching && !searchFailed && shownNothingElse;
  // збій пошуку, а показати більше нічого: порожній список під рядком про збій лише лишав порожню смугу
  const listEmpty = searchFailed && shownNothingElse;

  // Enter одразу після набору, коли показати ще нічого: відкриваємо перше знайдене, щойно прийде відповідь
  const hurriedFor = useRef('');
  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && waiting) hurriedFor.current = trimmed;
  };
  const openHurried = useEffectEvent(() => {
    const first = results[0];
    if (hurriedFor.current === trimmed && first) go(first.url);
    hurriedFor.current = '';
  });
  useEffect(() => {
    if (!searching) openHurried();
  }, [searching]);

  return (
    <>
      <div className="flex items-center gap-3 border-b border-separator px-4">
        <Search aria-hidden="true" className="size-[1.125rem] text-muted" />
        <Command.Input
          value={query}
          onValueChange={setQuery}
          onKeyDown={onInputKeyDown}
          placeholder="Група, викладач, аудиторія або сторінка"
          className="h-14 w-full bg-transparent text-body text-primary outline-none placeholder:text-muted"
        />
        {searching ? <Spinner size="sm" className="shrink-0 text-muted" label="Шукаємо" /> : null}
        {/* видимий вихід: на телефоні список займає весь екран, і закрити можна було лише влучивши в смужку тла */}
        <RadixDialog.Close asChild>
          <IconButton label="Закрити пошук" shortcut="escape" tooltipSide="bottom" icon={<X aria-hidden="true" className="size-5" />} className="-me-2 shrink-0" />
        </RadixDialog.Close>
      </div>
      {searchFailed ? (
        <div role="status" className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3', !listEmpty && 'border-b border-separator')}>
          <p className="min-w-0 flex-1 basis-56 text-ui text-secondary">
            Пошук на сервері зараз недоступний.
            {directCodes.length > 0 ? ' Код групи все одно можна відкрити напряму.' : ' Повний код групи (4КІ1) можна відкрити й без нього.'}
          </p>
          <Button
            size="sm"
            variant="secondary"
            iconStart={<RotateCw aria-hidden="true" className="size-4" />}
            loading={retrying}
            loadingLabel="Шукаємо ще раз"
            onClick={() => void retry()}
          >
            Спробувати ще раз
          </Button>
        </div>
      ) : null}
      <Command.List label="Результати пошуку" hidden={listEmpty} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
        {nothing ? (
          <p className="px-3 py-8 text-center text-ui text-secondary">
            Нічого не знайшли за «{trimmed}». Спробуйте код групи (4КІ1), прізвище або номер аудиторії.
          </p>
        ) : null}
        {waiting ? <p className="px-3 py-8 text-center text-ui text-secondary">Шукаємо «{trimmed}»…</p> : null}

        {/* результати — за типом, як у пошуку на головній: одразу видно, що «Кренцін» — викладач */}
        {directCodes.length > 0 || groupResults.length > 0 ? (
          <Command.Group heading="Групи" className={GROUP_HEADING}>
            {directCodes.map((code) => (
              <Item
                key={`code-${code}`}
                value={`code-${code}`}
                icon={Users}
                onSelect={() => go(paths.group(code))}
                sublabel="відкрити розклад групи"
              >
                <Plate size="md" tone="accent">
                  {code}
                </Plate>
              </Item>
            ))}
            {groupResults.map(renderResult)}
          </Command.Group>
        ) : null}
        {teacherResults.length > 0 ? (
          <Command.Group heading="Викладачі" className={GROUP_HEADING}>
            {teacherResults.map(renderResult)}
          </Command.Group>
        ) : null}
        {roomResults.length > 0 ? (
          <Command.Group heading="Аудиторії" className={GROUP_HEADING}>
            {roomResults.map(renderResult)}
          </Command.Group>
        ) : null}

        {localTargets.length > 0 ? (
          <Command.Group heading={trimmed ? 'Збережені й нещодавні' : 'Нещодавні'} className={GROUP_HEADING}>
            {localTargets.map((target) => (
              <Item
                key={`recent-${target.type}-${target.id}`}
                value={`recent-${target.type}-${target.id}`}
                icon={History}
                onSelect={() => go(target.url)}
              >
                {target.label}
              </Item>
            ))}
          </Command.Group>
        ) : null}

        {actions.length > 0 ? (
          <Command.Group heading="Дії на сторінці" className={GROUP_HEADING}>
            {actions.map((command) => (
              <Item
                key={`cmd-${command.scope}-${command.id}`}
                value={`cmd-${command.scope}-${command.id}`}
                icon={command.icon}
                onSelect={() => run(command.perform)}
                // клавіші — лише там, де є клавіатура: на дотику це шум поруч із назвою дії
                hint={command.shortcut ? <KbdCombo keys={command.shortcut} className="pointer-coarse:hidden" /> : command.hint}
              >
                {command.label}
              </Item>
            ))}
          </Command.Group>
        ) : null}

        {pages.length > 0 ? (
          <Command.Group heading="Сторінки" className={GROUP_HEADING}>
            {pages.map((route) => (
              <Item
                key={`page-${route.id}`}
                value={`page-${route.id}`}
                icon={route.nav?.icon}
                onSelect={() => go(route.path)}
                hint={pageHint(route, layout)}
              >
                {route.title}
              </Item>
            ))}
          </Command.Group>
        ) : null}

        {trimmed && themes.length > 0 ? (
          <Command.Group heading="Оформлення" className={GROUP_HEADING}>
            {themes.map((theme) => (
              <Item key={`theme-${theme.id}`} value={`theme-${theme.id}`} icon={theme.icon} onSelect={() => run(() => setPreference(theme.id))}>
                {theme.label}
              </Item>
            ))}
          </Command.Group>
        ) : null}
      </Command.List>
    </>
  );
}
