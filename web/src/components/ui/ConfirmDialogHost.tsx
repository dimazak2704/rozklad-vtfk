import { useEffect } from 'react';
import { useLazyComponent } from '@/hooks/useLazyComponent';
import { useConfirmStore } from '@/stores/confirm';
import { notify } from './toast';

const loadDialog = () => import('./ConfirmDialog').then((module) => module.ConfirmDialog);

/** Текст запасного підтвердження браузера: заголовок і назва обʼєкта, якщо вони рядки. */
function plainText(...parts: unknown[]): string {
  return parts.filter((part): part is string => typeof part === 'string' && part !== '').join('\n\n');
}

/**
 * Хост для імперативного `confirm()` зі stores/confirm. Один на застосунок. Саме вікно (Radix AlertDialog)
 * вантажиться з першим запитом підтвердження. Не завантажилось — питаємо стандартним вікном браузера, щоб дія
 * не зависла без відповіді.
 */
export function ConfirmDialogHost() {
  const current = useConfirmStore((state) => state.current);
  const settle = useConfirmStore((state) => state.settle);
  const { Component: ConfirmDialog, failed } = useLazyComponent(loadDialog, current !== null);

  useEffect(() => {
    if (!failed || !current) return;
    const confirmed = window.confirm(plainText(current.title, current.objectName, current.description) || 'Підтвердити дію?');
    if (!confirmed) {
      settle(false);
      return;
    }
    void Promise.resolve(current.onConfirm?.()).then(
      () => settle(true),
      (cause: unknown) => {
        // вікно показало б помилку дії в собі; стандартне вікно вже закрите — кажемо сповіщенням
        notify.error(cause);
        settle(false);
      },
    );
  }, [failed, current, settle]);

  if (!current || !ConfirmDialog) return null;
  return (
    <ConfirmDialog
      key={current.id}
      open
      onOpenChange={(open) => {
        if (!open) settle(false);
      }}
      title={current.title}
      description={current.description}
      objectName={current.objectName}
      confirmLabel={current.confirmLabel}
      cancelLabel={current.cancelLabel}
      tone={current.tone}
      onConfirm={async () => {
        await current.onConfirm?.();
        settle(true);
      }}
    />
  );
}
