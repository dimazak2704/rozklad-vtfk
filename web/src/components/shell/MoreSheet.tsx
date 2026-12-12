import { LogOut, UserRound } from 'lucide-react';
import { Link } from 'react-router';
import { useCurrentUser } from '@/auth/useCurrentUser';
import { cn } from '@/lib/cn';
import { useThemeStore, type ThemePreference } from '@/stores/theme';
import { Avatar } from '../ui/Avatar';
import { Drawer, DrawerContent } from '../ui/Drawer';
import { SegmentedControl } from '../ui/SegmentedControl';
import type { TabItem } from './tab-model';
import { THEME_OPTIONS } from './theme-options';

export interface MoreSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: readonly TabItem[];
  /** Активний пункт навігації (id), щоб показати «ви тут» і всередині «Ще». */
  activeId: string | null;
  /** Профіль (DEC-06), коли сторінка вже є в реєстрі; інакше пункту немає. */
  profilePath: string | null;
  /** Число біля пункту (id → кількість), наприклад непрочитані на «Вхідних»; нуль не показуємо. */
  counts?: Readonly<Record<string, number>>;
}

const ROW = cn(
  'flex min-h-12 w-full items-center gap-3 rounded-control px-3 text-ui outline-none transition-colors duration-150',
  'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus active:bg-active',
);

const THEME_SEGMENTS = THEME_OPTIONS.map((option) => ({
  value: option.value,
  label: option.label,
}));

function groupBySection(items: readonly TabItem[]): Array<{ title: string | null; items: TabItem[] }> {
  const sections = new Map<string | null, TabItem[]>();
  for (const item of items) {
    const key = item.section ?? null;
    sections.set(key, [...(sections.get(key) ?? []), item]);
  }
  // один розділ — без підзаголовка: «Щодня» над трьома пунктами викладача нічого не пояснює
  if (sections.size <= 1) return [{ title: null, items: [...items] }];
  return [...sections.entries()].map(([title, list]) => ({ title, items: list }));
}

function roleLabel(roles: readonly string[]): string {
  if (roles.includes('ADMIN')) return 'Диспетчер';
  if (roles.includes('TEACHER')) return 'Викладач';
  if (roles.includes('STUDENT')) return 'Студент';
  return 'Користувач';
}

/**
 * «Ще» нижньої панелі: шторка знизу з рештою розділів (за розділами адмінки, як у бічній панелі), профілем,
 * темою і виходом. Поточна сторінка всередині позначена так само, як у бічній панелі (тонування й вага).
 * Пункти — рядки 48 px: на телефоні їх натискають великим пальцем однією рукою.
 */
export function MoreSheet({ open, onOpenChange, items, activeId, profilePath, counts }: MoreSheetProps) {
  const { status, user, roles, signOut } = useCurrentUser();
  const preference = useThemeStore((state) => state.preference);
  const setPreference = useThemeStore((state) => state.setPreference);
  const signedIn = status === 'authenticated' && user != null;
  const close = () => onOpenChange(false);
  const groups = groupBySection(items);

  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent title="Ще" titleClassName="sr-only" aria-describedby={undefined}>
        <div className="flex flex-col gap-5">
          {signedIn ? (
            <div className="flex items-center gap-3 px-3">
              <Avatar name={user.name} size="lg" />
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-ui font-[650] text-primary">{user.name}</span>
                <span className="truncate text-caption text-muted">{roleLabel(roles ?? [])}</span>
              </div>
            </div>
          ) : null}

          {groups.map((group) => (
            <nav key={group.title ?? 'all'} aria-label={group.title ?? 'Інші розділи'}>
              {group.title ? <h3 className="px-3 pb-1 text-caption font-[650] text-muted">{group.title}</h3> : null}
              <ul className="flex flex-col gap-0.5">
                {group.items.map((item) => {
                  const active = item.id === activeId;
                  const count = counts?.[item.id] ?? 0;
                  return (
                    <li key={item.id}>
                      <Link
                        to={item.path}
                        onClick={close}
                        aria-current={active ? 'page' : undefined}
                        className={cn(ROW, active ? 'bg-selected font-[650] text-primary' : 'font-[550] text-primary hover-fine:bg-hover')}
                      >
                        <item.icon aria-hidden="true" className={cn('size-5 shrink-0', active ? 'text-accent' : 'text-muted')} />
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
                        {count > 0 ? (
                          <>
                            <span aria-hidden="true" className="figures shrink-0 rounded-full bg-accent px-2 py-0.5 text-meta font-[700] text-on-accent">
                              {count > 99 ? '99+' : count}
                            </span>
                            <span className="sr-only">{`, ${count} нових`}</span>
                          </>
                        ) : null}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>
          ))}

          <div className="flex flex-col gap-0.5 border-t border-separator pt-3">
            {profilePath ? (
              <Link to={profilePath} onClick={close} className={cn(ROW, 'font-[550] text-primary hover-fine:bg-hover')}>
                <UserRound aria-hidden="true" className="size-5 shrink-0 text-muted" />
                Профіль
              </Link>
            ) : null}
            <div className="flex flex-col gap-2 px-3 py-2">
              <span aria-hidden="true" className="text-caption font-[650] text-muted">
                Тема
              </span>
              <SegmentedControl<ThemePreference>
                aria-label="Тема"
                stretch
                value={preference}
                onValueChange={setPreference}
                options={THEME_SEGMENTS}
              />
            </div>
            {signedIn ? (
              <button
                type="button"
                className={cn(ROW, 'font-[550] text-primary hover-fine:bg-hover')}
                onClick={() => {
                  close();
                  void signOut();
                }}
              >
                <LogOut aria-hidden="true" className="size-5 shrink-0 text-muted" />
                Вийти
              </button>
            ) : null}
          </div>
        </div>
      </DrawerContent>
    </Drawer>
  );
}
