/**
 * Кнопки завантаження документа: по одній на формат, бо на телефоні кожне натискання має одразу дати файл
 * (меню «Поділитися» вимагає свіжого жесту). Основна — формат, у якому документ уже сформовано (файл є,
 * віддаємо миттєво); решта — другорядні. Форматів понад три — зайві йдуть у `⋯`.
 */
import { Download } from 'lucide-react';
import { FORMAT_HINT, FORMAT_LABEL, type ReportFormat } from '@/api/reports';
import { Button, MoreMenu, Tooltip } from '@/components/ui';
import { cn } from '@/lib/cn';

export interface DownloadMenuProps {
  formats: readonly ReportFormat[];
  /** Формат, який уже готовий (основна кнопка). */
  primary?: ReportFormat | null;
  /** Формат, що зараз завантажується (кнопка зі спінером, решта недоступні). */
  busy?: ReportFormat | null;
  disabled?: boolean;
  onDownload: (format: ReportFormat) => void;
  className?: string;
}

const VISIBLE = 3;

export function DownloadMenu({ formats, primary = null, busy = null, disabled = false, onDownload, className }: DownloadMenuProps) {
  const ordered = primary && formats.includes(primary) ? [primary, ...formats.filter((f) => f !== primary)] : [...formats];
  const visible = ordered.slice(0, VISIBLE);
  const rest = ordered.slice(VISIBLE);
  return (
    <div role="group" aria-label="Завантажити документ" className={cn('flex flex-wrap items-center gap-2', className)}>
      {visible.map((format) => (
        <Tooltip key={format} content={FORMAT_HINT[format]}>
          <Button
            variant={format === primary ? 'primary' : 'secondary'}
            iconStart={<Download aria-hidden="true" className="size-4" />}
            aria-label={`Завантажити ${FORMAT_LABEL[format]}`}
            loading={busy === format}
            loadingLabel={`Готуємо ${FORMAT_LABEL[format]}`}
            disabled={disabled || (busy !== null && busy !== format)}
            onClick={() => onDownload(format)}
          >
            {FORMAT_LABEL[format]}
          </Button>
        </Tooltip>
      ))}
      {rest.length > 0 ? (
        <MoreMenu
          label="Інші формати"
          items={rest.map((format) => ({
            label: `Завантажити ${FORMAT_LABEL[format]}`,
            disabled: disabled || busy !== null,
            onSelect: () => onDownload(format),
          }))}
        />
      ) : null}
    </div>
  );
}
