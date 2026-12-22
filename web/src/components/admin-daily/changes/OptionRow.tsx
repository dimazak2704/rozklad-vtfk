import { ChevronDown, DoorOpen } from 'lucide-react';
import { useId, type KeyboardEvent, type ReactNode, type RefCallback } from 'react';
import type { ChangeOption } from '@/api/admin-daily';
import { Button } from '@/components/ui';
import { cn } from '@/lib/cn';
import { NBSP } from '../format';
import { optionFacts, optionNotes, optionReasons, optionTitle, rowChips } from '../model';
import { useTeacherLabel } from '../useTeacherLabel';
import { useClearOfToast } from './useClearOfToast';

/** Застереження сервера: бурштинова крапка і слово (у відтінках сірого читається з «Увага:»). */
function Warning({ text }: { text: string }) {
  return (
    <span className="flex items-baseline gap-2 text-caption text-change">
      <span aria-hidden="true" className="inline-block size-1.5 shrink-0 translate-y-[-2px] rounded-full bg-[var(--fill-change)]" />
      <span>
        <span className="sr-only">Увага: </span>
        {text}
      </span>
    </span>
  );
}

/**
 * Коротко про варіант для плану дня: до трьох фактів сервера (перша причина, перше застереження, ще один)
 * одним рядком, застереження — бурштиновим.
 */
export function OptionChips({ option }: { option: ChangeOption }) {
  const name = useTeacherLabel();
  const chips = rowChips(option, name);
  if (chips.length === 0) return null;
  return (
    <ul className="flex flex-col gap-0.5" aria-label="Коротко про варіант">
      {chips.map((chip) =>
        chip.warning ? (
          <li key={chip.text}>
            <Warning text={chip.text} />
          </li>
        ) : (
          <li key={chip.text} className="text-caption text-secondary">
            {chip.text}
          </li>
        ),
      )}
    </ul>
  );
}

export interface OptionRowProps {
  option: ChangeOption;
  /** id кнопки вибору: на неї переводять фокус клавіші 1–9. */
  selectId: string;
  /** Ref кнопки вибору: на неї клавіші 1–9 переводять фокус. */
  selectRef?: RefCallback<HTMLButtonElement>;
  /** Клавіша вибору (1–9), якщо є. */
  hotkey: number | null;
  selected: boolean;
  /** Перший варіант, який сервер явно рекомендує: розгорнутий блок «Найкращий варіант». */
  best?: boolean;
  /** Створюємо зміну з цього варіанта. */
  busy: boolean;
  /** Поки зберігається інше рішення для цієї ж пари, діяти не можна (вибирати — можна). */
  disabled: boolean;
  /** Чому дія чекає — словами під кнопкою. */
  waitNote?: string | null;
  actionLabel: string;
  onSelect: (option: ChangeOption) => void;
  onAct: (option: ChangeOption) => void;
  /** Що показати в обраному рядку над кнопкою дії (причина в розпорядженні). */
  actionExtra?: ReactNode;
  /** Попередження просто над кнопкою дії: прохання не дійде, треба дзвонити. */
  actionNote?: ReactNode;
  /** Довідка в обраному рядку під причинами (перемикач «Розклад дня»). */
  details?: ReactNode;
}

/**
 * «Чому цей варіант»: решта причин сервера на вимогу. Розгортка — `<details>`: працює з клавіатури (Enter,
 * пробіл) і не залежить від анімації появи.
 */
function WhyThisOption({ reasons }: { reasons: readonly string[] }) {
  if (reasons.length === 0) return null;
  return (
    <details className="group/why text-ui text-secondary">
      <summary className="-ms-1 flex min-h-9 w-fit cursor-pointer list-none items-center gap-1 rounded-control px-1 font-semibold text-accent hover-fine:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-focus pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
        Чому цей варіант
        <ChevronDown aria-hidden="true" className="size-4 transition-transform group-open/why:rotate-180 motion-reduce:transition-none" />
      </summary>
      <ul className="flex flex-col gap-1 pt-0.5">
        {reasons.map((reason) => (
          <li key={reason} className="text-pretty">
            {reason}
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * Варіант рішення. У спокої — дія (назва), під нею хто й де та коротке речення причин, і одне застереження.
 * Клік чи клавіша лише ОБИРАЮТЬ рядок: він розгортається (усі застереження, «Чому цей варіант», розклад дня,
 * причина в розпорядженні) і показує єдину кнопку дії; дія — ця кнопка або Enter на обраному рядку.
 * Без балів і номерів.
 */
export function OptionRow({
  option,
  selectId,
  selectRef,
  hotkey,
  selected,
  best = false,
  busy,
  disabled,
  waitNote = null,
  actionLabel,
  onSelect,
  onAct,
  actionExtra,
  actionNote,
  details,
}: OptionRowProps) {
  const name = useTeacherLabel();
  const waitId = useId();
  const actionRef = useClearOfToast();
  const title = optionTitle(option, name);
  const facts = optionFacts(option, name);
  // іконка дверей — лише коли рядок починається з аудиторії (біля прізвища вона читалася б як «його аудиторія»)
  const room = facts[0]?.kind === 'room';
  const reasons = optionReasons(option, name);
  const notes = optionNotes(option, name);
  const warnings = selected ? notes.warnings : notes.warnings.slice(0, 1);
  // одне речення: хто й де, далі коротко причини
  const line = [...facts.map((fact) => fact.text), ...reasons.inline];
  const cancel = option.kind === 'CANCEL';

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    // Enter на вже обраному рядку — дія; на необраному — звичайний вибір (клік кнопки)
    if (event.key === 'Enter' && selected && !event.repeat) {
      event.preventDefault();
      if (!disabled) onAct(option);
    }
  };

  return (
    <div
      className={cn(
        'relative flex flex-col gap-1.5 rounded-popover border px-3.5 py-3',
        'transition-[background-color,border-color] duration-150 ease-out',
        // натиск на сам рядок (не на кнопку дії) — коротка заливка без зсуву, як в інших списках
        selected
          ? 'border-accent-subtle bg-today-wash'
          : 'border-transparent hover-fine:border-default hover-fine:bg-hover has-[>button:active]:bg-active has-[>button:active]:duration-0',
      )}
    >
      <button
        type="button"
        ref={selectRef}
        id={selectId}
        aria-pressed={selected}
        aria-keyshortcuts={hotkey ? String(hotkey) : undefined}
        onClick={() => onSelect(option)}
        onKeyDown={onKeyDown}
        className={cn(
          // накладка after:inset-0 робить клікабельним увесь рядок; кнопка дії лежить над нею (z-10)
          'flex min-w-0 flex-col items-start gap-1 text-start after:absolute after:inset-0 after:rounded-popover',
          'focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-focus',
        )}
      >
        {/* пробіли між рядками кнопки: у flex-колонці вони не займають місця, а назва кнопки не злипається */}
        {best ? (
          <>
            <span className="text-caption font-semibold text-accent">Найкращий варіант</span>{' '}
          </>
        ) : null}
        <span
          className={cn(
            'text-pretty',
            best ? 'text-heading font-semibold' : 'text-cell font-[650]',
            cancel ? 'text-cancel' : 'text-primary',
          )}
        >
          {title}
        </span>{' '}
        {line.length > 0 ? (
          <span className="flex items-start gap-1 text-ui text-secondary">
            {room ? <DoorOpen aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-muted" /> : null}
            {/* одне речення: «·» тримається за попереднє слово (нерозривний пробіл), тож рядок не починається з нього */}
            <span className="min-w-0 wrap-break-word">
              {line.map((part, index) => (
                <span key={`${index}-${part}`}>
                  {index > 0 ? `${NBSP}· ` : ''}
                  <span>{part}</span>
                </span>
              ))}
            </span>
          </span>
        ) : null}
      </button>
      {warnings.length > 0 ? (
        <div className="flex flex-col gap-0.5">
          {warnings.map((warning) => (
            <Warning key={warning} text={warning} />
          ))}
        </div>
      ) : null}
      {selected ? (
        <div className="relative z-10 mt-1.5 flex min-w-0 flex-col gap-3">
          <WhyThisOption reasons={reasons.why} />
          {details}
          {actionExtra}
          {actionNote}
          <Button
            ref={actionRef}
            variant="primary"
            className="scroll-mb-(--toast-reserve) self-start"
            loading={busy}
            disabled={disabled && !busy}
            aria-describedby={waitNote ? waitId : undefined}
            onClick={() => onAct(option)}
          >
            {actionLabel}
          </Button>
          <p id={waitId} role="status" className="text-caption text-secondary empty:hidden">
            {waitNote}
          </p>
        </div>
      ) : null}
    </div>
  );
}
