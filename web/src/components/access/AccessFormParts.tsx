import { CircleExclamationPoint } from 'lucide-react';
import type { ReactNode } from 'react';
import { UnsavedLeaveGuard } from '@/components/catalog/FormParts';
import { Button, Dialog, DialogContent } from '@/components/ui';
import { confirm } from '@/stores/confirm';

/** Помилка всієї форми (EMAIL_TAKEN, LAST_ADMIN, збій сервера): над кнопками, читач екрана почує її одразу. */
export function AccessFormAlert({ message }: { message: string | null | undefined }) {
  if (!message) return null;
  return (
    <p role="alert" className="flex items-start gap-2 rounded-control border border-cancel bg-danger-subtle px-3 py-2.5 text-ui text-danger">
      <CircleExclamationPoint aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 font-medium">{message}</span>
    </p>
  );
}

interface AccessDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  formId: string;
  submitLabel: string;
  pending: boolean;
  /** Є незбережене введення — Esc, хрестик, «Скасувати» й «Назад» браузера спершу питають. */
  dirty: boolean;
  children: ReactNode;
}

/**
 * Діалог з формою «Доступів»: «Скасувати» і головна дія внизу; поки йде запит, закрити не можна. Введену адресу
 * чи вибрані ролі закриття не губить мовчки — як у формах довідників.
 */
export function AccessDialog({ open, onOpenChange, title, formId, submitLabel, pending, dirty, children }: AccessDialogProps) {
  const requestClose = async () => {
    if (pending) return;
    if (
      dirty &&
      !(await confirm({
        title: 'Закрити без збереження?',
        description: 'Введені зміни буде втрачено.',
        confirmLabel: 'Закрити',
        cancelLabel: 'Повернутися до форми',
        tone: 'danger',
      }))
    ) {
      return;
    }
    onOpenChange(false);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) onOpenChange(true);
        else void requestClose();
      }}
    >
      <DialogContent
        title={title}
        size="md"
        // фокус — на першому керуванні форми (вибрана роль), а не на хрестику «Закрити»: Enter там закрив би вікно.
        // Перемикачі Radix тримають у формі ще й приховане поле (aria-hidden) — його оминаємо
        onOpenAutoFocus={(event) => {
          const field = (event.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>(
            'form :is([role="radio"][aria-checked="true"], [role="checkbox"], input:not([aria-hidden])):not([disabled])',
          );
          if (!field) return;
          event.preventDefault();
          field.focus();
        }}
        footer={
          <>
            <Button variant="secondary" onClick={() => void requestClose()} disabled={pending}>
              Скасувати
            </Button>
            <Button type="submit" form={formId} variant="primary" loading={pending} loadingLabel="Зберігаємо">
              {submitLabel}
            </Button>
          </>
        }
      >
        {children}
        <UnsavedLeaveGuard when={open && dirty} />
      </DialogContent>
    </Dialog>
  );
}
