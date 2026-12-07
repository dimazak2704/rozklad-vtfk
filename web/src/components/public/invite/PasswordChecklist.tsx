import { Check } from 'lucide-react';
import { cn } from '@/lib/cn';
import { PASSWORD_RULES, type PasswordRule } from './invite-schema';

interface PasswordChecklistProps {
  value: string;
  /** id списку, щоб поле пароля посилалося на нього через aria-describedby. */
  id?: string;
  rules?: readonly PasswordRule[];
  className?: string;
}

/** Живий список вимог до нового пароля: що вже виконано, а що ще ні. */
export function PasswordChecklist({ value, id, rules = PASSWORD_RULES, className }: PasswordChecklistProps) {
  return (
    <ul id={id} aria-label="Вимоги до пароля" className={cn('-mt-2 flex flex-col gap-1', className)}>
      {rules.map((rule) => {
        const ok = rule.test(value);
        return (
          <li key={rule.id} className={cn('flex items-center gap-2 text-caption', ok ? 'text-add' : 'text-muted')}>
            <Check aria-hidden="true" className={cn('size-3.5', !ok && 'opacity-40')} />
            {rule.label}
            <span className="sr-only">{ok ? ' — виконано' : ' — ще ні'}</span>
          </li>
        );
      })}
    </ul>
  );
}
