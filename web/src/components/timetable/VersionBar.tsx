import { FileDiff, LayoutGrid } from 'lucide-react';
import type { IsoDate, TimetableVersionDto, Uuid } from '@/api/types';
import { SegmentedControl, Select } from '@/components/ui';
import { formatInstant } from '@/lib/date';
import { VERSION_SOURCE_LABEL } from './model/labels';
import { versionState } from './model/versions';

export type EditorMode = 'grid' | 'diff';

/** Підпис версії в списку: стан, звідки вона й коли створена (назви чернеток бувають однакові). Конфлікти — лише коли вони є. */
function optionMeta(version: TimetableVersionDto, versions: readonly TimetableVersionDto[], today: IsoDate): string {
  const parts = [versionState(version, versions, today), VERSION_SOURCE_LABEL[version.source], `створено ${formatInstant(version.createdAt).replace(' ', '\u00a0')}`];
  if (version.hardConflicts > 0) parts.push(`конфліктів: ${version.hardConflicts}`);
  return parts.join(', ');
}

interface VersionSelectProps {
  versions: readonly TimetableVersionDto[];
  selected: TimetableVersionDto;
  today: IsoDate;
  onSelect: (versionId: Uuid) => void;
}

/** Яку версію бачимо. Решта дій з версією — головна кнопка й «⋯» у заголовку сторінки. */
export function VersionSelect({ versions, selected, today, onSelect }: VersionSelectProps) {
  return (
    <Select
      aria-label="Версія розкладу"
      value={selected.id}
      onValueChange={onSelect}
      className="w-full font-semibold sm:w-72"
      // довгий підпис на телефоні переноситься, а не виходить за край екрана
      contentClassName="max-w-(--radix-select-content-available-width)"
      options={versions.map((version) => ({ value: version.id, label: version.name, description: optionMeta(version, versions, today) }))}
    />
  );
}

/** «Сітка / Порівняння» — друге (і останнє) керування в заголовку. */
export function ModeSwitch({ mode, onModeChange }: { mode: EditorMode; onModeChange: (mode: EditorMode) => void }) {
  return (
    <SegmentedControl<EditorMode>
      aria-label="Що показати"
      value={mode}
      onValueChange={onModeChange}
      options={[
        { value: 'grid', label: 'Сітка', icon: <LayoutGrid aria-hidden="true" className="size-3.5" /> },
        { value: 'diff', label: 'Порівняння', icon: <FileDiff aria-hidden="true" className="size-3.5" /> },
      ]}
    />
  );
}
