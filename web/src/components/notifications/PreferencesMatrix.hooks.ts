/**
 * Збереження однієї зміни матриці налаштувань: оптимістично, по черзі (`scope`), версія з кешу в момент
 * відправлення. Після збереження — сповіщення з «Скасувати» (повертає попередній стан тим самим шляхом);
 * 409 `PREFERENCES_CHANGED` — налаштування вже змінили деінде: перечитуємо їх і показуємо повідомлення в самій
 * матриці (`stale`), а не лише в сповіщенні, що зникне за кілька секунд.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '@/api/client';
import { isApiError } from '@/api/errors';
import {
  applyNotifyPatch,
  notifyPreferenceKeys,
  notifyPreferencesRequest,
  type NotifyPreferencePatch,
  type NotifyPreferencesDto,
} from '@/api/notify-preferences';
import { qk } from '@/api/queryKeys';
import { notify } from '@/components/ui';
import { inversePatch, patchMessage } from './PreferencesMatrix.model';

const MUTATION_KEY = ['notify', 'preferences', 'me', 'matrix'] as const;
/** Одне сповіщення «Скасувати» на сторінку: нове замінює попереднє, а не складається в стос. */
export const UNDO_TOAST_ID = 'notify-preferences-undo';

interface Variables {
  patch: NotifyPreferencePatch;
  /** Це саме «Скасувати»: після нього нового «Скасувати» не пропонуємо. */
  undo?: boolean;
}

interface Context {
  before: NotifyPreferencesDto | undefined;
}

export interface SavePreference {
  save: (patch: NotifyPreferencePatch) => void;
  /** Останнє збереження відхилено як застаріле (409): показати повідомлення над матрицею. */
  stale: boolean;
  dismissStale: () => void;
}

export function useSavePreference(): SavePreference {
  const queryClient = useQueryClient();
  const key = notifyPreferenceKeys.me();
  const [stale, setStale] = useState(false);

  const mutation = useMutation<NotifyPreferencesDto, unknown, Variables, Context>({
    mutationKey: MUTATION_KEY,
    scope: { id: 'notify-preferences' },
    mutationFn: ({ patch }) => {
      const current = queryClient.getQueryData<NotifyPreferencesDto>(key);
      if (!current) throw new Error('Налаштування сповіщень ще не завантажено.');
      return api.put<NotifyPreferencesDto>('/notify/preferences/me', notifyPreferencesRequest(current.version, patch));
    },
    onMutate: async ({ patch }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const before = queryClient.getQueryData<NotifyPreferencesDto>(key);
      if (before) queryClient.setQueryData(key, applyNotifyPatch(before, patch));
      return { before };
    },
    onSuccess: (saved, { patch, undo }, context) => {
      // поки в черзі є ще натискання, з відповіді беремо лише версію: кеш уже містить і наступні зміни
      if (queryClient.isMutating({ mutationKey: MUTATION_KEY }) <= 1) queryClient.setQueryData(key, saved);
      else queryClient.setQueryData<NotifyPreferencesDto>(key, (prefs) => (prefs ? { ...prefs, version: saved.version } : saved));
      // сторінка листів читає той самий стан (канал EMAIL)
      void queryClient.invalidateQueries({ queryKey: qk.notify.email.me() });
      setStale(false);
      const before = context?.before;
      if (!before) return;
      const message = patchMessage(before, patch);
      const inverse = undo ? null : inversePatch(before, patch);
      if (inverse) {
        notify.undo(message, { id: UNDO_TOAST_ID, onUndo: () => mutation.mutate({ patch: inverse, undo: true }) });
      } else {
        notify.success(message, { id: UNDO_TOAST_ID });
      }
    },
    onError: (error) => {
      notify.dismiss(UNDO_TOAST_ID);
      if (isApiError(error) && error.status === 409) setStale(true);
      else notify.error(error, 'Не вдалося зберегти налаштування сповіщень');
      // стан повертаємо з сервера: після кількох натискань «відкотити одне» вже неоднозначно
      void queryClient.invalidateQueries({ queryKey: key });
    },
  });

  return {
    save: (patch) => mutation.mutate({ patch }),
    stale,
    dismissStale: () => setStale(false),
  };
}
