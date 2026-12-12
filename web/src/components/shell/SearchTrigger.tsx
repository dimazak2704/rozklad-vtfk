import { Search } from 'lucide-react';
import { cn } from '@/lib/cn';
import { IS_MAC, keyLabel } from '@/lib/keys';
import { useCommandStore } from '@/stores/commands';
import { Kbd } from '../ui/Kbd';

const SHORTCUT = ['mod', 'k'].map(keyLabel).join(IS_MAC ? '' : ' ');

interface SearchTriggerProps {
  /** Застаріле: колишня синя смуга. */
  tone?: 'default' | 'on-shell';
  label?: string;
  /** Клавіша Ctrl K у полі (за замовчуванням так, коли полю вистачає ширини). */
  showShortcut?: boolean;
  className?: string;
}

/**
 * Тихе «поле» пошуку в шапці: відкриває палітру з пошуком розкладу (Ctrl/⌘+K або «/»). Поле саме є контейнером:
 * коли шапці тісно (кабінет: пʼять розділів і годинник стенда), підказка стає «Пошук», а не обрізається трьома крапками,
 * і клавіша Ctrl K ніколи не накриває підказку. Ще вужче шапка показує замість поля кнопку-іконку (`PublicHeader`).
 */
export function SearchTrigger({ label = 'Група, викладач, аудиторія', showShortcut = true, className }: SearchTriggerProps) {
  const setOpen = useCommandStore((state) => state.setOpen);
  return (
    <button
      type="button"
      onClick={() => setOpen(true)}
      // назва — видима підказка (WCAG 2.5.3): «Група, викладач, аудиторія — пошук» чи «Пошук» у вузькому полі
      aria-haspopup="dialog"
      aria-keyshortcuts={IS_MAC ? 'Meta+K' : 'Control+K'}
      className={cn(
        '@container/search flex h-10 w-full min-w-0 items-center gap-2 rounded-control border border-transparent bg-sunken px-3 text-start text-ui text-muted',
        'transition-[background-color,border-color] duration-150 ease-out hover:border-default',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
        className,
      )}
    >
      <Search aria-hidden="true" className="size-4 shrink-0" />
      <span className="hidden min-w-0 flex-1 truncate @[13rem]/search:inline" data-search-label="full">
        {label}
        <span className="sr-only"> — пошук</span>
      </span>
      <span className="min-w-0 flex-1 truncate @[13rem]/search:hidden" data-search-label="short">
        Пошук
      </span>
      {showShortcut ? (
        // клавіша — лише там, де вона не накриває підказку. Пороги — ширина вмісту поля (без відступів):
        // «Пошук» + Ctrl K — від 7,5 rem; повна підказка (13 rem) + Ctrl K — від 16,5 rem. Це підказка, а не назва:
        // її малює CSS (`data-keys`), щоб видимий текст кнопки лишався частиною її назви (WCAG 2.5.3), а читачу
        // екрана клавішу називає aria-keyshortcuts
        <span
          aria-hidden="true"
          data-shortcut
          className="hidden @[7.5rem]/search:inline-flex @[13rem]/search:hidden @[16.5rem]/search:inline-flex"
        >
          <Kbd className="px-1.5 before:content-[attr(data-keys)]" keys={SHORTCUT} />
        </span>
      ) : null}
    </button>
  );
}
