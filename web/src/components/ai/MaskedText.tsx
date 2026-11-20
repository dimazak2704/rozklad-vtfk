import { Fragment } from 'react';
import { cn } from '@/lib/cn';
import { maskTokenLabel, splitMasked } from './masking';

/**
 * Текст так, як його отримав ШІ: на місці імен, e-mail і номерів — позначки. Кожна позначка — тиха «табличка»
 * з назвою для читача екрана («студент 1»), тож видно, що саме сховано, а не лише що «щось» сховано.
 */
export function MaskedText({ text, className }: { text: string; className?: string }) {
  return (
    <p className={cn('text-caption leading-6 break-words whitespace-pre-wrap text-secondary', className)}>
      {splitMasked(text).map((part, index) =>
        part.kind === 'text' ? (
          <Fragment key={index}>{part.value}</Fragment>
        ) : (
          <span
            key={index}
            title={maskTokenLabel(part.value)}
            className="mx-px inline-block rounded-tag border border-default bg-surface px-1 figures text-meta leading-5 text-primary"
          >
            <span aria-hidden="true">{part.value}</span>
            <span className="sr-only">[{maskTokenLabel(part.value)}]</span>
          </span>
        ),
      )}
    </p>
  );
}
