import { useId, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

/**
 * Розділ сторінки профілю: заголовок і рядки, розділені тонкими лініями (DESIGN §11.8: без карток).
 * На телефоні рядок — підпис над значенням, від 640 px — підпис ліворуч, значення й дія праворуч.
 */
export function ProfileSection({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={cn('flex flex-col gap-2', className)}>
      <h2 id={id} className="text-title text-primary">
        {title}
      </h2>
      <div className="flex flex-col divide-y divide-[var(--border-color-separator)]">{children}</div>
    </section>
  );
}

export interface ProfileRowProps {
  label: string;
  children?: ReactNode;
  /** Одна дія рядка (кнопка чи посилання) — праворуч, на телефоні під значенням. */
  action?: ReactNode;
}

export function ProfileRow({ label, children, action }: ProfileRowProps) {
  return (
    <div className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:gap-6">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-6">
        <span className="shrink-0 text-caption font-[650] text-secondary sm:w-40">{label}</span>
        <div className="min-w-0 flex-1 text-ui break-words text-primary">{children}</div>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}
