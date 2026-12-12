import { FileSpreadsheet, Upload, X } from 'lucide-react';
import { useId, useRef, useState, type DragEvent } from 'react';
import { SHEETS_ACCEPT } from '@/api/sheets-migration';
import { IconButton } from '@/components/ui';
import { cn } from '@/lib/cn';

interface SheetDropzoneProps {
  file: File | null;
  /** A new file (the page checks its type and size) or `null` to remove it. */
  onFile: (file: File | null) => void;
  /** More than one file dropped. */
  onProblem: (message: string) => void;
  disabled?: boolean;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} КБ`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} МБ`;
}

/**
 * The old journal file: drag it in or pick it; on touch screens just a pick button. A chosen file is one row with its
 * name, size and a remove button.
 */
export function SheetDropzone({ file, onFile, onProblem, disabled }: SheetDropzoneProps) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const onDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setDragging(false);
    if (disabled) return;
    if (event.dataTransfer.files.length > 1) onProblem('Перетягніть один файл: журнали переносяться по одному.');
    else if (event.dataTransfer.files[0]) onFile(event.dataTransfer.files[0]);
  };

  return (
    <div className="flex flex-col gap-2">
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept={SHEETS_ACCEPT}
        aria-label="Файл старого журналу"
        className="sr-only"
        tabIndex={-1}
        onChange={(event) => {
          const picked = event.target.files?.[0];
          if (picked) onFile(picked);
          event.target.value = '';
        }}
      />
      {file ? (
        <div className="flex min-w-0 items-center gap-3 rounded-popover border border-default bg-surface px-4 py-3">
          <FileSpreadsheet aria-hidden="true" className="size-6 shrink-0 text-muted" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-ui font-[650] text-primary" title={file.name}>
              {file.name}
            </span>
            <span className="text-caption text-muted">{formatSize(file.size)}</span>
          </span>
          <IconButton label="Прибрати файл" icon={<X aria-hidden="true" className="size-4" />} onClick={() => onFile(null)} disabled={disabled} />
        </div>
      ) : (
        <button
          type="button"
          disabled={disabled}
          onClick={() => inputRef.current?.click()}
          onDragOver={(event) => {
            event.preventDefault();
            if (!dragging) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          aria-describedby={`${inputId}-formats`}
          className={cn(
            'flex w-full flex-col items-center gap-2 rounded-panel border-2 border-dashed px-5 py-8 text-center',
            'transition-[background-color,border-color] duration-150 ease-out',
            'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
            dragging ? 'border-accent bg-selected' : 'border-strong bg-surface hover-fine:border-accent hover-fine:bg-hover',
          )}
        >
          <Upload aria-hidden="true" className={cn('size-6 text-muted transition-transform duration-150', dragging && 'text-accent motion-safe:-translate-y-0.5')} />
          <span className="text-body font-semibold text-primary">
            {dragging ? (
              'Відпустіть, щоб додати файл'
            ) : (
              <>
                <span className="pointer-coarse:hidden">Перетягніть журнал сюди або виберіть файл</span>
                <span className="hidden pointer-coarse:inline">Виберіть файл журналу</span>
              </>
            )}
          </span>
          <span id={`${inputId}-formats`} className="max-w-[44ch] text-caption text-pretty text-muted">
            У Google Таблицях: «Файл → Завантажити → Microsoft Excel». Підходять XLSX, XLS і CSV до 20 МБ.
          </span>
        </button>
      )}
    </div>
  );
}
