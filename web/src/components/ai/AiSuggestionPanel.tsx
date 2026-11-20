import { CircleAlert, RotateCcw } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { useAssistMode, type AiMode, type AssistPurpose } from '@/api/assist';
import { Disclosure } from '@/components/generation/Disclosure';
import { Button, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { AiBadge } from './AiBadge';
import { aiErrorText } from './labels';
import { MaskedText } from './MaskedText';

/** Стан пропозиції: ще не просили, ШІ думає, пропозиція готова, відмова чи збій. */
export type AiSuggestionState = 'idle' | 'loading' | 'ready' | 'error';

export interface AiSuggestionPanelProps {
  /** Ціль ШІ: з неї береться режим (`GET /api/capabilities`), якщо `mode` не задано. */
  purpose: AssistPurpose;
  /** Режим явно (тести, вітрина компонентів, сторінка, що вже знає режим). */
  mode?: AiMode;
  /** Про що пропозиція, змістом: «Стовпці списку групи», «Теми з програми». */
  title: ReactNode;
  state: AiSuggestionState;
  /** Сама пропозиція (у стані `ready`). Імена вже повернуті core — тут звичайний текст для людини. */
  children?: ReactNode;
  /** Помилка запиту (у стані `error`): відомі коди core `assist` пояснюються українською. */
  error?: unknown;
  /** Попросити пропозицію (стан `idle`) або повторити (після збою, «Інша пропозиція»). */
  onRequest?: () => void;
  requestLabel?: string;
  /** Застосувати пропозицію — єдина заповнена кнопка. */
  onAccept?: () => void;
  acceptLabel?: string;
  /** Застосовуємо: кнопка показує спінер, решта недоступна. */
  accepting?: boolean;
  /** Відхилити й продовжити вручну. */
  onDismiss?: () => void;
  dismissLabel?: string;
  /** Скасувати запит, поки ШІ думає. */
  onCancel?: () => void;
  /**
   * Що саме отримав ШІ — текст з позначками `[S1]`, `[EMAIL]` (core `AssistAnswer.maskedOutput` чи замаскований
   * вхід). Показується під розгорткою «Що бачив ШІ»: людина сама перевіряє, що імен там немає.
   */
  masked?: string;
  /** Що відбувається, коли ШІ вимкнено: тихе речення (типово) або нічого. */
  whenOff?: 'note' | 'hidden';
  className?: string;
}

/**
 * Пропозиція ШІ на місці, де людина працює (імпорт списку, теми з програми, стовпці з Sheets). Тихий блок на
 * заглибленому тлі, щоб машинний текст не плутався з даними; позначка походження завжди поруч; одна заповнена дія
 * «Застосувати», решта — другорядні. Без ШІ сторінка працює за правилами, тож відмова — речення з наступним кроком,
 * а не тупик.
 */
export function AiSuggestionPanel({
  purpose,
  mode,
  title,
  state,
  children,
  error,
  onRequest,
  requestLabel = 'Запропонувати з ШІ',
  onAccept,
  acceptLabel = 'Застосувати',
  accepting = false,
  onDismiss,
  dismissLabel = 'Відхилити',
  onCancel,
  masked,
  whenOff = 'note',
  className,
}: AiSuggestionPanelProps) {
  const headingId = useId();
  const capabilityMode = useAssistMode(purpose, { enabled: mode === undefined });
  const resolved = mode ?? capabilityMode;

  // ШІ вимкнено, а пропозиції ще немає: сторінка працює за правилами, обіцяти нічого
  if (resolved === 'OFF' && state === 'idle') {
    if (whenOff === 'hidden') return null;
    return (
      <p className={cn('text-caption text-muted', className)} data-ai-state="off">
        ШІ для цього вимкнено, працюють звичайні правила.
      </p>
    );
  }
  // режим ще невідомий: кнопку «Запропонувати» не показуємо, щоб не забрати її за мить
  if (resolved === undefined && state === 'idle') return null;

  return (
    <section
      aria-labelledby={headingId}
      aria-busy={state === 'loading' || undefined}
      data-ai-state={state}
      className={cn('flex min-w-0 flex-col gap-3 rounded-popover bg-sunken p-4', className)}
    >
      <header className="flex min-w-0 flex-col gap-1">
        <h3 id={headingId} className="text-cell text-primary text-balance">
          {title}
        </h3>
        <AiBadge mode={resolved} />
      </header>

      {state === 'idle' ? (
        <div>
          <Button variant="secondary" onClick={onRequest} disabled={!onRequest}>
            {requestLabel}
          </Button>
        </div>
      ) : null}

      {state === 'loading' ? (
        <div className="flex flex-col gap-3">
          <p role="status" className="text-ui text-secondary">
            ШІ готує пропозицію…
          </p>
          <div aria-hidden="true" className="flex flex-col gap-2">
            <Skeleton className="h-4 w-11/12" />
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
          </div>
          {onCancel ? (
            <div>
              <Button variant="quiet" onClick={onCancel}>
                Скасувати
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {state === 'error' ? <SuggestionError error={error} onRetry={onRequest} onDismiss={onDismiss} /> : null}

      {state === 'ready' ? (
        <>
          <div className="min-w-0 text-ui text-primary">{children}</div>
          {onAccept || onDismiss || onRequest ? (
            <div className="flex flex-wrap items-center gap-2">
              {onAccept ? (
                <Button variant="primary" onClick={onAccept} loading={accepting} loadingLabel="Застосовуємо">
                  {acceptLabel}
                </Button>
              ) : null}
              {onDismiss ? (
                <Button variant="secondary" onClick={onDismiss} disabled={accepting}>
                  {dismissLabel}
                </Button>
              ) : null}
              {onRequest ? (
                <Button variant="ghost" onClick={onRequest} disabled={accepting}>
                  <RotateCcw aria-hidden="true" className="size-4" />
                  Інша пропозиція
                </Button>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}

      {masked && state !== 'loading' ? (
        <Disclosure summary="Що бачив ШІ" contentClassName="flex flex-col gap-2">
          <p className="text-caption text-muted">Імена, e-mail і номери система замінила позначками ще до відправки.</p>
          <MaskedText text={masked} />
        </Disclosure>
      ) : null}
    </section>
  );
}

function SuggestionError({
  error,
  onRetry,
  onDismiss,
}: {
  error: unknown;
  onRetry?: () => void;
  onDismiss?: () => void;
}) {
  const text = aiErrorText(error);
  const showRetry = text.retry && onRetry;
  return (
    <div className="flex flex-col gap-3">
      <p role="alert" className="flex items-start gap-2 text-ui text-primary">
        <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-danger" />
        <span className="min-w-0 text-pretty">{text.message}</span>
      </p>
      {showRetry || onDismiss ? (
        <div className="flex flex-wrap items-center gap-2">
          {showRetry ? (
            <Button variant="secondary" onClick={onRetry}>
              <RotateCcw aria-hidden="true" className="size-4" />
              Спробувати ще раз
            </Button>
          ) : null}
          {onDismiss ? (
            <Button variant="quiet" onClick={onDismiss}>
              Продовжити вручну
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
