import { ChevronDown } from 'lucide-react';
import { useState, type ComponentType } from 'react';
import { cn } from '@/lib/cn';
import { useThemeStore } from '@/stores/theme';
import { THEME_MENU_TRIGGER, THEME_OPTIONS, useThemeLabel } from './theme-options';

type Dropdown = ComponentType<{ className?: string; defaultOpen?: boolean }>;

const loadDropdown = () => import('./ThemeMenuDropdown');

/**
 * «Тема: як у системі ▾» — тихе текстове меню для підвалу. Тема за замовчуванням іде за системою, тож більшості
 * людей цей вибір не потрібен: саме меню (Radix) вантажиться, лише коли до кнопки підвели мишу, сфокусувались чи
 * натиснули, і відкривається одразу після завантаження. Не завантажилось — кнопка перемикає теми по колу.
 */
export function ThemeMenu({ className }: { className?: string }) {
  const current = useThemeLabel();
  const preference = useThemeStore((state) => state.preference);
  const setPreference = useThemeStore((state) => state.setPreference);
  const [Menu, setMenu] = useState<Dropdown | null>(null);
  const [failed, setFailed] = useState(false);
  // мишу підвели чи сфокусувались — код меню вже вантажиться; кнопку замінюємо лише на натискання, щоб фокус
  // не зник з-під клавіатури
  const prefetch = () => void loadDropdown().catch(() => undefined);
  const open = () => {
    loadDropdown()
      .then((module) => setMenu(() => module.ThemeMenuDropdown))
      .catch(() => setFailed(true));
  };

  if (Menu) return <Menu className={className} defaultOpen />;
  return (
    <button
      type="button"
      aria-haspopup={failed ? undefined : 'menu'}
      aria-expanded={failed ? undefined : false}
      className={cn(THEME_MENU_TRIGGER, className)}
      onPointerEnter={failed ? undefined : prefetch}
      onFocus={failed ? undefined : prefetch}
      onClick={() => {
        if (failed) {
          const index = THEME_OPTIONS.findIndex((option) => option.value === preference);
          setPreference(THEME_OPTIONS[(index + 1) % THEME_OPTIONS.length]?.value ?? 'system');
          return;
        }
        open();
      }}
    >
      Тема: {current}
      <ChevronDown aria-hidden="true" className="size-4" />
    </button>
  );
}
