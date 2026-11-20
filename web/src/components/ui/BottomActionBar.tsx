import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { toastClearanceRef } from './toastClearance';

export interface BottomActionBarProps {
  /** Кнопки: одна головна (остання) і щонайбільше одна другорядна (§7). */
  children: ReactNode;
  /** Стан одним реченням ліворуч: «Змінено 3 клітинки», «Збережено о 10:42». Озвучується ввічливо. */
  status?: ReactNode;
  /** Назва області для читача екрана: «Збереження відмітки». */
  label: string;
  /** Над нижніми вкладками (кабінети й адмінка вужче 1024 px). `false` — сторінка без вкладок (друк, вхід). */
  aboveTabBar?: boolean;
  className?: string;
}

/**
 * Липка панель дій унизу: «Зберегти» для відмітки, журналу чи форми, що довша за екран. Стоїть у потоці
 * сторінки (`sticky`), тож нічого не накриває, коли сторінка закінчується; вужче 1024 px — над нижніми
 * вкладками й безпечною зоною, ширше — за 16 px від низу. Сповіщення піднімаються над нею (`toastClearanceRef`).
 * На телефоні кнопки розтягуються на рядок під станом, щоб їх було легко влучити великим пальцем.
 */
export function BottomActionBar({ children, status, label, aboveTabBar = true, className }: BottomActionBarProps) {
  return (
    <div
      ref={toastClearanceRef}
      role="region"
      aria-label={label}
      className={cn(
        'sticky z-20 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-popover border border-default bg-raised px-4 py-3 shadow-popover',
        aboveTabBar
          ? 'bottom-[calc(var(--tabbar-height)+env(safe-area-inset-bottom)+0.75rem)] lg:bottom-4'
          : 'bottom-[calc(env(safe-area-inset-bottom)+0.75rem)] lg:bottom-4',
        className,
      )}
    >
      {status !== undefined ? (
        <p aria-live="polite" className="min-w-0 flex-1 basis-48 text-ui text-secondary">
          {status}
        </p>
      ) : null}
      <div className="flex grow items-center justify-end gap-2 max-sm:basis-full max-sm:[&>*]:flex-1">{children}</div>
    </div>
  );
}
