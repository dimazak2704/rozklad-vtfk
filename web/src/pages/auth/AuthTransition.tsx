import type { ReactNode } from 'react';
import { Spinner } from '@/components/ui/Spinner';
import { AuthCard } from './AuthCard';

interface AuthTransitionProps {
  /** Один короткий рядок: «Відкриваємо сторінку входу…». */
  text: string;
  /** Що показати, коли перехід затягнувся: пояснення й дія. */
  slow?: ReactNode;
  /** На весь екран (сторінка без оболонки) чи в межах оболонки сайту. */
  fullScreen?: boolean;
}

/**
 * Мить між сторінками входу: та сама картка, що й на сторінці входу коледжу, з рядком і кільцем. Зʼявляється
 * за 300 мс і проявляється за 160 мс (DESIGN.md §11.9), тож швидкий перехід проходить без спалаху розмітки.
 */
export function AuthTransition({ text, slow, fullScreen = false }: AuthTransitionProps) {
  return (
    <AuthCard fullScreen={fullScreen} className="motion-safe:animate-shimmer">
      {/* місце під запасний блок зарезервоване: картка не росте й не підскакує, коли він зʼявляється */}
      <div className="flex min-h-[7.5rem] flex-col items-start gap-5">
        <p role="status" aria-live="polite" className="flex items-center gap-2.5 text-body font-[650] text-primary">
          {/* кільце лише видно: про стан каже рядок поруч, другої живої області не треба */}
          <span aria-hidden="true" className="inline-flex">
            <Spinner size="sm" label="" className="text-secondary" />
          </span>
          {text}
        </p>
        {slow ? <div className="flex flex-col items-start gap-3 text-pretty motion-safe:animate-[fade-in_160ms_var(--ease-out)_both]">{slow}</div> : null}
      </div>
    </AuthCard>
  );
}
