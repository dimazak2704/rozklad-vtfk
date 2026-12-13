import { Check } from 'lucide-react';
import { cn } from '@/lib/cn';
import { WIZARD_STEPS, type WizardStep } from './wizard-model';

interface StepRailProps {
  current: WizardStep;
  /** Steps the teacher may go back to (after a preview exists). */
  reachable: (step: WizardStep) => boolean;
  onStep: (step: WizardStep) => void;
}

/**
 * Where the teacher is in the four steps. The steps really are a sequence, so they carry numbers; a passed step is
 * a button back. On phones only the current step shows its label; the others stay in the accessible names.
 */
export function StepRail({ current, reachable, onStep }: StepRailProps) {
  const currentIndex = current === 'done' ? WIZARD_STEPS.length : WIZARD_STEPS.findIndex((s) => s.step === current);
  return (
    <nav aria-label="Кроки перенесення">
      <ol className="flex items-center gap-1 sm:gap-2">
        {WIZARD_STEPS.map(({ step, label }, index) => {
          const passed = index < currentIndex;
          const active = index === currentIndex;
          const canGo = passed && reachable(step);
          const marker = (
            <span
              aria-hidden="true"
              className={cn(
                'figures inline-flex size-6 shrink-0 items-center justify-center rounded-full text-meta',
                active ? 'bg-accent text-on-accent' : passed ? 'bg-selected text-accent' : 'border border-default text-muted',
              )}
            >
              {passed ? <Check className="size-3.5" /> : index + 1}
            </span>
          );
          const text = <span className={cn('text-ui', active ? 'font-[650] text-primary' : 'sr-only text-secondary sm:not-sr-only')}>{label}</span>;
          return (
            <li key={step} className={cn('flex min-w-0 items-center gap-1 sm:gap-2', active && 'flex-1 sm:flex-none')} aria-current={active ? 'step' : undefined}>
              {canGo ? (
                <button
                  type="button"
                  onClick={() => onStep(step)}
                  className="inline-flex min-h-11 items-center gap-2 rounded-control px-1.5 hover-fine:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
                >
                  {marker}
                  {text}
                  <span className="sr-only">{`, крок ${index + 1}, пройдено — повернутися`}</span>
                </button>
              ) : (
                <span className="inline-flex min-h-11 items-center gap-2 px-1.5">
                  {marker}
                  {text}
                  <span className="sr-only">{active ? `, крок ${index + 1} з ${WIZARD_STEPS.length}` : `, крок ${index + 1}`}</span>
                </span>
              )}
              {index < WIZARD_STEPS.length - 1 ? <span aria-hidden="true" className="h-px w-3 shrink-0 bg-[var(--border-color-default)] sm:w-6" /> : null}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
