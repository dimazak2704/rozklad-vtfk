import { Moon, Sun, SunMoon } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useThemeStore, type ThemePreference } from '@/stores/theme';

/** Три варіанти теми: для меню, перемикача й підпису поточного вибору. */
export const THEME_OPTIONS: Array<{ value: ThemePreference; label: string; icon: typeof Sun }> = [
  { value: 'system', label: 'Як у системі', icon: SunMoon },
  { value: 'light', label: 'Світла', icon: Sun },
  { value: 'dark', label: 'Темна', icon: Moon },
];

/** Поточний вибір теми малими літерами: «як у системі», «світла», «темна». */
export function useThemeLabel(): string {
  const preference = useThemeStore((state) => state.preference);
  return THEME_OPTIONS.find((o) => o.value === preference)?.label.toLocaleLowerCase('uk') ?? '';
}

/** Кнопка «Тема: … ▾» підвалу: однакова до й після завантаження меню (ThemeMenu, ThemeMenuDropdown). */
export const THEME_MENU_TRIGGER = cn(
  'inline-flex min-h-8 items-center gap-1 rounded-control px-1.5 text-ui text-secondary transition-colors duration-150',
  'hover:text-primary data-[state=open]:text-primary pointer-coarse:min-h-11',
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
);
