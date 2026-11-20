import { FlaskConical, ShieldCheck } from 'lucide-react';
import { useAssistMode, type AiMode, type AssistPurpose } from '@/api/assist';
import { cn } from '@/lib/cn';
import { AI_BADGE_TEXT } from './labels';

export interface AiBadgeProps {
  /** Режим явно (сторінка вже знає його). Без нього — режим цілі `purpose` з `GET /api/capabilities`. */
  mode?: AiMode;
  purpose?: AssistPurpose;
  /** `short` — одне слово («ШІ», «Демо-ШІ») для рядків списку; `full` — позначка біля пропозиції. */
  variant?: 'full' | 'short';
  className?: string;
}

/**
 * Позначка походження тексту: «ШІ-пропозиція · імена студентів не передаються» або «Демо-ШІ: відповіді-зразки,
 * ключ не налаштовано». Слово й іконка, не кольорова плашка: читається і в сірому. Коли ШІ вимкнено або режим ще
 * невідомий, позначки немає — компонент нічого не обіцяє.
 */
export function AiBadge({ mode, purpose, variant = 'full', className }: AiBadgeProps) {
  // хук завжди викликається; без `purpose` запиту немає
  const capabilityMode = useAssistMode(purpose ?? 'STUDENT_LIST_LAYOUT', { enabled: mode === undefined && purpose !== undefined });
  const resolved = mode ?? (purpose ? capabilityMode : undefined);
  if (!resolved || resolved === 'OFF') return null;

  const demo = resolved === 'DEMO';
  const Icon = demo ? FlaskConical : ShieldCheck;
  const text = AI_BADGE_TEXT[resolved];
  return (
    <span
      data-ai-mode={resolved}
      className={cn(
        'inline-flex max-w-full items-start gap-1.5 text-caption font-[550]',
        demo ? 'text-change' : 'text-secondary',
        className,
      )}
    >
      <Icon aria-hidden="true" className="mt-px size-4 shrink-0" />
      <span className="min-w-0 text-pretty">{variant === 'short' ? text.short : text.full}</span>
    </span>
  );
}
