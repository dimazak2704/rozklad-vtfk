import { Ellipsis } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { cn } from '@/lib/cn';
import { ActionSheet } from './ActionSheet';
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

const ITEM = cn(
  'flex min-h-9 cursor-default select-none items-center gap-2.5 rounded-control px-2.5 py-2 text-ui text-primary outline-none',
  'data-highlighted:bg-hover data-disabled:text-disabled pointer-coarse:min-h-11',
);

/**
 * Меню «⋯» — усе другорядне, що не потрібне в першу секунду: поділитися, календар, QR, друк, фільтри.
 * Одне на заголовок сторінки чи панелі (правило «одна головна дія + ⋯»). На телефоні з дотиком (< 768 px,
 * `pointer: coarse`) ті самі пункти відкриваються шторкою знизу (`ActionSheet`); мишею на вузькому вікні —
 * звичайне меню.
 */
export function MoreMenu({ items, label = 'Ще дії', sheetTitle, align = 'end', className }: MoreMenuProps) {
  const visible = items.filter(Boolean);
  // вужче 1024 внизу нижня панель вкладок: меню не заходить під неї, а прокручується всередині
  const tabBar = useMediaQuery('(max-width: 1023.98px)');
  const sheet = useMediaQuery(ACTION_SHEET_QUERY);
  const [sheetOpen, setSheetOpen] = useState(false);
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
          onClick={() => setSheetOpen(true)}
        />
        <ActionSheet open={sheetOpen} onOpenChange={setSheetOpen} title={sheetTitle ?? label} items={visible} />
      </>
    );
  }
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <IconButton label={label} icon={<Ellipsis aria-hidden="true" className="size-5" />} className={className} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align={align}
          sideOffset={6}
          collisionPadding={{ top: 8, right: 8, left: 8, bottom: tabBar ? 76 : 8 }}
          className={cn(
            'anim-pop z-50 min-w-56 rounded-popover border border-default bg-raised p-1.5 text-primary shadow-popover',
            'max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto overscroll-contain',
          )}
        >
          {visible.map((item, index) => {
            const content = (
              <>
                {item.icon ? <span className="text-muted [&_svg]:size-4">{item.icon}</span> : null}
                <span className="min-w-0 flex-1">{item.label}</span>
              </>
            );
            const tone = item.tone === 'danger' && 'text-danger data-highlighted:bg-danger-subtle [&_span]:text-danger';
            return (
              <div key={item.label}>
                {/* розділювач лише між пунктами: коли попередні сховано, меню не починається рискою */}
                {index > 0 && item.separatorBefore ? <DropdownMenu.Separator className="my-1 h-px bg-[var(--border-color-separator)]" /> : null}
                {item.to ? (
                  <DropdownMenu.Item asChild disabled={item.disabled} className={cn(ITEM, tone)}>
                    <Link to={item.to}>{content}</Link>
                  </DropdownMenu.Item>
                ) : item.href ? (
                  <DropdownMenu.Item asChild disabled={item.disabled} className={cn(ITEM, tone)}>
                    <a href={item.href} target="_blank" rel="noreferrer">
                      {content}
                    </a>
                  </DropdownMenu.Item>
                ) : (
                  <DropdownMenu.Item disabled={item.disabled} onSelect={item.onSelect} className={cn(ITEM, tone)}>
                    {content}
                  </DropdownMenu.Item>
                )}
              </div>
            );
          })}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
