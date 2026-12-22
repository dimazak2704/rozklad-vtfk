import { CircleExclamationPoint } from 'lucide-react';
import { useContext, useEffect, type ReactNode } from 'react';
import { NavigationType, UNSAFE_DataRouterContext, useBlocker } from 'react-router';
import { Button, Dialog, DialogContent } from '@/components/ui';
import { cn } from '@/lib/cn';
import { confirm } from '@/stores/confirm';

/** Помилка всієї форми (дублікат, «дані змінилися», збій сервера) — над полями, читач екрана почує її одразу. */
export function FormAlert({ message, className }: { message: string | null | undefined; className?: string }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className={cn('flex items-start gap-2 rounded-control border border-cancel bg-danger-subtle px-3 py-2.5 text-ui text-danger', className)}
    >
      <CircleExclamationPoint aria-hidden="true" className="mt-0.5 size-4" />
      <p className="min-w-0 font-medium">{message}</p>
    </div>
  );
}

export interface FormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  /** id елемента <form>: кнопка «Зберегти» у підвалі надсилає саме її. */
  formId: string;
  submitLabel: string;
  pending: boolean;
  /** Є незбережені зміни — закриття питає підтвердження. */
  dirty: boolean;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  /** Дія ліворуч у підвалі (наприклад, «Видалити»). */
  secondaryAction?: ReactNode;
  children: ReactNode;
}

/**
 * Незбережене у відкритій формі не зникає мовчки, коли людина йде зі сторінки: «Назад» браузера (жест «назад» на
 * телефоні, кнопка миші), перехід за посиланням з форми чи з command palette питає «Піти без збереження?», а
 * перезавантаження чи закриття вкладки — сам браузер (beforeunload). Рендерте, лише поки форма відкрита й змінена:
 * роутер тримає один блокувальник на раз.
 */
export function UnsavedLeaveGuard({ when, blockSearchChange = false }: { when: boolean; blockSearchChange?: boolean }) {
  useEffect(() => {
    if (!when) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [when]);
  // useBlocker працює лише в роутері даних (у застосунку він є; у тестах з MemoryRouter — ні)
  const dataRouter = useContext(UNSAFE_DataRouterContext);
  return when && dataRouter ? <RouteLeaveGuard blockSearchChange={blockSearchChange} /> : null;
}

/**
 * `blockSearchChange` — для редактора просто на сторінці (не в діалозі): вкладка чи семестр у рядку запиту
 * прибирають його з екрана, тож і така зміна адреси — вихід із незбереженого.
 */
function RouteLeaveGuard({ blockSearchChange }: { blockSearchChange: boolean }) {
  // «Назад»/«Вперед» (POP) блокуємо завжди: діалог не має свого запису в історії, і крок назад — це вихід з форми,
  // навіть коли змінюється лише рядок запиту. Власні записи адреси сторінкою (фільтри, replace) не чіпаємо.
  const blocker = useBlocker(
    ({ currentLocation, nextLocation, historyAction }) =>
      historyAction === NavigationType.Pop ||
      currentLocation.pathname !== nextLocation.pathname ||
      (blockSearchChange && currentLocation.search !== nextLocation.search),
  );
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    void confirm({
      title: 'Піти без збереження?',
      description: 'Введені у формі зміни буде втрачено.',
      confirmLabel: 'Піти без збереження',
      cancelLabel: 'Лишитися',
      tone: 'danger',
    }).then((leave) => (leave ? blocker.proceed() : blocker.reset()));
  }, [blocker]);
  return null;
}

/**
 * Діалог з формою: Esc, хрестик і «Скасувати» не гублять введене мовчки — якщо є зміни, спершу питаємо;
 * так само «Назад» браузера чи перехід на іншу сторінку ({@link UnsavedLeaveGuard}).
 * Поки йде збереження, закрити не можна (інакше результат запиту загубиться).
 */
export function FormDialog({
  open,
  onOpenChange,
  title,
  description,
  formId,
  submitLabel,
  pending,
  dirty,
  size = 'md',
  secondaryAction,
  children,
}: FormDialogProps) {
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
        description={description}
        size={size}
        // фокус — у перше доступне поле форми, а не на хрестик «Закрити»; немає такого — його ставить сам діалог
        onOpenAutoFocus={(event) => {
          const field = (event.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>(
            'form :is(input:not([type="hidden"]), textarea, button[role="combobox"]):not([disabled])',
          );
          if (field) {
            event.preventDefault();
            field.focus();
          }
        }}
        footer={
          <>
            {secondaryAction ? <span className="me-auto">{secondaryAction}</span> : null}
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

/** Підпис-пояснення поруч зі значенням у таблиці: «—» для порожнього з поясненням для читача екрана. */
export function EmptyValue({ label = 'не вказано' }: { label?: string }) {
  return (
    <span className="text-muted">
      <span aria-hidden="true">—</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}
