import { FileText, ImageOff } from 'lucide-react';
import { useState } from 'react';
import type { ClaimEvidenceDto } from '@/api/rating';
import { Button, Dialog, DialogContent, notify, Skeleton } from '@/components/ui';
import { downloadFile, useObjectUrl } from '@/lib/files';
import { cn } from '@/lib/cn';
import { formatBytes, isImage } from './forecast-model';

interface EvidencePreviewProps {
  /** The protected address (`evidencePaths.mine` or `.review`); fetched with the token into a blob. */
  url: string;
  evidence: ClaimEvidenceDto;
  /** What the evidence proves, for the accessible names. */
  title: string;
  className?: string;
}

/**
 * A claim's evidence. A photo shows as a thumbnail that opens full size; a PDF is a file row that opens or shares
 * the file (`lib/files.ts`: Web Share on phones, a new tab on iOS, a download elsewhere). The SPA signs in with a
 * Bearer header, so nothing here is a plain `<img src="/api/…">`.
 */
export function EvidencePreview({ url, evidence, title, className }: EvidencePreviewProps) {
  if (isImage(evidence.contentType)) return <PhotoEvidence url={url} evidence={evidence} title={title} className={className} />;
  return <FileEvidence url={url} evidence={evidence} title={title} className={className} />;
}

function PhotoEvidence({ url, evidence, title, className }: EvidencePreviewProps) {
  const [open, setOpen] = useState(false);
  const file = useObjectUrl(url);
  if (file.loading) return <Skeleton className={cn('size-20 rounded-cell', className)} aria-hidden="true" />;
  if (file.error || !file.url) {
    return (
      <button
        type="button"
        onClick={file.retry}
        className={cn(
          'flex size-20 shrink-0 flex-col items-center justify-center gap-1 rounded-cell border border-default text-meta text-secondary hover:bg-hover',
          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
          className,
        )}
      >
        <ImageOff aria-hidden="true" className="size-4" />
        Ще раз
        <span className="sr-only">: фото до «{title}» не завантажилось</span>
      </button>
    );
  }
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          'size-20 shrink-0 overflow-hidden rounded-cell border border-default bg-sunken',
          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
          className,
        )}
        aria-label={`Відкрити фото до «${title}»`}
      >
        <img src={file.url} alt="" className="size-full object-cover" draggable={false} />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        {open ? (
          <DialogContent
            title="Доказ"
            description={title}
            size="lg"
            footer={
              <Button variant="secondary" onClick={() => void save(url, evidence.fileName)}>
                Зберегти фото
              </Button>
            }
          >
            <img src={file.url} alt={`Фото до «${title}»`} className="mx-auto max-h-[70dvh] w-auto max-w-full rounded-cell" />
          </DialogContent>
        ) : null}
      </Dialog>
    </>
  );
}

function FileEvidence({ url, evidence, title, className }: EvidencePreviewProps) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        await save(url, evidence.fileName);
        setBusy(false);
      }}
      className={cn(
        'flex min-h-11 max-w-full items-center gap-2 rounded-control border border-default px-3 py-2 text-start hover:bg-hover disabled:opacity-60',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
        className,
      )}
    >
      <FileText aria-hidden="true" className="size-4 shrink-0 text-secondary" />
      {/* the accessible name keeps the visible file name and size (WCAG 2.5.3) */}
      <span className="sr-only">Відкрити PDF до «{title}»: </span>
      <span className="min-w-0 truncate text-ui text-primary">{evidence.fileName}</span>
      <span className="figures shrink-0 text-caption text-secondary">{formatBytes(evidence.sizeBytes)}</span>
    </button>
  );
}

async function save(url: string, name: string) {
  try {
    await downloadFile(url, name);
  } catch (error) {
    notify.error(error, 'Файл не відкрився');
  }
}
