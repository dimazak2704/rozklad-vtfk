import { History, MessageSquare, Redo2, Undo2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button, IconButton, MoreMenu, type MoreMenuItem } from '@/components/ui';

export interface GradebookToolbarProps {
  /** Підпис останньої дії, яку скасує Ctrl+Z; null — нема що скасовувати. */
  undoLabel: string | null;
  redoLabel: string | null;
  onUndo: () => void;
  onRedo: () => void;
  /** Коментар до виділення; вимкнено, якщо клітинки не вибрано чи в них писати не можна. */
  onComment: (() => void) | null;
  /** Історія клітинки у фокусі. */
  onHistory: (() => void) | null;
  /** Меню міток (LabelMenu). */
  labels: ReactNode;
  /** Пункти «⋯»: стовпці, експорт, друк, налаштування. */
  more: readonly MoreMenuItem[];
  /** Що зараз записується: «Зберігаємо…» поруч із кнопками. */
  status: string | null;
  /** Фільтр «Семестр / КП1 / КП2» (ControlPeriodRange); немає КП — немає фільтра. */
  range?: ReactNode;
  /** Пошук студента й щільність (GridViewBar); лише над сіткою, не над списком на телефоні. */
  view?: ReactNode;
}

/**
 * Дії над сіткою журналу: скасувати й повернути, коментар, мітка, історія клітинки; решта — у «⋯». Кожна
 * кнопка має клавішу (Ctrl+Z, Ctrl+Y, Shift+F2), підказка її називає.
 */
export function GradebookToolbar({ undoLabel, redoLabel, onUndo, onRedo, onComment, onHistory, labels, more, status, range, view }: GradebookToolbarProps) {
  return (
    <div role="toolbar" aria-label="Дії з журналом" className="flex flex-wrap items-center gap-2">
      <IconButton
        label={undoLabel ? `Скасувати: ${undoLabel}` : 'Нема що скасовувати'}
        icon={<Undo2 aria-hidden="true" className="size-4" />}
        shortcut="mod+z"
        size="sm"
        disabled={!undoLabel}
        onClick={onUndo}
      />
      <IconButton
        label={redoLabel ? `Повернути: ${redoLabel}` : 'Нема що повертати'}
        icon={<Redo2 aria-hidden="true" className="size-4" />}
        shortcut="mod+y"
        size="sm"
        disabled={!redoLabel}
        onClick={onRedo}
      />
      <span aria-hidden="true" className="mx-1 h-5 w-px bg-[var(--border-color-separator)]" />
      <Button size="sm" variant="secondary" disabled={!onComment} onClick={onComment ?? undefined}>
        <MessageSquare aria-hidden="true" className="size-4" />
        Коментар
      </Button>
      {labels}
      <IconButton
        label="Історія клітинки"
        icon={<History aria-hidden="true" className="size-4" />}
        size="sm"
        disabled={!onHistory}
        onClick={onHistory ?? undefined}
      />
      <span role="status" aria-live="polite" className="ms-1 text-caption text-secondary">
        {status}
      </span>
      <div className="ms-auto flex flex-wrap items-center justify-end gap-2">
        {view}
        {range}
        <MoreMenu items={more} label="Ще дії з журналом" />
      </div>
    </div>
  );
}

/**
 * Дії журналу для перегляду (куратор, вузький екран): лише «⋯» з експортом CSV, друком і налаштуваннями — читати
 * й вивантажувати журнал може кожен, хто його бачить (§11.11).
 */
export function GradebookReadActions({ more, range, view }: { more: readonly MoreMenuItem[]; range?: ReactNode; view?: ReactNode }) {
  return (
    <div role="toolbar" aria-label="Дії з журналом для перегляду" className="flex flex-wrap items-center justify-end gap-2">
      {view}
      {range}
      <MoreMenu items={more} label="Ще дії з журналом" />
    </div>
  );
}
