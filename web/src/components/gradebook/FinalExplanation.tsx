import { Lock } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { FinalFormulaDto, FinalTermDto, FinalValueDto } from '@/api/finals';
import { cn } from '@/lib/cn';
import { formatNumericDate } from '@/lib/date';
import { explanationText, finalText, formulaEffective, formulaText, missingText, numberText, termShort } from './finals';
import './finals.css';

export interface FinalExplanationProps {
  final: FinalValueDto;
  formula: FinalFormulaDto;
  /** Відомість закрито: підсумкова вже не зміниться. */
  closed?: boolean;
}

/** Внесок доданка: 4 × 0,5 = 2; «на» — 0; немає значення — null. */
const contribution = (term: FinalTermDto): number | null => (term.value === null ? null : term.value * term.weight);

/** Що станеться з боргом: закрита відомість — борг уже є; відкрита — відкриється під час закриття. */
function debtNote(final: FinalValueDto, closed: boolean, control: FinalFormulaDto['control']): string | null {
  if (final.debt) {
    if (final.debt.status === 'LIQUIDATED') return 'Академборг ліквідовано перескладанням.';
    return final.debt.dueDate ? `Академборг: перескласти до ${formatNumericDate(final.debt.dueDate)}.` : 'Академборг відкрито під час закриття відомості.';
  }
  if (closed || control === 'NONE' || control === null) return null;
  if (final.status === 'NOT_CERTIFIED' || (final.status !== 'INCOMPLETE' && final.passed === false)) return 'Під час закриття відомості відкриється академборг.';
  return null;
}

/**
 * Як вийшла підсумкова (wow-момент 3-1b): розрахунок стрічкою, як на папері — кожен КП зі своєю вагою і внеском,
 * риска, зважене середнє, стрілка округлення до оцінки. Один рядок тексту (`explanationText`) — для читача
 * екрана й тих, хто копіює. Однаково в поповері сітки й у шторці телефона.
 */
export function FinalExplanation({ final, formula, closed = false }: FinalExplanationProps) {
  const effective = formulaEffective(formula);
  const incomplete = final.exact === null;
  const result = finalText(final);
  const computed = final.computed ?? final.value;
  // «зар» чи ручна оцінка: число формули — дрібно перед великим результатом
  const showComputed = !incomplete && computed !== null && result !== String(computed);
  const bad = final.status === 'NOT_CERTIFIED' || final.passed === false;
  const note = debtNote(final, closed, formula.control);
  const manual = final.status === 'OVERRIDDEN' || final.status === 'RETAKEN' || final.status === 'NOT_CERTIFIED';
  return (
    <div className="gb-final-tape flex flex-col gap-3" data-testid="final-explanation">
      <p className="sr-only">{explanationText(final)}</p>
      <ol aria-hidden="true" className="flex flex-col">
        {final.terms.map((term, index) => {
          const share = contribution(term);
          const missing = term.value === null;
          return (
            <li
              key={term.key}
              className="gb-final-term grid grid-cols-[minmax(0,1fr)_auto_auto_3.25rem] items-baseline gap-x-2 py-1 text-ui"
              style={{ '--gb-term-index': index } as CSSProperties}
            >
              <span className="min-w-0 truncate text-secondary">
                {index > 0 ? <span className="me-1 text-muted">+</span> : null}
                {term.label}
              </span>
              <span className={cn('figures text-end font-[650]', missing ? 'text-danger' : 'text-primary')}>{termShort(term)}</span>
              <span className="figures text-meta text-muted">×{numberText(term.weight)}</span>
              <span className={cn('figures text-end', share === null ? 'text-muted' : 'text-secondary')}>{share === null ? '' : numberText(share)}</span>
            </li>
          );
        })}
      </ol>
      <div aria-hidden="true" className="flex items-end justify-between gap-3 border-t border-strong pt-2">
        {incomplete ? (
          <p className="text-ui text-danger">{missingText(final).replace(/^./, (c) => c.toUpperCase())}: підсумкова «н/а».</p>
        ) : (
          <p className="flex items-baseline gap-2 text-ui text-secondary">
            <span>=</span>
            <span className="figures font-[650] text-primary">{numberText(final.exact)}</span>
            <span className="gb-final-arrow text-muted">→</span>
            {showComputed ? <span className="figures text-muted">{numberText(computed)}</span> : null}
          </p>
        )}
        <span
          className={cn(
            'gb-final-result font-display figures leading-none font-[700]',
            /^\d+$/.test(result) ? 'text-headline' : 'text-title',
            bad ? 'text-danger' : 'text-primary',
          )}
        >
          {result}
        </span>
      </div>
      {manual ? (
        <p className="text-caption text-secondary">
          {final.status === 'NOT_CERTIFIED' ? 'Не атестовано' : (final.reason ?? 'Виставлено вручну')}
          {computed !== null && final.status !== 'NOT_CERTIFIED' ? `; за формулою — ${numberText(final.computed)}.` : '.'}
        </p>
      ) : null}
      {final.fallback ? <p className="text-caption text-secondary">КП у журналі немає: узято середній бал.</p> : null}
      {note ? <p className={cn('text-caption', final.debt?.status === 'LIQUIDATED' ? 'text-secondary' : 'text-danger')}>{note}</p> : null}
      <p className="flex items-center gap-1.5 text-caption text-muted">
        {closed ? <Lock aria-hidden="true" className="size-3.5 shrink-0" /> : null}
        <span>
          {formulaText(effective)}
          {formula.scope === 'COLLEGE' ? ' — як у коледжі' : ''}
          {closed ? '. Відомість закрито.' : '.'}
        </span>
      </p>
    </div>
  );
}
