import { Ellipsis } from 'lucide-react';
import { lazy, Suspense, useState, type ComponentType, type KeyboardEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { cn } from '@/lib/cn';
import { IconButton } from './IconButton';

/** Палець на телефоні: замість маленького меню біля «⋯» — шторка знизу з рядками 48 px. */
export const ACTION_SHEET_QUERY = '(pointer: coarse) and (max-width: 767.98px)';

export interface MoreMenuItem {
  label: string;
  icon?: ReactNode;
  /** Дія. Або `to` (перехід у застосунку), або `href` (зовнішнє посилання, нова вкладка). */
  onSelect?: () => void;
  to?: string;
  href?: string;
  tone?: 'default' | 'danger';
  disabled?: boolean;
  /** Розділювач перед цим пунктом (перед першим видимим пунктом його немає). */
  separatorBefore?: boolean;
}

export interface MoreMenuProps {
  items: readonly MoreMenuItem[];
  /** Підпис кнопки для читача екрана й підказки. */
  label?: string;
  /** Про що ці дії (заголовок шторки на телефоні для читача екрана); за замовчуванням — `label`. */
  sheetTitle?: string;
  align?: 'start' | 'end';
  className?: string;
}

type Dropdown = ComponentType<MoreMenuProps & { defaultOpen?: boolean }>;

const loadDropdown = () => import('./MoreMenuDropdown');
/** Шторка телефона (і vaul під нею) — теж окремою частиною коду: вантажиться на перший дотик до «⋯». */
const loadSheet = () => import('./ActionSheet');
const ActionSheet = lazy(() => loadSheet().then((module) => ({ default: module.ActionSheet })));

const PLAIN_ITEM =
  'flex min-h-11 w-full items-center gap-2.5 rounded-control px-2.5 text-start text-ui text-primary hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus disabled:text-disabled';

/** Меню не завантажилось: ті самі пункти простим списком під кнопкою. */
function PlainItems({ items, align, onDone }: { items: readonly MoreMenuItem[]; align: 'start' | 'end'; onDone: () => void }) {
  return (
    <ul
      className={cn(
        'absolute top-full z-50 mt-1.5 min-w-56 rounded-popover border border-default bg-raised p-1.5 shadow-popover',
        align === 'end' ? 'end-0' : 'start-0',
      )}
    >
      {items.map((item) => (
        <li key={item.label}>
          {item.to ? (
            <Link to={item.to} className={PLAIN_ITEM} onClick={onDone}>
              {item.label}
            </Link>
          ) : item.href ? (
            <a href={item.href} target="_blank" rel="noreferrer" className={PLAIN_ITEM} onClick={onDone}>
              {item.label}
            </a>
          ) : (
            <button
              type="button"
              disabled={item.disabled}
              className={PLAIN_ITEM}
              onClick={() => {
                onDone();
                item.onSelect?.();
              }}
            >
              {item.label}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * Меню «⋯» — усе другорядне, що не потрібне в першу секунду: поділитися, календар, QR, друк, фільтри.
 * Одне на заголовок сторінки чи панелі (правило «одна головна дія + ⋯»). На телефоні з дотиком (< 768 px,
 * `pointer: coarse`) ті самі пункти відкриваються шторкою знизу (`ActionSheet`). Інакше саме меню (Radix) —
 * окремою частиною коду: вантажиться, коли до кнопки підвели мишу чи сфокусувались, і відкривається на
 * натискання (Enter, пробіл, ↓). Кнопку на меню замінюємо лише на натискання, щоб фокус не зник з-під
 * клавіатури. Не завантажилось — пункти простим списком.
 */
export function MoreMenu({ items, label = 'Ще дії', sheetTitle, align = 'end', className }: MoreMenuProps) {
  const visible = items.filter(Boolean);
  const sheet = useMediaQuery(ACTION_SHEET_QUERY);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetMounted, setSheetMounted] = useState(false);
  const [Menu, setMenu] = useState<Dropdown | null>(null);
  const [failed, setFailed] = useState(false);
  const [plainOpen, setPlainOpen] = useState(false);
  if (visible.length === 0) return null;
  if (sheet) {
    return (
      <>
        <IconButton
          label={label}
          aria-haspopup="dialog"
          aria-expanded={sheetOpen}
          icon={<Ellipsis aria-hidden="true" className="size-5" />}
          className={className}
          onPointerDown={() => void loadSheet().catch(() => undefined)}
          onClick={() => {
            setSheetMounted(true);
            setSheetOpen(true);
          }}
        />
        {sheetMounted ? (
          <Suspense fallback={null}>
            <ActionSheet open={sheetOpen} onOpenChange={setSheetOpen} title={sheetTitle ?? label} items={visible} />
          </Suspense>
        ) : null}
      </>
    );
  }
  if (Menu) return <Menu items={visible} label={label} align={align} className={className} defaultOpen />;

  const prefetch = () => void loadDropdown().catch(() => undefined);
  const open = () => {
    if (failed) {
      setPlainOpen((value) => !value);
      return;
    }
    loadDropdown()
      .then((module) => setMenu(() => module.MoreMenuDropdown))
      .catch(() => {
        setFailed(true);
        setPlainOpen(true);
      });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowDown') return;
    event.preventDefault();
    open();
  };

  const button = (
    <IconButton
      label={label}
      icon={<Ellipsis aria-hidden="true" className="size-5" />}
      className={className}
      aria-haspopup={failed ? undefined : 'menu'}
      aria-expanded={failed ? plainOpen : false}
      onPointerEnter={prefetch}
      onFocus={prefetch}
      onClick={open}
      onKeyDown={onKeyDown}
    />
  );
  if (!failed) return button;
  return (
    <span className="relative inline-flex">
      {button}
      {plainOpen ? <PlainItems items={visible} align={align} onDone={() => setPlainOpen(false)} /> : null}
    </span>
  );
}
