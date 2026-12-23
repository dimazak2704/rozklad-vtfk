import { Moon, Sun } from 'lucide-react';
import { useResolvedTheme } from '@/hooks/useResolvedTheme';
import { cn } from '@/lib/cn';
import { systemTheme, useThemeStore } from '@/stores/theme';
import { Tooltip } from '../ui/Tooltip';

/**
 * Тумблер «день / ніч» у шапці сайту: те саме небо, що на картинах коледжу (campus.css), із сонцем чи місяцем.
 * Вибір, що збігається із системною темою, повертає «як у системі»: увімкнули й вимкнули — усе, як було. Повний
 * вибір із трьох варіантів — у підвалі (`ThemeMenu`) і в меню користувача.
 */
export function ThemeSwitch({ className }: { className?: string }) {
  const dark = useResolvedTheme() === 'dark';
  const setPreference = useThemeStore((state) => state.setPreference);
  const next = dark ? 'light' : 'dark';

  return (
    <Tooltip content={dark ? 'Увімкнути світлу тему' : 'Увімкнути темну тему'} side="bottom">
      <button
        type="button"
        role="switch"
        aria-checked={dark}
        aria-label="Темна тема"
        className={cn(
          'group/theme inline-flex h-10 shrink-0 cursor-pointer items-center rounded-control px-0.5 pointer-coarse:h-11',
          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
          className,
        )}
        onClick={() => setPreference(next === systemTheme() ? 'system' : next)}
      >
        <span aria-hidden="true" className="theme-sky">
          <svg viewBox="0 0 46 26" className="theme-scene">
            <g className="theme-cloud">
              <circle cx="28" cy="22.4" r="5" />
              <circle cx="34.4" cy="19.2" r="6.3" />
              <circle cx="41.6" cy="22.4" r="5.6" />
            </g>
            <g className="theme-stars">
              <circle cx="8.8" cy="15.4" r="1" />
              <circle cx="15" cy="8" r="1.3" />
              <circle cx="19.6" cy="18.4" r="1" />
            </g>
          </svg>
          <span className="theme-knob">{dark ? <Moon className="size-3" /> : <Sun className="size-3.5" />}</span>
        </span>
      </button>
    </Tooltip>
  );
}
