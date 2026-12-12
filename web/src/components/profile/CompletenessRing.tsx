import { Check } from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/lib/cn';
import { arcPath, completenessSentence, RING_SIZE as SIZE, RING_STROKE as STROKE, ringGapDeg, type ProfileStep, type ProfileStepId } from './profile-model';

/**
 * Пункти, що стали готовими вже після першого показу (людина підключила Telegram, поки сторінка відкрита):
 * лише їхні сегменти «домальовуються». На першому показі готове просто є — без руху.
 */
function useNewlyDone(steps: readonly ProfileStep[]): ReadonlySet<ProfileStepId> {
  const doneKey = steps
    .filter((step) => step.done)
    .map((step) => step.id)
    .join(',');
  const [previousKey, setPreviousKey] = useState(doneKey);
  const [fresh, setFresh] = useState<ReadonlySet<ProfileStepId>>(() => new Set());
  if (doneKey !== previousKey) {
    // стан, похідний від попереднього показу (react.dev: «adjusting state when a prop changes»)
    const before = new Set(previousKey.split(',').filter(Boolean));
    const now = doneKey.split(',').filter(Boolean) as ProfileStepId[];
    const next = new Set([...fresh].filter((id) => now.includes(id)));
    for (const id of now) if (!before.has(id)) next.add(id);
    setPreviousKey(doneKey);
    setFresh(next);
  }
  return fresh;
}

/**
 * Кільце заповненості профілю: один сегмент на пункт (два–три кроки, а не відсоток), підпис «2/3» у центрі,
 * поруч одне речення — що зробити далі — і перелік пунктів. Колір лише в Telegram (`add`), решта — чорнило
 * (DESIGN §11.12: профіль нейтральний). Коли Telegram підключається наживо, його сегмент домальовується один
 * раз (`anim-mark-draw`, вимикається з prefers-reduced-motion).
 */
export function CompletenessRing({ steps, className }: { steps: readonly ProfileStep[]; className?: string }) {
  const fresh = useNewlyDone(steps);
  const total = steps.length;
  const done = steps.filter((step) => step.done).length;
  const span = 360 / total;
  const label = `Профіль готовий: ${done} з ${total}`;

  return (
    <section aria-label="Готовність профілю" className={cn('flex flex-col gap-4', className)}>
      <div className="flex items-center gap-4">
        <div className="relative shrink-0" style={{ width: SIZE, height: SIZE }}>
          <svg role="img" aria-label={label} viewBox={`0 0 ${SIZE} ${SIZE}`} width={SIZE} height={SIZE} className="block">
            {steps.map((step, index) => {
              const gap = ringGapDeg(total);
              const from = index * span + gap / 2;
              const to = (index + 1) * span - gap / 2;
              const d = arcPath(from, to);
              return (
                <g key={step.id} data-step={step.id} data-done={step.done ? 'true' : 'false'}>
                  <path d={d} fill="none" strokeWidth={STROKE} strokeLinecap="round" className="stroke-[var(--fill-track-future)]" />
                  {step.done ? (
                    <path
                      d={d}
                      fill="none"
                      strokeWidth={STROKE}
                      strokeLinecap="round"
                      pathLength={1}
                      className={cn(
                        step.id === 'telegram' ? 'stroke-[var(--text-color-add)]' : 'stroke-[var(--text-color-primary)]',
                        fresh.has(step.id) && 'anim-mark-draw',
                      )}
                    />
                  ) : null}
                </g>
              );
            })}
          </svg>
          <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center text-ui font-[650] text-primary figures">
            {done}/{total}
          </span>
        </div>
        <p className="min-w-0 text-ui text-secondary">{completenessSentence(steps)}</p>
      </div>
      <ul className="flex flex-col gap-1.5">
        {steps.map((step) => (
          <li key={step.id} className="flex items-start gap-2 text-caption">
            {step.done ? (
              <Check aria-hidden="true" className={cn('mt-0.5 size-3.5 shrink-0', step.id === 'telegram' ? 'text-add' : 'text-primary')} />
            ) : (
              <span aria-hidden="true" className="mt-1 size-2.5 shrink-0 rounded-full border border-control" />
            )}
            <span className={step.done ? 'text-primary' : 'text-muted'}>
              {step.label}
              <span className="sr-only">{step.done ? ' — готово' : ' — ще ні'}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
