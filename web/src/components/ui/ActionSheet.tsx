import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { cn } from '@/lib/cn';
import { Drawer, DrawerContent } from './Drawer';

export interface ActionSheetItem {
  label: string;
  icon?: ReactNode;
  /** Дія. Або `to` (перехід у застосунку), або `href` (зовнішнє посилання, нова вкладка). */
  onSelect?: () => void;
  to?: string;
  href?: string;
  tone?: 'default' | 'danger';
  disabled?: boolean;
  /** Розділювач перед цим пунктом. */
  separatorBefore?: boolean;
}

export interface ActionSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Про що ці дії: «4КІ1 · Основи програмування». Для читача екрана — назва шторки. */
  title: ReactNode;
  /** Показати заголовок (за замовчуванням лише для читача екрана: дії й так зрозумілі з контексту). */
  showTitle?: boolean;
  items: readonly ActionSheetItem[];
}

const ROW = cn(
  'flex min-h-12 w-full items-center gap-3 rounded-control px-3 text-start text-ui font-[550] outline-none transition-colors duration-150',
  'hover-fine:bg-hover active:bg-active focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus',
  'disabled:pointer-events-none disabled:text-disabled aria-disabled:pointer-events-none aria-disabled:text-disabled',
);

/**
 * Дії знизу на телефоні: той самий список, що в меню «⋯», але рядками 48 px у шторці під великим пальцем.
 * Вибір закриває шторку і лише тоді виконує дію (вікно, що відкриває дія, не бореться зі шторкою за фокус).
 * Небезпечна дія — червоним словом, не заливкою: підтвердження все одно буде окремим вікном.
 */
export function ActionSheet({ open, onOpenChange, title, showTitle = false, items }: ActionSheetProps) {
  const close = () => onOpenChange(false);
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent title={title} titleClassName={showTitle ? undefined : 'sr-only'} aria-describedby={undefined}>
        <ul className="flex flex-col gap-0.5">
          {items.map((item, index) => {
            const tone = item.tone === 'danger' ? 'text-danger' : 'text-primary';
            const icon = item.icon ? (
              <span aria-hidden="true" className={cn('[&_svg]:size-5', item.tone === 'danger' ? 'text-danger' : 'text-muted')}>
                {item.icon}
              </span>
            ) : null;
            const content = (
              <>
                {icon}
                <span className="min-w-0 flex-1">{item.label}</span>
              </>
            );
            return (
              // розділювач лише між пунктами: перед першим він висів би над порожнім місцем
              <li key={item.label} className={cn(index > 0 && item.separatorBefore && 'mt-1.5 border-t border-separator pt-1.5')}>
                {item.to && !item.disabled ? (
                  <Link to={item.to} onClick={close} className={cn(ROW, tone)}>
                    {content}
                  </Link>
                ) : item.href && !item.disabled ? (
                  <a href={item.href} target="_blank" rel="noreferrer" onClick={close} className={cn(ROW, tone)}>
                    {content}
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled={item.disabled}
                    className={cn(ROW, tone)}
                    onClick={() => {
                      close();
                      item.onSelect?.();
                    }}
                  >
                    {content}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </DrawerContent>
    </Drawer>
  );
}
