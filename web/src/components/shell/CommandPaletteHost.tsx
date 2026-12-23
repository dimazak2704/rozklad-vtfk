import { useCallback, useEffect, useState, type ComponentType } from 'react';
import { useHotkeys } from '@/hooks/useHotkeys';
import { useCommandStore } from '@/stores/commands';
import { notify } from '../ui/toast';
import { useCloseOnNavigation } from './useCloseOnNavigation';

const loadPalette = () => import('./CommandPalette').then((module) => module.CommandPalette);

/**
 * Скорочення палітри діють завжди, а сам код палітри (cmdk, пошук) вантажиться при першому відкритті —
 * публічна сторінка розкладу не платить за нього на старті. Не завантажився (немає мережі) — кажемо про це,
 * а сторінка лишається на місці; наступне відкриття пробує ще раз.
 */
export function CommandPaletteHost() {
  const open = useCommandStore((state) => state.open);
  const toggle = useCommandStore((state) => state.toggle);
  const setOpen = useCommandStore((state) => state.setOpen);
  const [Palette, setPalette] = useState<ComponentType | null>(null);

  useHotkeys([
    { keys: 'mod+k', handler: toggle, description: 'Пошук і команди', group: 'Загальні', allowInInputs: true },
    // «/» — запасна дія: на сторінці з власним пошуком (таблиця, редактор) клавіша дістається йому
    { keys: '/', handler: () => setOpen(true), description: 'Знайти розклад', group: 'Загальні', priority: -1 },
  ]);
  useCloseOnNavigation(useCallback(() => setOpen(false), [setOpen]));

  useEffect(() => {
    if (!open || Palette) return;
    let current = true;
    loadPalette()
      .then((loaded) => {
        if (current) setPalette(() => loaded);
      })
      .catch(() => {
        if (!current) return;
        setOpen(false);
        notify.error('Не вдалося відкрити пошук', undefined, { description: 'Перевірте звʼязок і спробуйте ще раз.' });
      });
    return () => {
      current = false;
    };
  }, [open, Palette, setOpen]);

  return open && Palette ? <Palette /> : null;
}
