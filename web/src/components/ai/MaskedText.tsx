import { Fragment } from 'react';
import { cn } from '@/lib/cn';

/** Позначки, якими core `RosterMasker` замінює персональні дані (0b-5b), і як їх назвати людині. */
const TOKEN_LABEL: Readonly<Record<string, string>> = {
  EMAIL: 'e-mail',
  PHONE: 'телефон',
  NUMBER: 'довге число',
  RECORD_BOOK: 'номер заліковки',
  NAME: 'імʼя',
  PERSON: 'людина не зі списку',
  INITIALS: 'ініціали',
};

const TOKEN = /\[([A-Z][A-Z_]*\d*)\]/g;

/** Людська назва позначки: `S3` → «студент 3», `EMAIL` → «e-mail»; невідома — сама позначка. */
export function maskTokenLabel(token: string): string {
  const student = /^S(\d+)$/.exec(token);
  if (student) return `студент ${student[1]}`;
  return TOKEN_LABEL[token] ?? token;
}

/** Розбиває текст на шматки й позначки (`[S1]`, `[EMAIL]`). */
export function splitMasked(text: string): Array<{ kind: 'text' | 'token'; value: string }> {
  const parts: Array<{ kind: 'text' | 'token'; value: string }> = [];
  let last = 0;
  for (const match of text.matchAll(TOKEN)) {
    const index = match.index;
    if (index > last) parts.push({ kind: 'text', value: text.slice(last, index) });
    parts.push({ kind: 'token', value: match[1] ?? '' });
    last = index + match[0].length;
  }
  if (last < text.length) parts.push({ kind: 'text', value: text.slice(last) });
  return parts;
}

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
