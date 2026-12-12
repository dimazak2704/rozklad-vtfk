import { Check } from 'lucide-react';
import type { GradebookMarkDto } from '@/api/types';
import { Drawer, DrawerContent } from '@/components/ui';
import { cn } from '@/lib/cn';
import { MARK_TONE, usableMarks } from './roll-call-model';

export interface MarkPickerSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Кого відмічаємо: «Коваленко Олена». */
  studentName: string;
  /** Що зараз (null — присутній). */
  current: string | null;
  marks: readonly GradebookMarkDto[];
  onPick: (markCode: string | null) => void;
}

const ROW = cn(
  'flex min-h-12 w-full items-center gap-3 rounded-control px-3 text-start outline-none transition-colors duration-150',
  'hover-fine:bg-hover active:bg-active focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus',
);

/**
 * Будь-яка позначка для студента (довгий дотик чи «⋯» в рядку): «Присутній», далі позначки пропуску, далі решта.
 * Рядки 48 px; вибір закриває шторку й одразу ставить значення в чергу.
 */
export function MarkPickerSheet({ open, onOpenChange, studentName, current, marks, onPick }: MarkPickerSheetProps) {
  const options = usableMarks(marks).sort((a, b) => Number(b.absence) - Number(a.absence) || a.position - b.position);
  const pick = (code: string | null) => {
    onOpenChange(false);
    onPick(code);
  };
  const item = (code: string | null, glyph: string, meaning: string, tone: string) => {
    const selected = current === code;
    return (
      <li key={code ?? 'present'}>
        <button type="button" className={ROW} aria-current={selected ? 'true' : undefined} onClick={() => pick(code)}>
          <span aria-hidden="true" className={cn('figures w-10 shrink-0 text-center text-heading font-semibold', tone)}>
            {glyph}
          </span>
          <span className="min-w-0 flex-1 text-ui font-[550] text-primary">{meaning}</span>
          {selected ? <Check aria-hidden="true" className="size-5 shrink-0 text-accent" /> : null}
        </button>
      </li>
    );
  };
  return (
    <Drawer open={open} onOpenChange={onOpenChange} direction="right">
      {/* after:hidden — смуга vaul на 200 % праворуч від бічної шторки (для перетягування) давала б горизонтальну прокрутку самої шторки */}
      <DrawerContent side="right" title={studentName} description="Оберіть позначку для цієї пари" className="after:hidden!">
        <ul className="flex flex-col gap-0.5" aria-label="Позначки">
          {item(null, '—', 'Присутній', 'text-muted')}
          {options.map((mark) => item(mark.code, mark.code, mark.meaning, MARK_TONE[mark.colorToken ?? 'neutral']))}
        </ul>
      </DrawerContent>
    </Drawer>
  );
}
