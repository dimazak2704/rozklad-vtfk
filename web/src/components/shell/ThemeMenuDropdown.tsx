import { ChevronDown } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import { cn } from '@/lib/cn';
import { THEME_MENU_TRIGGER, useThemeLabel } from './theme-options';
import { MENU, ThemeRadioItems } from './ThemeToggle';

/** Меню «Тема: … ▾» підвалу (Radix): окрема частина коду, яку ThemeMenu вантажить на першу взаємодію. */
export function ThemeMenuDropdown({ className, defaultOpen }: { className?: string; defaultOpen?: boolean }) {
  const current = useThemeLabel();
  return (
    <DropdownMenu.Root defaultOpen={defaultOpen}>
      <DropdownMenu.Trigger className={cn(THEME_MENU_TRIGGER, className)}>
        Тема: {current}
        <ChevronDown aria-hidden="true" className="size-4" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" side="top" sideOffset={6} className={MENU}>
          <ThemeRadioItems />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
