import { Lock } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { FinalFormulaDto, FinalStudentDto, FinalTermDto } from '@/api/finals';
import type { GradeScale } from '@/api/types';
import { cn } from '@/lib/cn';
import { exactText, explanationText, FINAL_ROUNDING_LABEL, finalText, formulaEffective, missingText, numberText, PRESET_LABEL, weightText } from './finals';
import './finals.css';

export interface FinalExplanationProps {
  student: FinalStudentDto;
  formula: FinalFormulaDto;
  scale: GradeScale;
  /** Розклад семестрової для пресета EXAM: «КП1 4, КП2 5». */
  semester?: string | undefined;
  /** Відомість закрито: підсумкова вже не зміниться. */
  closed?: boolean;
}

/** Внесок доданка: 4 × 0,5 = 2; «на» — 0. */
function contribution(term: FinalTermDto): number | null {
  const value = term.notCertified ? 0 : term.value;
  return value === null ? null : value * term.weight;
}

/**
 * Як вийшла підсумкова (wow-момент 3-1b): розрахунок стрічкою, як на папері — кожен КП зі своєю вагою і внеском,
 * риска, зважене середнє, стрілка округлення до оцінки. Один рядок тексту (`explanationText`) — для читача
 * екрана й тих, хто копіює. Однаково в поповері сітки й у шторці телефона.
 */
export function FinalExplanation({ student, formula, scale, semester, closed = false }: FinalExplanationProps) {
  const effective = formulaEffective(formula, scale);
  const credit = effective.preset === 'CREDIT';
  const incomplete = student.status === 'INCOMPLETE' || student.exact === null;
  const sentence = explanationText(student, credit ? effective.creditThreshold : undefined);
  const result = finalText(student);
  return (
    <div className="gb-final-tape flex flex-col gap-3" data-testid="final-explanation">
      <p className="sr-only">{sentence}</p>
      <ol aria-hidden="true" className="flex flex-col">
        {student.terms.map((term, index) => {
          const share = contribution(term);
          const missing = term.value === null && !term.notCertified;
          return (
            <li
              key={`${term.kind}-${term.columnId ?? index}`}
              className="gb-final-term grid grid-cols-[minmax(0,1fr)_auto_auto_3.25rem] items-baseline gap-x-2 py-1 text-ui"
              style={{ '--gb-term-index': index } as CSSProperties}
            >
              <span className="min-w-0 truncate text-secondary">
                {index > 0 ? <span className="me-1 text-muted">+</span> : null}
                {term.label}
                {term.kind === 'SEMESTER' && semester ? <span className="ms-1 text-meta text-muted">({semester})</span> : null}
              </span>
              <span className={cn('figures text-end font-[650]', missing ? 'text-danger' : 'text-primary')}>
                {term.notCertified ? 'на' : missing ? '—' : numberText(term.value as number)}
              </span>
              <span className="figures text-meta text-muted">×{weightText(term.weight)}</span>
              <span className={cn('figures text-end', share === null ? 'text-muted' : 'text-secondary')}>{share === null ? '' : numberText(share)}</span>
            </li>
          );
        })}
      </ol>
      <div aria-hidden="true" className="flex items-end justify-between gap-3 border-t border-strong pt-2">
        {incomplete ? (
          <p className="text-ui text-danger">{missingText(student).replace(/^н/, 'Н')}: підсумкова «н/а».</p>
        ) : (
          <p className="flex items-baseline gap-2 text-ui text-secondary">
            <span>=</span>
            <span className="figures font-[650] text-primary">{exactText(student.exact as number)}</span>
            <span className="gb-final-arrow text-muted">{credit ? `поріг ${numberText(effective.creditThreshold)}` : '→'}</span>
          </p>
        )}
        <span
          className={cn(
            'gb-final-result font-display figures leading-none font-[700]',
            credit || incomplete ? 'text-title' : 'text-headline',
            student.debt ? 'text-danger' : 'text-primary',
          )}
        >
          {result}
        </span>
      </div>
      {student.debt ? (
        <p className="text-caption text-danger">
          {incomplete || student.credit === 'FAILED'
            ? 'Під час закриття відомості відкриється академборг.'
            : 'Нижче «задовільно»: під час закриття відомості відкриється академборг.'}
        </p>
      ) : null}
      <p className="flex items-center gap-1.5 text-caption text-muted">
        {closed ? <Lock aria-hidden="true" className="size-3.5 shrink-0" /> : null}
        <span>
          {PRESET_LABEL[effective.preset]}
          {credit ? '' : `, округлення ${FINAL_ROUNDING_LABEL[effective.rounding].toLowerCase()}`}
          {formula.scope === 'COLLEGE' ? ' — як у коледжі' : ''}
          {closed ? '. Відомість закрито.' : '.'}
        </span>
      </p>
    </div>
  );
}
