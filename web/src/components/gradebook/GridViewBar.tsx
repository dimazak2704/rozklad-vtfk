import { Search, X } from 'lucide-react';
import { useId, type KeyboardEvent, type RefObject } from 'react';
import { IconButton, Input, KbdCombo, SegmentedControl } from '@/components/ui';
import type { GridDensity } from './GradebookGrid';

export interface GridViewBarProps {
  query: string;
  onQueryChange: (query: string) => void;
  /** Знайдені рядки й котрий із них зараз активний (з 0). */
  matches: number;
  current: number;
  /** Enter — наступний збіг, Shift+Enter — попередній. */
  onStep: (step: 1 | -1) => void;
  /** Esc чи хрестик: запит порожній, фокус — назад у сітку. */
  onClose: () => void;
  inputRef: RefObject<HTMLInputElement | null>;
  density: GridDensity;
  onDensityChange: (density: GridDensity) => void;
}

/**
 * Вигляд сітки журналу (J-08): пошук студента (Ctrl+F, як у таблицях) і щільність рядків. Пошук не ховає
 * рядки: знайдені підсвічені, а сітка прокручує до поточного.
 */
export function GridViewBar({ query, onQueryChange, matches, current, onStep, onClose, inputRef, density, onDensityChange }: GridViewBarProps) {
  const statusId = useId();
  const searching = query.trim() !== '';
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (matches > 0) onStep(event.shiftKey ? -1 : 1);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div role="search" aria-label="Пошук студента в журналі" className="flex items-center gap-2">
        <Input
          ref={inputRef}
          size="sm"
          type="search"
          aria-label="Знайти студента"
          aria-describedby={statusId}
          placeholder="Знайти студента"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          onKeyDown={onKeyDown}
          iconStart={<Search aria-hidden="true" className="size-4" />}
          wrapperClassName="w-48"
          className="[&::-webkit-search-cancel-button]:appearance-none"
          enterKeyHint="search"
          autoComplete="off"
          spellCheck={false}
        />
        <span id={statusId} aria-live="polite" className="min-w-14 text-caption text-secondary figures">
          {searching ? (matches > 0 ? `${current + 1} з ${matches}` : 'немає') : <KbdCombo keys="mod+f" />}
        </span>
        {searching ? <IconButton label="Закрити пошук" icon={<X aria-hidden="true" className="size-4" />} size="sm" onClick={onClose} /> : null}
      </div>
      <SegmentedControl<GridDensity>
        aria-label="Щільність рядків"
        size="sm"
        value={density}
        onValueChange={onDensityChange}
        options={[
          { value: 'comfortable', label: 'Звичайно' },
          { value: 'compact', label: 'Щільно' },
        ]}
      />
    </div>
  );
}
