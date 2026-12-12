import { Laptop } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

interface OpenOnComputerProps {
  /** Що саме є лише на компʼютері, одним реченням: «Перетягування пар, конфлікти й публікація». */
  children: ReactNode;
  /** Одна тиха дія поруч (наприклад «Показати параметри»), якщо щось усе ж можна відкрити тут. */
  action?: ReactNode;
  className?: string;
}

/**
 * Широкі інструменти диспетчера на телефоні (DEC-18): сторінка показує зведення для читання, а цей рядок чесно
 * каже, що повна робота — на компʼютері. Тихий рядок, не плашка: це не помилка й не попередження.
 */
export function OpenOnComputer({ children, action, className }: OpenOnComputerProps) {
  return (
    <div role="note" aria-label="Відкрийте на компʼютері" className={cn('flex flex-wrap items-center gap-x-3 gap-y-2', className)}>
      <p className="flex min-w-0 flex-[1_1_14rem] items-start gap-2 text-caption text-secondary">
        <Laptop aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted" />
        <span>
          <span className="font-[650] text-primary">Відкрийте на компʼютері.</span> {children}
        </span>
      </p>
      {action}
    </div>
  );
}
