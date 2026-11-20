import { ChevronDown, Tag } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import { Link } from 'react-router';
import type { GradebookLabelDto, Uuid } from '@/api/types';
import { buttonClass } from '@/components/ui';
import { cn } from '@/lib/cn';
import { tokenText } from './grid-model';

const ITEM = cn(
  'flex min-h-9 cursor-default select-none items-start gap-2.5 rounded-control px-2.5 py-2 text-ui text-primary outline-none',
  'data-highlighted:bg-hover data-disabled:text-disabled pointer-coarse:min-h-11',
);

export interface LabelMenuProps {
  labels: readonly GradebookLabelDto[];
  /** «12 клітинок» / «Студент01 І., 01.09 пара 1»; null — клітинки для міток не вибрано. */
  cellTarget: string | null;
  /** Чи має хоч одна вибрана клітинка мітку (тоді є «Зняти мітку»). */
  cellsLabelled: boolean;
  /** Студент рядка у фокусі й мітки, що в нього вже є (id мітки довідника → id призначення). */
  student: { name: string; assigned: ReadonlyMap<Uuid, Uuid> } | null;
  onCellLabel: (labelId: Uuid | null) => void;
  onStudentLabel: (labelId: Uuid, assignmentId: Uuid | null) => void;
  disabled?: boolean;
}

function LabelLine({ label }: { label: GradebookLabelDto }) {
  return (
    <>
      <span aria-hidden="true" className={cn('mt-1.5 size-2 shrink-0 rounded-full bg-current', tokenText(label.colorToken))} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-[650]">{label.name}</span>
        <span className="text-caption text-secondary">{label.meaning}</span>
      </span>
    </>
  );
}

/**
 * Мітки з довідника — у вигляді легенди (назва й значення): поставити на виділені клітинки чи на студента рядка,
 * зняти. Мітки стовпця ставлять у діалозі стовпця. Власні мітки заводять у налаштуваннях журналу.
 */
export function LabelMenu({ labels, cellTarget, cellsLabelled, student, onCellLabel, onStudentLabel, disabled }: LabelMenuProps) {
  // чужі мітки журналу (іншого викладача) лише показуються, не ставляться
  const active = labels.filter((label) => label.active && !label.foreign);
  const cell = active.filter((label) => label.target === 'CELL');
  const studentLabels = active.filter((label) => label.target === 'STUDENT');
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger className={buttonClass({ variant: 'secondary', size: 'sm' })} disabled={disabled}>
        <Tag aria-hidden="true" className="size-4" />
        Мітка
        <ChevronDown aria-hidden="true" className="size-4 text-muted" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className="anim-pop z-50 max-h-(--radix-dropdown-menu-content-available-height) w-80 overflow-y-auto rounded-popover border border-default bg-raised p-1.5 text-primary shadow-popover"
        >
          <DropdownMenu.Label className="px-2.5 pt-1.5 pb-1 text-caption font-[650] text-secondary">
            {cellTarget ? `Клітинки: ${cellTarget}` : 'Клітинки не вибрано'}
          </DropdownMenu.Label>
          {cell.length === 0 ? <p className="px-2.5 pb-2 text-caption text-muted">Міток для клітинок ще немає.</p> : null}
          {cell.map((label) => (
            <DropdownMenu.Item key={label.id} disabled={!cellTarget} className={ITEM} onSelect={() => onCellLabel(label.id)}>
              <LabelLine label={label} />
            </DropdownMenu.Item>
          ))}
          {cellsLabelled ? (
            <DropdownMenu.Item disabled={!cellTarget} className={ITEM} onSelect={() => onCellLabel(null)}>
              Зняти мітку з клітинок
            </DropdownMenu.Item>
          ) : null}
          <DropdownMenu.Separator className="my-1 h-px bg-[var(--border-color-separator)]" />
          <DropdownMenu.Label className="px-2.5 pt-1.5 pb-1 text-caption font-[650] text-secondary">
            {student ? `Студент: ${student.name}` : 'Студента не вибрано'}
          </DropdownMenu.Label>
          {studentLabels.length === 0 ? <p className="px-2.5 pb-2 text-caption text-muted">Міток для студентів ще немає.</p> : null}
          {studentLabels.map((label) => {
            const assignment = student?.assigned.get(label.id) ?? null;
            return (
              <DropdownMenu.CheckboxItem
                key={label.id}
                disabled={!student}
                checked={assignment !== null}
                className={ITEM}
                onSelect={() => onStudentLabel(label.id, assignment)}
              >
                <LabelLine label={label} />
                <DropdownMenu.ItemIndicator className="mt-0.5 text-caption font-[650] text-accent">є</DropdownMenu.ItemIndicator>
              </DropdownMenu.CheckboxItem>
            );
          })}
          <DropdownMenu.Separator className="my-1 h-px bg-[var(--border-color-separator)]" />
          <DropdownMenu.Item asChild className={ITEM}>
            <Link to="/me/journal/settings">Мої позначки й мітки…</Link>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
