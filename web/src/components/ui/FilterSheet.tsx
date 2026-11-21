import { SlidersHorizontal } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { cn } from '@/lib/cn';
import { Button } from './Button';
import { Drawer, DrawerContent } from './Drawer';

/** Вужче 768 px фільтри не влазять рядком над списком — вони ховаються в шторку за однією кнопкою. */
export const FILTER_SHEET_QUERY = '(max-width: 767.98px)';

export interface FilterSheetProps {
  /** Поля фільтрів (`Field` + `Select`/`Input`/`SegmentedControl`). Застосовуються одразу, без «Застосувати». */
  children: ReactNode;
  /** Скільки фільтрів відхиляється від типових: число на кнопці й «Скинути». */
  activeCount: number;
  /** Повернути всі фільтри до типових. */
  onReset: () => void;
  /** Підпис головної кнопки шторки з результатом: «Показати 12 журналів». За замовчуванням — «Готово». */
  resultLabel?: string;
  /**
   * Рядок стану в шторці під полями, наприклад «Нічого не знайдено». Стан не пишемо на головній кнопці: вона
   * лише закриває шторку, і підпис-повідомлення на ній читався б як помилка.
   */
  resultNote?: string;
  /** Заголовок шторки й підпис групи полів. */
  title?: string;
  className?: string;
}

/**
 * Фільтри списку. Від 768 px — рядок полів над списком і тиха «Скинути», коли щось вибрано. Вужче — одна
 * кнопка «Фільтри · N», що відкриває шторку знизу з тими самими полями стовпцем; список під шторкою
 * оновлюється одразу, а головна кнопка шторки каже, скільки лишилося («Показати 12 журналів»), і закриває її.
 * Поля рендеряться в одному місці за раз, тож стан фільтрів живе в сторінці, а не тут.
 */
export function FilterSheet({ children, activeCount, onReset, resultLabel, resultNote, title = 'Фільтри', className }: FilterSheetProps) {
  const phone = useMediaQuery(FILTER_SHEET_QUERY);
  const [open, setOpen] = useState(false);
  const reset = (
    <Button variant="ghost" onClick={onReset} disabled={activeCount === 0}>
      Скинути
    </Button>
  );

  if (!phone) {
    return (
      <div role="group" aria-label={title} className={cn('flex flex-wrap items-end gap-3', className)}>
        {children}
        {activeCount > 0 ? reset : null}
      </div>
    );
  }

  return (
    <>
      <Button
        className={className}
        aria-haspopup="dialog"
        aria-expanded={open}
        iconStart={<SlidersHorizontal aria-hidden="true" className="size-4" />}
        onClick={() => setOpen(true)}
      >
        {title}
        {activeCount > 0 ? (
          <span className="figures ms-1 inline-flex min-w-5 items-center justify-center rounded-full bg-selected px-1.5 text-meta font-[700] text-accent">
            <span className="sr-only">, вибрано: </span>
            {activeCount}
          </span>
        ) : null}
      </Button>
      <Drawer open={open} onOpenChange={setOpen}>
        <DrawerContent
          title={title}
          aria-describedby={undefined}
          footer={
            <>
              {reset}
              <Button variant="primary" onClick={() => setOpen(false)}>
                {resultLabel ?? 'Готово'}
              </Button>
            </>
          }
        >
          <div role="group" aria-label={title} className="flex flex-col gap-4 pt-1">
            {children}
          </div>
          <p role="status" className="pt-3 text-caption text-secondary empty:hidden">
            {resultNote}
          </p>
        </DrawerContent>
      </Drawer>
    </>
  );
}
