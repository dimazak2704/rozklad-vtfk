import { useCallback, useEffect } from 'react';
import { useHotkeys } from '@/hooks/useHotkeys';
import { useLazyComponent } from '@/hooks/useLazyComponent';
import { useShortcutsStore } from '@/stores/shortcuts';
import { notify } from '../ui/toast';
import { useCloseOnNavigation } from './useCloseOnNavigation';

const loadDialog = () => import('./ShortcutsDialog').then((module) => module.ShortcutsDialog);

/**
 * Довідка зі скорочень «?»: клавіша діє завжди, а саме вікно (Radix Dialog) вантажиться з першим відкриттям і
 * далі лишається змонтованим, щоб анімація закриття не обривалась. Не завантажилось — кажемо про це.
 */
export function ShortcutsHost() {
  const open = useShortcutsStore((state) => state.helpOpen);
  const setOpen = useShortcutsStore((state) => state.setHelpOpen);
  useHotkeys([{ keys: '?', handler: () => setOpen(true), description: 'Довідка зі скорочень', group: 'Загальні' }]);
  // «Назад» браузера: довідка описує клавіші сторінки, яку людина щойно залишила
  useCloseOnNavigation(useCallback(() => setOpen(false), [setOpen]));
  const { Component: Dialog, failed } = useLazyComponent(loadDialog, open);

  useEffect(() => {
    if (!failed || !open) return;
    setOpen(false);
    notify.error('Не вдалося відкрити довідку зі скорочень', undefined, { description: 'Перевірте звʼязок і оновіть сторінку.' });
  }, [failed, open, setOpen]);

  return Dialog ? <Dialog /> : null;
}
