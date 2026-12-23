import { TriangleExclamationPoint } from 'lucide-react';
import { AlertDialog } from 'radix-ui';
import { useReturnFocus } from './returnFocus';
import { useLayoutEffect, useState, type ReactNode } from 'react';
import { errorMessage } from '@/api/errors';
import { cn } from '@/lib/cn';
import { Button } from './Button';
import { toastModalRef } from './toastClearance';

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  objectName?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'default' | 'danger';
  /** Може повертати Promise — тоді кнопка показує завантаження, а помилка лишається в діалозі. */
  onConfirm: () => unknown;
}

/**
 * Підтвердження дії. Для небезпечних дій (`tone="danger"`) називає обʼєкт, щоб не видалити не те.
 * Фокус за замовчуванням на «Не зараз», щоб Enter випадково не підтвердив. «Скасувати …» лишаємо для
 * доменних дій («Скасувати заміну»), щоб кнопка закриття з ними не плуталась.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  objectName,
  confirmLabel = 'Підтвердити',
  cancelLabel = 'Не зараз',
  tone = 'default',
  onConfirm,
}: ConfirmDialogProps) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const returnFocus = useReturnFocus();

  // Escape — «ні» від тієї ж миті, як вікно намальоване. Radix чує клавішу трохи пізніше, і до того швидке друге
  // Escape ловила б форма під вікном: вона ставила б те саме питання вдруге, а це вікно лишалося б відкритим
  useLayoutEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (pending) return;
      setError(null);
      onOpenChange(false);
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [open, pending, onOpenChange]);

  const handleConfirm = async () => {
    setPending(true);
    setError(null);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  };

  return (
    <AlertDialog.Root
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        if (!next) setError(null);
        onOpenChange(next);
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-scrim" />
        {/* на телефоні — шторка знизу (кнопки над безпечною зоною), ширше — вікно 480 px по центру */}
        <div className="pointer-events-none fixed inset-0 z-50 grid place-items-end sm:place-items-center sm:p-6">
          <AlertDialog.Content
            className={cn(
              'anim-dialog pointer-events-auto w-full rounded-t-dialog border-t border-default bg-raised p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] text-primary shadow-dialog',
              'sm:max-w-[30rem] sm:rounded-dialog sm:border sm:pb-6',
              'focus-visible:outline-none',
            )}
            {...returnFocus}
          >
            <div className="flex gap-3">
              {tone === 'danger' ? (
                <TriangleExclamationPoint aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-danger" />
              ) : null}
              <div className="flex min-w-0 flex-col gap-2">
                <AlertDialog.Title className="text-title font-semibold">{title}</AlertDialog.Title>
                {description || objectName ? (
                  <AlertDialog.Description asChild>
                    <div className="flex flex-col gap-2 text-ui text-secondary">
                      {description ? <p>{description}</p> : null}
                      {objectName ? (
                        <p className="rounded-control bg-sunken px-3 py-2 font-medium break-words text-primary">
                          {objectName}
                        </p>
                      ) : null}
                    </div>
                  </AlertDialog.Description>
                ) : null}
                {error ? (
                  <p role="alert" className="text-caption font-medium text-danger">
                    {error}
                  </p>
                ) : null}
              </div>
            </div>
            <div ref={toastModalRef} className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
              <AlertDialog.Cancel asChild>
                <Button variant="secondary" disabled={pending}>
                  {cancelLabel}
                </Button>
              </AlertDialog.Cancel>
              <Button
                variant={tone === 'danger' ? 'danger' : 'primary'}
                loading={pending}
                onClick={() => void handleConfirm()}
              >
                {confirmLabel}
              </Button>
            </div>
          </AlertDialog.Content>
        </div>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
