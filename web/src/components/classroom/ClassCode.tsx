import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { notify, Tooltip } from '@/components/ui';
import { cn } from '@/lib/cn';

export interface ClassCodeProps {
  code: string;
  /** Для підпису кнопки: «Скопіювати код класу СТП». */
  subject: string;
  /** `lg` — на картці телефона, де код читають уголос групі. */
  size?: 'md' | 'lg';
  className?: string;
}

/** Скільки показуємо «Скопійовано». */
const COPIED_MS = 1800;

/**
 * Код класу як квиток: великі табличні цифри, розбиті 3 + 4 для читання вголос («abc · defg»), одне натискання
 * копіює. Після копіювання іконка стає галочкою, а поруч — «Скопійовано» (оголошується читачу екрана). Буфер обміну
 * буває заборонений (вбудовані вікна) — тоді тост з кодом, щоб його можна було переписати.
 */
export function ClassCode({ code, subject, size = 'md', className }: ClassCodeProps) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), COPIED_MS);
    } catch {
      notify.warning(`Не вдалося скопіювати. Код класу: ${code}`);
    }
  };

  const head = code.slice(0, 3);
  const tail = code.slice(3);
  return (
    <span className={cn('inline-flex items-center gap-2 whitespace-nowrap', className)}>
      <Tooltip content={copied ? 'Скопійовано' : 'Скопіювати код'}>
        <button
          type="button"
          onClick={() => void copy()}
          aria-label={`${code} — скопіювати код класу ${subject}`}
          data-testid="class-code"
          className={cn(
            'group inline-flex min-h-11 items-center gap-2 rounded-control border border-default bg-surface px-3 text-primary',
            'transition-colors duration-150 hover:border-strong hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
            'active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100',
            copied && 'border-[var(--text-color-add)]',
          )}
        >
          <span className={cn('figures font-semibold tracking-[0.06em] whitespace-nowrap', size === 'lg' ? 'text-[1.375rem] leading-7' : 'text-[1.0625rem] leading-6')}>
            {head}
            <span aria-hidden="true" className="mx-[0.18em] inline-block w-[0.2em]" />
            {tail}
          </span>
          {copied ? (
            <Check aria-hidden="true" data-state="open" className="anim-pop size-4 shrink-0 text-add" />
          ) : (
            <Copy aria-hidden="true" className="size-4 shrink-0 text-muted group-hover:text-secondary" />
          )}
        </button>
      </Tooltip>
      <span aria-live="polite" className={cn('text-caption text-add', copied ? 'inline' : 'sr-only')}>
        {copied ? 'Скопійовано' : ''}
      </span>
    </span>
  );
}
